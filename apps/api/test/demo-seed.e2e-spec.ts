import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  type Cart,
  type Connection,
  DEMO_ACCOUNT,
  type Notification,
  type OrderSummary,
  type PublicUser,
  type Supplier,
  type SupplierOrder,
  type WatchedOffer,
} from '@vinyl-order/shared';
import request from 'supertest';
import { App } from 'supertest/types';

import { AppModule } from '../src/app.module';
import { searchTitleOf } from '../src/catalog/listing-title';
import { DemoSeedService, lastDropOf, monthOf } from '../src/demo/demo-seed.service';
import { PrismaService } from '../src/prisma/prisma.service';

/**
 * The demo account (docs/design/tracker.md §12.4): created once with sample
 * data picked from what the database has, signed in to with the published
 * password, and never touching anyone else's rows.
 */
describe('Demo account (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let seeder: DemoSeedService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    // A CLI's service, not the app's: constructed here as the CLI's module does.
    seeder = new DemoSeedService(prisma);
  });

  /** The demo account, if any; its orders first, which it can't take along (Restrict). */
  const removeDemoAccount = async () => {
    const user = await prisma.user.findUnique({ where: { email: DEMO_ACCOUNT.email } });
    if (!user) return;
    await prisma.payment.deleteMany({ where: { order: { userId: user.id } } });
    await prisma.order.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
  };

  beforeEach(async () => {
    await removeDemoAccount();
    await prisma.catalogEntry.deleteMany();
    await prisma.product.deleteMany();
    await prisma.artist.deleteMany();
  });

  afterAll(async () => {
    await removeDemoAccount();
    await app.close();
  });

  /** Someone else, tracking `records` records, each at two shops. */
  const anotherMemberTracking = async (records: number) => {
    const member = await prisma.user.create({
      data: { email: `member-${randomUUID()}@test.local`, passwordHash: 'unused' },
    });
    const artist = await prisma.artist.create({ data: { name: 'Test Artist' } });
    for (let index = 0; index < records; index += 1) {
      await prisma.product.create({
        data: {
          title: `Album ${index}`,
          artistId: artist.id,
          offers: {
            create: (['tht', 'cosmic'] as Supplier[]).map((supplier, place) => ({
              supplier,
              externalId: `album-${index}-${supplier}-${randomUUID()}`,
              url: `https://shop.test/${supplier}/${index}`,
              sourceTitle: `Test Artist - Album ${index} LP`,
              priceCents: 100_000 + place * 10_000,
              availability: 'in_stock' as const,
              lastCheckedAt: new Date(),
              watches: { create: { userId: member.id } },
              // The cheaper one dropped from 1 200 to 1 000.
              snapshots:
                place === 0
                  ? {
                      create: [
                        { priceCents: 120_000, availability: 'in_stock', takenAt: new Date(1) },
                        { priceCents: 100_000, availability: 'in_stock', takenAt: new Date(2) },
                      ],
                    }
                  : undefined,
            })),
          },
        },
      });
    }
    return member;
  };

  const inStock = async (count: number) => {
    for (let index = 0; index < count; index += 1) {
      const title = `In Stock ${index} LP`;
      await prisma.catalogEntry.create({
        data: {
          supplier: 'tht',
          externalId: `in-stock-${randomUUID()}`,
          url: `https://shop.test/in-stock/${index}`,
          title,
          searchTitle: searchTitleOf(title),
          priceCents: 90_000,
          availability: 'in_stock',
          stockQty: null,
          isVinyl: true,
          isUsed: false,
          syncedAt: new Date(),
        },
      });
    }
  };

  /**
   * Signs in with the published password, then asks as the session the
   * login gave. The token goes back as a bearer header: the cookie parser
   * is mounted in main.ts, which the test app doesn't run.
   */
  const signIn = async () => {
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send(DEMO_ACCOUNT)
      .expect(200);
    const cookies = ([] as string[]).concat(login.headers['set-cookie'] ?? []);
    const token = cookies
      .find((cookie) => cookie.startsWith('access_token='))
      ?.split(';')[0]
      .slice('access_token='.length);
    expect(token).toBeTruthy();
    return {
      get: (path: string) =>
        request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${token}`),
    };
  };

  it('creates the account, signed in to with the published password, and fills its pages', async () => {
    await anotherMemberTracking(4);
    await inStock(3);

    await expect(seeder.seed(new Date('2026-12-02T03:00:00Z'))).resolves.toEqual({
      created: true,
      watches: 4,
      cartLines: 2,
      orders: 3,
      supplierOrders: 4,
      notifications: 2,
    });

    const agent = await signIn();
    const me = (await agent.get('/auth/me').expect(200)).body as { user: PublicUser };
    expect(me.user).toMatchObject({ email: DEMO_ACCOUNT.email, role: 'customer' });

    const watches = (await agent.get('/watches').expect(200)).body as WatchedOffer[];
    expect(watches).toHaveLength(4);

    const cart = (await agent.get('/cart').expect(200)).body as Cart;
    expect(cart.items).toHaveLength(2);

    const orders = (await agent.get('/orders').expect(200)).body as Connection<OrderSummary>;
    expect(orders.edges.map(({ node }) => node.status).sort()).toEqual([
      'cancelled',
      'paid',
      'shipped',
    ]);

    const supplierOrders = (await agent.get('/supplier-orders').expect(200))
      .body as SupplierOrder[];
    expect(supplierOrders.map((order) => order.status).sort()).toEqual([
      'delivered',
      'ordered',
      'ordered',
      'shipped',
    ]);
    expect(supplierOrders.every((order) => order.orderNumber.startsWith('DEMO-'))).toBe(true);

    const notifications = (await agent.get('/notifications').expect(200))
      .body as Connection<Notification>;
    expect(notifications.edges).toHaveLength(2);
  });

  it('holds no stock: its orders link no listing', async () => {
    await anotherMemberTracking(4);
    await inStock(2);
    await seeder.seed();

    const lines = await prisma.orderItem.findMany({
      where: { order: { user: { email: DEMO_ACCOUNT.email } } },
    });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((line) => line.catalogEntryId === null)).toBe(true);
    const held = await prisma.catalogEntry.aggregate({ _sum: { reservedQty: true } });
    expect(held._sum.reservedQty).toBe(0);
  });

  it('leaves an account already there as it is', async () => {
    await anotherMemberTracking(2);
    await seeder.seed();
    const before = await prisma.order.count();

    await expect(seeder.seed()).resolves.toEqual({ created: false });
    expect(await prisma.order.count()).toBe(before);
  });

  it('wraps round when fewer records are tracked, and touches no one else', async () => {
    const member = await anotherMemberTracking(1);
    const theirWatches = await prisma.offerWatch.count({ where: { userId: member.id } });

    await expect(seeder.seed()).resolves.toMatchObject({
      created: true,
      watches: 1,
      cartLines: 0,
      orders: 3,
      supplierOrders: 4,
      notifications: 1,
    });
    expect(await prisma.offerWatch.count({ where: { userId: member.id } })).toBe(theirWatches);
    expect(await prisma.order.count({ where: { userId: member.id } })).toBe(0);
  });

  it('refuses when nothing is tracked yet, creating nothing', async () => {
    await expect(seeder.seed()).rejects.toThrow('No record is tracked yet');
    expect(await prisma.user.count({ where: { email: DEMO_ACCOUNT.email } })).toBe(0);
  });

  describe('lastDropOf', () => {
    const read = (priceCents: number, at: number) => ({ priceCents, takenAt: new Date(at) });

    it('is the last change when it lowered the price', () => {
      expect(lastDropOf([read(1000, 2), read(1200, 1)])).toEqual({
        fromPriceCents: 1200,
        toPriceCents: 1000,
        at: new Date(2),
      });
    });

    it('is none for a rise, an unchanged price, or no history', () => {
      expect(lastDropOf([read(1200, 2), read(1000, 1)])).toBeNull();
      expect(lastDropOf([read(1000, 2), read(1000, 1)])).toBeNull();
      expect(lastDropOf([read(1000, 1)])).toBeNull();
      expect(lastDropOf([])).toBeNull();
    });
  });

  it('monthOf is the UTC month', () => {
    expect(monthOf(new Date('2026-12-31T23:59:59Z'))).toBe('2026-12');
  });
});
