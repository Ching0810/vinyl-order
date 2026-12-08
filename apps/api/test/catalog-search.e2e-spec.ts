import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import {
  type CatalogAlbum,
  catalogAlbumSchema,
  type CatalogSearchHit,
  type Supplier,
} from '@vinyl-order/shared';
import request from 'supertest';
import { App } from 'supertest/types';

import { AppModule } from '../src/app.module';
import type { JwtPayload } from '../src/auth/jwt.strategy';
import { UNREADABLE_SHOPS } from '../src/catalog/adapters';
import { ALBUMS } from '../src/catalog/catalog-search.service';
import { normalizeName, searchTitleOf } from '../src/catalog/listing-title';
import type { Role } from '../src/generated/prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';

/**
 * Searching the shops' copied catalogs (docs/design/tracker.md §7.3, §11):
 * anyone signed in, best match first, new vinyl unless asked, Chinese and
 * Japanese names found as well as English ones (§15 Q6), and the listings
 * grouped into albums, each saying whether a record tracks it.
 *
 * The listings are made up, written straight into CatalogEntry the way the
 * sync writes them.
 */
describe('Catalog search (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let jwt: JwtService;
  /** The shops this host can't read; empty unless a test names one. */
  const unreadable = new Set<Supplier>();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(UNREADABLE_SHOPS)
      .useValue(unreadable)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);
  });

  beforeEach(async () => {
    unreadable.clear();
    await prisma.catalogEntry.deleteMany();
    await prisma.catalogStockRun.deleteMany();
    await prisma.albumSplit.deleteMany();
  });

  afterAll(async () => {
    await app.close();
  });

  const createUser = async (role: Role) => {
    const user = await prisma.user.create({
      data: { email: `${role}-${randomUUID()}@test.local`, passwordHash: 'unused', role },
    });
    const payload: JwtPayload = { sub: user.id, email: user.email, role: user.role };
    return jwt.sign(payload);
  };

  /** Listings at a shop, by title; vinyl and new unless a flag says not. */
  const listed = (
    supplier: Supplier,
    titles: (string | { title: string; isVinyl?: boolean; isUsed?: boolean })[],
  ) =>
    prisma.catalogEntry.createManyAndReturn({
      data: titles.map((listing) => {
        const {
          title,
          isVinyl = true,
          isUsed = false,
        } = typeof listing === 'string' ? { title: listing } : listing;
        const externalId = randomUUID();
        return {
          supplier,
          externalId,
          url: `https://www.example-shop.test/products/${externalId}`,
          title,
          searchTitle: searchTitleOf(title),
          imageUrl: null,
          isVinyl,
          isUsed,
          syncedAt: new Date(),
        };
      }),
    });

  const albumsFor = async (token: string, query: Record<string, string>) => {
    const response = await request(app.getHttpServer())
      .get('/catalog/search')
      .query(query)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    return response.body as CatalogAlbum[];
  };

  /** The listings found, album by album: what matching is about. */
  const search = async (token: string, query: Record<string, string>) =>
    (await albumsFor(token, query)).flatMap((album) => album.listings);

  const titlesOf = (hits: CatalogSearchHit[]) => hits.map((hit) => hit.title);

  describe('who may search', () => {
    it('anyone signed in, no one else', async () => {
      const customer = await createUser('customer');
      await listed('tht', ['The Beatles - Abbey Road LP']);

      await request(app.getHttpServer()).get('/catalog/search?q=abbey').expect(401);
      expect(titlesOf(await search(customer, { q: 'abbey' }))).toEqual([
        'The Beatles - Abbey Road LP',
      ]);
    });

    it.each([
      ['no query', {}],
      ['a query of one character', { q: 'a' }],
      ['a query of spaces', { q: '    ' }],
      ['a query over 100 characters', { q: 'a'.repeat(101) }],
      ['a shop it doesn’t know', { q: 'abbey', supplier: 'discogs' }],
      ['a flag that isn’t one', { q: 'abbey', used: 'maybe' }],
    ])('refuses %s', async (_case, query) => {
      const admin = await createUser('admin');

      await request(app.getHttpServer())
        .get('/catalog/search')
        .query(query)
        .set({ Authorization: `Bearer ${admin}` })
        .expect(400);
    });
  });

  describe('matching', () => {
    it('finds a record at every shop, best first, each hit in the shared shape', async () => {
      const admin = await createUser('admin');
      await listed('tht', ['The Beatles - Abbey Road LP', 'Pink Floyd - The Wall 2LP']);
      await listed('cosmic', ['The Beatles – Abbey Road (黑膠唱片LP)']);
      await listed('rotten_blues', ['【歐版黑膠】The Beatles《Abbey Road》']);

      const hits = await search(admin, { q: 'beatles abbey road' });

      expect(hits.map((hit) => hit.supplier).sort()).toEqual(['cosmic', 'rotten_blues', 'tht']);
      expect(hits[0].score).toBe(1);
    });

    it('finds the words out of order, in another width and case, or with a typo', async () => {
      const admin = await createUser('admin');
      await listed('tht', ['The Beatles - Abbey Road LP']);

      for (const q of ['abbey road beatles', 'ＡＢＢＥＹ　ＲＯＡＤ', 'ABBEY ROAD', 'abbey roda']) {
        expect(titlesOf(await search(admin, { q }))).toEqual(['The Beatles - Abbey Road LP']);
      }
    });

    it('finds Chinese and Japanese names, two characters included', async () => {
      const admin = await createUser('admin');
      await listed('tht', ['坂本龍一 Ryuichi Sakamoto - 1996 LP', '珍妮 - 第一張 LP']);
      await listed('rotten_blues', ['【日版黑膠】米津玄師《LOST CORNER》']);
      await listed('cosmic', ['珍珠 - 第一張 LP']);

      expect(titlesOf(await search(admin, { q: '坂本龍一' }))).toEqual([
        '坂本龍一 Ryuichi Sakamoto - 1996 LP',
      ]);
      expect(titlesOf(await search(admin, { q: '米津玄師' }))).toEqual([
        '【日版黑膠】米津玄師《LOST CORNER》',
      ]);
      // One character apart is another artist.
      expect(titlesOf(await search(admin, { q: '珍妮' }))).toEqual(['珍妮 - 第一張 LP']);
    });

    it('finds a name inside a run of Chinese, after the names that start a word', async () => {
      const admin = await createUser('admin');
      // Unspaced, 金珍妮 is one word to pg_trgm: 珍妮 is found as a substring.
      await listed('tht', ['金珍妮 Jennie - Ruby LP', '珍妮 - 第一張 LP']);

      const hits = await search(admin, { q: '珍妮' });

      expect(titlesOf(hits)).toEqual(['珍妮 - 第一張 LP', '金珍妮 Jennie - Ruby LP']);
      expect(hits[1].score).toBeLessThan(0.6);
    });

    it('takes % and _ in a query as themselves', async () => {
      const admin = await createUser('admin');
      await listed('tht', ['Various - Rare Grooves LP']);

      // As LIKE's wildcards these would match any title; as text, none here.
      expect(await search(admin, { q: '%%' })).toEqual([]);
      expect(await search(admin, { q: '__' })).toEqual([]);
    });

    it('ranks the exact name first, a near one after it', async () => {
      const admin = await createUser('admin');
      await listed('tht', ['坂本龍二 - Something LP', '坂本龍一 - 1996 LP']);

      const hits = await search(admin, { q: '坂本龍一' });

      expect(titlesOf(hits)).toEqual(['坂本龍一 - 1996 LP', '坂本龍二 - Something LP']);
      expect(hits[0].score).toBeGreaterThan(hits[1].score);
    });

    it('among equal matches, the title closest to the query as a whole first', async () => {
      const admin = await createUser('admin');
      await listed('tht', [
        'The Beatles - Abbey Road (Super Deluxe Box Set) 4LP',
        'The Beatles - Abbey Road LP',
      ]);

      expect(titlesOf(await search(admin, { q: 'abbey road' }))).toEqual([
        'The Beatles - Abbey Road LP',
        'The Beatles - Abbey Road (Super Deluxe Box Set) 4LP',
      ]);
    });

    it('finds nothing for a query no title is near', async () => {
      const admin = await createUser('admin');
      await listed('tht', ['The Beatles - Abbey Road LP']);

      expect(await search(admin, { q: 'zz' })).toEqual([]);
    });

    it(`returns ${ALBUMS} albums at most`, async () => {
      const admin = await createUser('admin');
      await listed(
        'tht',
        Array.from({ length: ALBUMS + 5 }, (_, index) => `Miles Davis - Kind of Blue #${index} LP`),
      );

      expect(await albumsFor(admin, { q: 'kind of blue' })).toHaveLength(ALBUMS);
    });
  });

  describe('filters', () => {
    beforeEach(async () => {
      await listed('tht', [
        'Bill Evans - Waltz for Debby LP',
        { title: 'Bill Evans - Waltz for Debby LP (二手)', isUsed: true },
        { title: 'Bill Evans - Waltz for Debby CD', isVinyl: false },
      ]);
      await listed('cosmic', ['Bill Evans – Waltz for Debby (黑膠唱片LP)']);
    });

    it('new vinyl only, unless asked', async () => {
      const admin = await createUser('admin');

      expect(titlesOf(await search(admin, { q: 'waltz for debby' })).sort()).toEqual([
        'Bill Evans - Waltz for Debby LP',
        'Bill Evans – Waltz for Debby (黑膠唱片LP)',
      ]);
    });

    it('used records, when asked', async () => {
      const admin = await createUser('admin');

      const hits = await search(admin, { q: 'waltz for debby', used: 'true' });

      expect(hits.filter((hit) => hit.isUsed).map((hit) => hit.title)).toEqual([
        'Bill Evans - Waltz for Debby LP (二手)',
      ]);
      expect(hits.every((hit) => hit.isVinyl)).toBe(true);
    });

    it('other goods, when asked', async () => {
      const admin = await createUser('admin');

      const hits = await search(admin, { q: 'waltz for debby', nonVinyl: 'true' });

      expect(hits.filter((hit) => !hit.isVinyl).map((hit) => hit.title)).toEqual([
        'Bill Evans - Waltz for Debby CD',
      ]);
      expect(hits.some((hit) => hit.isUsed)).toBe(false);
    });

    it('asking for more adds to what was found, pushing none of it out', async () => {
      // More vinyl albums than the old cap of 30, and other goods titled
      // closer to the query, so they rank first once asked for.
      const admin = await createUser('admin');
      await listed(
        'tht',
        Array.from({ length: 40 }, (_, index) => `Miles Davis - Kind of Blue #${index} LP`),
      );
      await listed(
        'cosmic',
        Array.from({ length: 10 }, (_, index) => ({
          title: `Kind of Blue ${index} CD`,
          isVinyl: false,
        })),
      );

      const vinyl = titlesOf(await search(admin, { q: 'kind of blue' }));
      const wider = titlesOf(await search(admin, { q: 'kind of blue', nonVinyl: 'true' }));

      expect(vinyl).toHaveLength(40);
      expect(wider).toEqual(expect.arrayContaining(vinyl));
      expect(wider).toHaveLength(50);
    });

    it('one shop', async () => {
      const admin = await createUser('admin');

      const hits = await search(admin, { q: 'waltz for debby', supplier: 'cosmic' });

      expect(hits.map((hit) => hit.supplier)).toEqual(['cosmic']);
    });
  });

  /** By the artist a title names, not any title the name is in (tracker.md §7.3). */
  describe('filtered by artist', () => {
    beforeEach(async () => {
      // Records first (offers cascade), then artists: an artist left by
      // another test would lend these tests its names.
      await prisma.product.deleteMany();
      await prisma.artist.deleteMany();
    });

    /** An artist known by these names, as tracking records them (§5.7). */
    const artistNamed = (...names: string[]) =>
      prisma.artist.create({
        data: {
          name: names[0],
          aliases: { create: names.map((name) => ({ name, normalized: normalizeName(name) })) },
        },
      });

    it('the titles whose artist is theirs, not those that only name them', async () => {
      const member = await createUser('customer');
      await listed('tht', [
        'Adele - 25 LP',
        'Adele - 21 LP',
        'Various Artists - Songs of Adele LP',
        'Adele Tribute Band - Hello LP',
        // No artist part to read: not known to be hers.
        'Adele 30 LP',
      ]);

      // No artist has the name yet: it counts alone.
      expect(titlesOf(await search(member, { artist: 'Adele' })).sort()).toEqual([
        'Adele - 21 LP',
        'Adele - 25 LP',
      ]);
      expect(await search(member, { q: 'adele' })).toHaveLength(5);
    });

    it('by any of their names, in any width or case', async () => {
      const member = await createUser('customer');
      await artistNamed('坂本龍一', 'Ryuichi Sakamoto');
      await listed('tht', ['坂本龍一 - async LP']);
      await listed('cosmic', ['Ryuichi Sakamoto - 1996 LP', 'Haruomi Hosono - Hosono House LP']);

      const expected = ['Ryuichi Sakamoto - 1996 LP', '坂本龍一 - async LP'];
      expect(titlesOf(await search(member, { artist: '坂本龍一' })).sort()).toEqual(expected);
      expect(
        titlesOf(await search(member, { artist: 'ＲＹＵＩＣＨＩ ＳＡＫＡＭＯＴＯ' })).sort(),
      ).toEqual(expected);
    });

    it('a record by two artists is in both', async () => {
      const member = await createUser('customer');
      await listed('tht', [
        'Bill Evans / Jim Hall - Undercurrent LP',
        'Bill Evans - Explorations LP',
      ]);

      expect(titlesOf(await search(member, { artist: 'Jim Hall' }))).toEqual([
        'Bill Evans / Jim Hall - Undercurrent LP',
      ]);
      expect(await search(member, { artist: 'Bill Evans' })).toHaveLength(2);
    });

    it('an artist part as a title writes it, as the album page sends: any of its names', async () => {
      const member = await createUser('customer');
      await listed('tht', ['坂本龍一 - async LP', 'Ryuichi Sakamoto - 1996 LP']);

      expect(await search(member, { artist: '坂本龍一 Ryuichi Sakamoto' })).toHaveLength(2);
    });

    it('words search among their albums', async () => {
      const member = await createUser('customer');
      await listed('tht', [
        'Adele - 25 LP',
        'Adele - 21 LP',
        'Taylor Swift - 1989 (25th Edition) LP',
      ]);

      expect(titlesOf(await search(member, { artist: 'Adele', q: '25' }))).toEqual([
        'Adele - 25 LP',
      ]);
    });

    it('words, an artist or both: neither is refused', async () => {
      const member = await createUser('customer');

      await request(app.getHttpServer())
        .get('/catalog/search')
        .set({ Authorization: `Bearer ${member}` })
        .expect(400);
    });
  });

  describe('albums', () => {
    it('a shop this host can’t read is found, but its listings aren’t trackable', async () => {
      // As the deployed API is refused by Candlelight's CDN (tracker.md §4).
      unreadable.add('candlelight');
      const member = await createUser('customer');
      await listed('tht', ['Coldplay - Parachutes LP']);
      await listed('candlelight', ['Coldplay - Parachutes 黑膠1LP']);

      const [album] = await albumsFor(member, { q: 'coldplay parachutes' });

      expect(
        Object.fromEntries(album.listings.map((listing) => [listing.supplier, listing.trackable])),
      ).toEqual({ tht: true, candlelight: false });
    });

    /** Each shop's listing's availability; equal scores come in either order. */
    const availabilityByShop = (album: CatalogAlbum) =>
      Object.fromEntries(album.listings.map((listing) => [listing.supplier, listing.availability]));

    it('groups one album’s listings at every shop, the shared shape, tracked by no one', async () => {
      const member = await createUser('customer');
      await listed('tht', ['Coldplay - Parachutes LP', 'Coldplay - X & Y 2LP']);
      await listed('cosmic', ['Coldplay - Parachutes（黑膠唱片 LP）']);
      await listed('rotten_blues', ['【歐版黑膠】Coldplay《Parachutes》']);

      const albums = await albumsFor(member, { q: 'coldplay parachutes' });

      for (const album of albums) expect(catalogAlbumSchema.parse(album)).toEqual(album);
      expect(albums[0]).toMatchObject({ artist: 'Coldplay', title: 'Parachutes' });
      expect(albums[0].listings.map((listing) => listing.supplier).sort()).toEqual([
        'cosmic',
        'rotten_blues',
        'tht',
      ]);
      expect(albums[0].productId).toBeNull();
      expect(albums[0].listings.every((listing) => !listing.watched)).toBe(true);
      expect(albums[0].listings.every((listing) => listing.trackable)).toBe(true);
      expect(albums[0].key).toBe(albums[0].listings[0].id);
    });

    it('keeps two pressings at one shop in one album; another album apart', async () => {
      const member = await createUser('customer');
      await listed('tht', ['Coldplay - Parachutes LP', 'Coldplay - Parachutes LP (Red Vinyl)']);
      await listed('tht', ['Coldplay - Parachutes Live LP']);

      const albums = await albumsFor(member, { q: 'coldplay parachutes' });

      const parachutes = albums.find((album) => album.title === 'Parachutes');
      expect(parachutes?.listings).toHaveLength(2);
      expect(albums.map((album) => album.title)).toContain('Parachutes Live');
    });

    it('the same album title by another artist is another album', async () => {
      const member = await createUser('customer');
      await listed('tht', ['Coldplay - Greatest Hits LP', 'Queen - Greatest Hits LP']);

      expect(await albumsFor(member, { q: 'greatest hits' })).toHaveLength(2);
    });

    /** The admin's correction, for everyone (§7.3, §5.9). */
    it('keeps a listing the admin split out as an album of its own, and says so', async () => {
      const member = await createUser('customer');
      await listed('tht', ['Coldplay - Parachutes LP']);
      const [reissue] = await listed('cosmic', ['Coldplay - Parachutes（黑膠唱片 LP）']);
      await listed('rotten_blues', ['【歐版黑膠】Coldplay《Parachutes》']);
      await prisma.albumSplit.create({
        data: { supplier: 'cosmic', externalId: reissue.externalId },
      });

      const albums = await albumsFor(member, { q: 'coldplay parachutes' });

      const suppliersOf = (album: CatalogAlbum) =>
        album.listings.map((listing) => listing.supplier).sort();
      expect(albums.map(suppliersOf).sort()).toEqual([['cosmic'], ['rotten_blues', 'tht']]);
      const alone = albums.find((album) => album.listings[0].supplier === 'cosmic');
      expect(alone?.listings[0].split).toBe(true);
      expect(albums.flatMap((album) => album.listings).filter((each) => each.split)).toHaveLength(
        1,
      );
    });

    it('names the record holding an album, and which of its listings this user tracks', async () => {
      const [tracker, other] = [await createUser('customer'), await createUser('customer')];
      const [tht] = await listed('tht', ['Coldplay - Parachutes LP']);
      await listed('cosmic', ['Coldplay - Parachutes（黑膠唱片 LP）']);
      const artist = await prisma.artist.create({ data: { name: 'Coldplay' } });
      const product = await prisma.product.create({
        include: { offers: true },
        data: {
          title: 'Parachutes',
          artistId: artist.id,
          offers: {
            create: {
              supplier: 'tht',
              externalId: tht.externalId,
              url: tht.url,
              sourceTitle: tht.title,
              priceCents: 100_000,
              availability: 'in_stock',
              lastCheckedAt: new Date(),
            },
          },
        },
      });
      const trackerId = jwt.decode<JwtPayload>(tracker).sub;
      await prisma.offerWatch.create({
        data: { userId: trackerId, offerId: product.offers[0].id },
      });

      const [mine] = await albumsFor(tracker, { q: 'coldplay parachutes' });
      const [theirs] = await albumsFor(other, { q: 'coldplay parachutes' });

      const watchedIn = (album: CatalogAlbum) =>
        album.listings.filter((listing) => listing.watched).map((listing) => listing.supplier);
      expect(mine.productId).toBe(product.id);
      // THT's listing is tracked; Cosmic's, on no record yet, isn't.
      expect(watchedIn(mine)).toEqual(['tht']);
      expect(theirs.productId).toBe(product.id);
      expect(watchedIn(theirs)).toEqual([]);
      // THT's was read when it was tracked; Cosmic's never has been.
      expect(availabilityByShop(mine)).toEqual({ tht: 'in_stock', cosmic: 'unknown' });
    });

    it('a listing on no record is a pre-order if its title says so, else unknown', async () => {
      const member = await createUser('customer');
      await listed('tht', ['Coldplay - Parachutes 2LP (12/11發行預訂)']);
      await listed('cosmic', ['Coldplay - Parachutes（黑膠唱片 LP）']);

      const [album] = await albumsFor(member, { q: 'coldplay parachutes' });

      expect(availabilityByShop(album)).toEqual({ tht: 'pre_order', cosmic: 'unknown' });
    });

    describe('price and stock', () => {
      const WALKED = new Date('2026-11-20T04:00:00Z');

      /** A shop's stock walked at WALKED, its list showing this listing so. */
      const walked = async (
        listing: { id: string; supplier: Supplier },
        stock: {
          priceCents: number;
          availability: 'in_stock' | 'sold_out';
          stockQty: number | null;
        },
      ) => {
        await prisma.catalogEntry.update({ where: { id: listing.id }, data: stock });
        await prisma.catalogStockRun.upsert({
          where: { supplier: listing.supplier },
          create: { supplier: listing.supplier, finishedAt: WALKED, pages: 1, entries: 1 },
          update: { finishedAt: WALKED },
        });
      };

      /** A record holding this listing, its offer read at `checkedAt`. */
      const offerOn = async (
        listing: { supplier: Supplier; externalId: string; url: string; title: string },
        checkedAt: Date,
      ) => {
        const artist = await prisma.artist.create({ data: { name: 'Coldplay' } });
        await prisma.product.create({
          data: {
            title: 'Parachutes',
            artistId: artist.id,
            offers: {
              create: {
                supplier: listing.supplier,
                externalId: listing.externalId,
                url: listing.url,
                sourceTitle: listing.title,
                priceCents: 140_000,
                availability: 'in_stock',
                stockQty: 5,
                lastCheckedAt: checkedAt,
              },
            },
          },
        });
      };

      it('a listing the list pages read: its price, stock and count, as of the walk', async () => {
        const member = await createUser('customer');
        const [tht] = await listed('tht', ['Coldplay - Parachutes LP']);
        await walked(tht, { priceCents: 158_000, availability: 'in_stock', stockQty: 2 });

        const [album] = await albumsFor(member, { q: 'coldplay parachutes' });

        expect(album.listings[0]).toMatchObject({
          availability: 'in_stock',
          priceCents: 158_000,
          currency: 'TWD',
          stockQty: 2,
          checkedAt: WALKED.toISOString(),
        });
      });

      it('the newer of a record’s offer and the list pages', async () => {
        const member = await createUser('customer');
        const [tht] = await listed('tht', ['Coldplay - Parachutes LP']);
        await walked(tht, { priceCents: 158_000, availability: 'sold_out', stockQty: 0 });

        // Read from its product page after the walk: the offer's.
        await offerOn(tht, new Date('2026-11-20T06:00:00Z'));
        expect(
          (await albumsFor(member, { q: 'coldplay parachutes' }))[0].listings[0],
        ).toMatchObject({ availability: 'in_stock', priceCents: 140_000, stockQty: 5 });

        // A walk since: the list's.
        await prisma.catalogStockRun.update({
          where: { supplier: 'tht' },
          data: { finishedAt: new Date('2026-11-20T08:00:00Z') },
        });
        expect(
          (await albumsFor(member, { q: 'coldplay parachutes' }))[0].listings[0],
        ).toMatchObject({
          availability: 'sold_out',
          priceCents: 158_000,
          stockQty: 0,
          checkedAt: '2026-11-20T08:00:00.000Z',
        });
      });

      describe('filtered by availability', () => {
        it('keeps the listings of the one asked for; an album with none left is dropped', async () => {
          const member = await createUser('customer');
          const [parachutesTht] = await listed('tht', ['Coldplay - Parachutes LP']);
          const [parachutesCosmic] = await listed('cosmic', [
            'Coldplay - Parachutes（黑膠唱片 LP）',
          ]);
          const [xy] = await listed('tht', ['Coldplay - X&Y LP']);
          await walked(parachutesTht, {
            priceCents: 158_000,
            availability: 'in_stock',
            stockQty: 2,
          });
          await walked(parachutesCosmic, {
            priceCents: 150_000,
            availability: 'sold_out',
            stockQty: 0,
          });
          await walked(xy, { priceCents: 120_000, availability: 'sold_out', stockQty: 0 });

          const inStock = await albumsFor(member, { q: 'coldplay', availability: 'in_stock' });
          const soldOut = await albumsFor(member, { q: 'coldplay', availability: 'sold_out' });

          expect(inStock.map((album) => album.listings.map((listing) => listing.id))).toEqual([
            [parachutesTht.id],
          ]);
          expect(
            soldOut.flatMap((album) => album.listings.map((listing) => listing.id)).sort(),
          ).toEqual([parachutesCosmic.id, xy.id].sort());
        });

        it('as search shows it: the newer of offer and list, or the title’s pre-order', async () => {
          const member = await createUser('customer');
          const [tht] = await listed('tht', ['Coldplay - Parachutes LP']);
          await walked(tht, { priceCents: 158_000, availability: 'sold_out', stockQty: 0 });
          // Read from its product page after the walk: in stock.
          await offerOn(tht, new Date('2026-11-20T06:00:00Z'));
          const [preOrder] = await listed('cosmic', [
            'Coldplay - Ghost Stories 2LP (12/11發行預訂)',
          ]);
          await listed('cosmic', ['Coldplay - Viva la Vida LP']);

          const idsOf = async (availability: string) =>
            (await search(member, { q: 'coldplay', availability })).map((listing) => listing.id);

          expect(await idsOf('in_stock')).toEqual([tht.id]);
          expect(await idsOf('sold_out')).toEqual([]);
          expect(await idsOf('pre_order')).toEqual([preOrder.id]);
        });

        it(`filters before the ${ALBUMS} albums are cut`, async () => {
          const member = await createUser('customer');
          await listed(
            'tht',
            Array.from(
              { length: ALBUMS + 5 },
              (_, index) => `Miles Davis - Kind of Blue #${index} LP`,
            ),
          );
          // Ranked last, its title the furthest from the query as a whole.
          const [preOrder] = await listed('cosmic', [
            'Miles Davis - Kind of Blue Legacy Edition Deluxe Box Set 4LP (12/11發行預訂)',
          ]);

          const ids = async (query: Record<string, string>) =>
            (await search(member, { q: 'kind of blue', ...query })).map((listing) => listing.id);

          expect(await ids({})).not.toContain(preOrder.id);
          expect(await ids({ availability: 'pre_order' })).toEqual([preOrder.id]);
        });

        it('not “unknown”, which says nothing is known', async () => {
          const member = await createUser('customer');

          await request(app.getHttpServer())
            .get('/catalog/search')
            .query({ q: 'coldplay', availability: 'unknown' })
            .set({ Authorization: `Bearer ${member}` })
            .expect(400);
        });
      });

      it('a listing nothing has read: no price, no time', async () => {
        const member = await createUser('customer');
        await listed('tht', ['Coldplay - Parachutes LP']);

        const [album] = await albumsFor(member, { q: 'coldplay parachutes' });

        expect(album.listings[0]).toMatchObject({
          availability: 'unknown',
          priceCents: null,
          stockQty: null,
          checkedAt: null,
        });
      });
    });
  });

  /** An album nobody tracks yet has a page of its own, from the copy (§12.3). */
  describe('the album a listing is in', () => {
    const albumOf = (token: string, catalogEntryId: string, status = 200) =>
      request(app.getHttpServer())
        .get(`/catalog/albums/${catalogEntryId}`)
        .set({ Authorization: `Bearer ${token}` })
        .expect(status);

    const suppliersOf = (album: CatalogAlbum) =>
      album.listings.map((listing) => listing.supplier).sort();

    it('anyone signed in, no one else', async () => {
      const [tht] = await listed('tht', ['Coldplay - Parachutes LP']);

      await request(app.getHttpServer()).get(`/catalog/albums/${tht.id}`).expect(401);
      await albumOf(await createUser('customer'), tht.id);
    });

    it('the album’s listings at every shop, in search’s shape; other albums left out', async () => {
      const member = await createUser('customer');
      await listed('tht', ['Coldplay - Parachutes LP', 'Coldplay - Parachutes Live LP']);
      const [cosmic] = await listed('cosmic', ['Coldplay - Parachutes（黑膠唱片 LP）']);
      await listed('rotten_blues', ['【歐版黑膠】Coldplay《Parachutes》', 'Queen - Parachutes LP']);

      const album = (await albumOf(member, cosmic.id)).body as CatalogAlbum;

      expect(catalogAlbumSchema.parse(album)).toEqual(album);
      expect(album).toMatchObject({ artist: 'Coldplay', title: 'Parachutes', productId: null });
      expect(suppliersOf(album)).toEqual(['cosmic', 'rotten_blues', 'tht']);
    });

    it('new vinyl, unless the listing is used or not vinyl', async () => {
      const member = await createUser('customer');
      const [lp, used, cd] = await listed('tht', [
        'Bill Evans - Waltz for Debby LP',
        { title: 'Bill Evans - Waltz for Debby LP (二手)', isUsed: true },
        { title: 'Bill Evans - Waltz for Debby CD', isVinyl: false },
      ]);

      const idsOf = async (id: string) =>
        ((await albumOf(member, id)).body as CatalogAlbum).listings.map((each) => each.id).sort();

      expect(await idsOf(lp.id)).toEqual([lp.id]);
      expect(await idsOf(used.id)).toEqual([lp.id, used.id].sort());
      expect(await idsOf(cd.id)).toEqual([lp.id, cd.id].sort());
    });

    it('a listing the admin split out is its album alone', async () => {
      const member = await createUser('customer');
      const [tht] = await listed('tht', ['Coldplay - Parachutes LP']);
      const [reissue] = await listed('cosmic', ['Coldplay - Parachutes（黑膠唱片 LP）']);
      await prisma.albumSplit.create({
        data: { supplier: 'cosmic', externalId: reissue.externalId },
      });

      const split = (await albumOf(member, reissue.id)).body as CatalogAlbum;
      const rest = (await albumOf(member, tht.id)).body as CatalogAlbum;

      expect(split.listings.map((each) => each.id)).toEqual([reissue.id]);
      expect(split.listings[0].split).toBe(true);
      expect(rest.listings.map((each) => each.id)).toEqual([tht.id]);
    });

    it('names the record when the album is tracked', async () => {
      const member = await createUser('customer');
      const [tht] = await listed('tht', ['Coldplay - Parachutes LP']);
      const [cosmic] = await listed('cosmic', ['Coldplay - Parachutes（黑膠唱片 LP）']);
      const artist = await prisma.artist.create({ data: { name: 'Coldplay' } });
      const product = await prisma.product.create({
        data: {
          title: 'Parachutes',
          artistId: artist.id,
          offers: {
            create: {
              supplier: 'tht',
              externalId: tht.externalId,
              url: tht.url,
              sourceTitle: tht.title,
              priceCents: 100_000,
              availability: 'in_stock',
              lastCheckedAt: new Date(),
            },
          },
        },
      });

      expect((await albumOf(member, cosmic.id)).body).toMatchObject({ productId: product.id });
    });

    it('a listing whose title the query wouldn’t find is still in its album', async () => {
      // A title naming no artist searches as itself; the listing is read
      // first whatever it scores.
      const member = await createUser('customer');
      const [odd] = await listed('tht', ['!!!']);

      expect(((await albumOf(member, odd.id)).body as CatalogAlbum).listings[0].id).toBe(odd.id);
    });

    it.each([
      ['a listing the shop delisted', async () => (await listed('tht', ['X - Y LP']))[0].id],
      ['an id that isn’t one', () => Promise.resolve('not-an-id')],
    ])('404 for %s', async (_case, idOf) => {
      const member = await createUser('customer');
      const id = await idOf();
      await prisma.catalogEntry.deleteMany();

      await albumOf(member, id, 404);
    });
  });

  /** Each answer says where its time went (load-testing.md §6.1). */
  describe('Server-Timing', () => {
    /** The header's phases, in order, each with a duration in ms. */
    const phasesOf = (header: string | undefined) =>
      (header ?? '').split(', ').map((entry) => {
        const match = /^([a-z]+);dur=(\d+\.\d)$/.exec(entry);
        if (!match) throw new Error(`not a phase: ${entry}`);
        return match[1];
      });

    it('search: every phase, from arrival to the albums', async () => {
      const member = await createUser('customer');
      await listed('tht', ['Coldplay - Parachutes LP']);

      const response = await request(app.getHttpServer())
        .get('/catalog/search')
        .query({ q: 'parachutes', artist: 'Coldplay' })
        .set({ Authorization: `Bearer ${member}` })
        .expect(200);

      expect(phasesOf(response.headers['server-timing'])).toEqual([
        'auth',
        'aliases',
        'listings',
        'artists',
        'offers',
        'walks',
        'stock',
        'splits',
        'group',
        'total',
      ]);
    });

    it('the album page: its listing read first, then search’s phases', async () => {
      const member = await createUser('customer');
      const [tht] = await listed('tht', ['Coldplay - Parachutes LP']);

      const response = await request(app.getHttpServer())
        .get(`/catalog/albums/${tht.id}`)
        .set({ Authorization: `Bearer ${member}` })
        .expect(200);

      expect(phasesOf(response.headers['server-timing'])).toEqual([
        'auth',
        'entry',
        'listings',
        'offers',
        'walks',
        'stock',
        'splits',
        'group',
        'total',
      ]);
    });
  });
});
