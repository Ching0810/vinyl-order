import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { COSMIC, EasyStoreAdapter, THT } from '../src/catalog/easystore-adapter';
import { ShopFetcher, ShopFetchError } from '../src/catalog/shop-fetcher';
import type {
  CatalogBatch,
  ParsedCatalogEntry,
  ParsedStock,
} from '../src/catalog/supplier-adapter';
import { ShopPageUnreadable } from '../src/catalog/supplier-adapter';

/**
 * The EasyStore adapter, for THT and Cosmic (docs/design/tracker.md §6):
 * product pages into offers, product sitemaps into catalog entries, the list
 * of every product into price and stock.
 *
 * The fixtures are the shops' public pages and sitemaps (2026-11-19),
 * trimmed to what is read. A fake fetch answers from them, so nothing here
 * reaches a shop. Pure, no app: kept as an e2e spec only because CI runs
 * those.
 */

const fixture = (name: string): string =>
  readFileSync(resolve(__dirname, 'fixtures/shops', name), 'utf8');

const TODAY = '2026-11-19';

const THT_IN_STOCK = 'https://www.thtrecords.com/products/山本剛-daahoud-lp';
const THT_PRE_ORDER =
  'https://www.thtrecords.com/products/grey-october-sound-late-night-lo-fi-2-lp-2027-2-17發行預訂-';
const COSMIC_PAGE =
  'https://www.cosmicmusicrecord.com/products/-wham-last-christmas-代購-黑膠唱片-lp';

/**
 * A fetcher that answers from fixtures, keyed by the URL as fetched; an
 * Error stands for a fetch that failed.
 */
const fakeFetcher = (pages: Record<string, string | Error>) => {
  const byHref = Object.fromEntries(
    Object.entries(pages).map(([url, body]) => [new URL(url).href, body]),
  );
  const asked: string[] = [];
  return {
    asked,
    fetchText: (url: string) => {
      asked.push(url);
      const body = byHref[url];
      if (body instanceof Error) return Promise.reject(body);
      return body === undefined
        ? Promise.reject(new Error(`no fixture for ${url}`))
        : Promise.resolve(body);
    },
  };
};

const tht = (pages: Record<string, string | Error>) => {
  const fetcher = fakeFetcher(pages);
  return { adapter: new EasyStoreAdapter(THT, { fetcher, today: () => TODAY }), fetcher };
};

/** Each batch's entries. */
const collect = async (batches: AsyncIterable<CatalogBatch>) => {
  const entries: ParsedCatalogEntry[][] = [];
  for await (const batch of batches) entries.push(batch.entries);
  return entries;
};

describe('EasyStore adapter (e2e)', () => {
  describe('a product page', () => {
    it('in stock, counted', async () => {
      const { adapter } = tht({ [THT_IN_STOCK]: fixture('easystore-tht-in-stock.html') });

      expect(await adapter.fetchOffer(THT_IN_STOCK)).toEqual({
        externalId: '山本剛-daahoud-lp',
        url: new URL(THT_IN_STOCK).href,
        sourceTitle: '山本剛 - Daahoud LP',
        priceCents: 118_000,
        currency: 'TWD',
        availability: 'in_stock',
        stockQty: 1,
        expectedAt: null,
        expectedNote: null,
        barcode: null,
        imageUrl: 'https://cdn.store-assets.com/s/270153/i/113461475.jpeg',
        title: 'Daahoud',
        artistNames: ['山本剛'],
        format: 'LP',
        edition: null,
        isVinyl: true,
        isUsed: false,
      });
    });

    it('a pre-order: from its title, with no count and its release day', async () => {
      const { adapter } = tht({ [THT_PRE_ORDER]: fixture('easystore-tht-pre-order.html') });

      expect(await adapter.fetchOffer(THT_PRE_ORDER)).toMatchObject({
        priceCents: 98_000,
        // The page says InStock; the title says 發行預訂.
        availability: 'pre_order',
        // "infinite_stock": the shop doesn't count it.
        stockQty: null,
        expectedAt: '2027-02-17',
        expectedNote: '2027/2/17發行預訂',
        format: '2LP',
      });
    });

    it("Cosmic: the same platform, a pre-order by its option's name", async () => {
      const fetcher = fakeFetcher({ [COSMIC_PAGE]: fixture('easystore-cosmic.html') });
      const adapter = new EasyStoreAdapter(COSMIC, { fetcher, today: () => TODAY });

      expect(await adapter.fetchOffer(COSMIC_PAGE)).toMatchObject({
        externalId: '-wham-last-christmas-代購-黑膠唱片-lp',
        sourceTitle: 'WHAM! - Last Christmas 【雪花片膠｜代購】（黑膠唱片 LP）',
        priceCents: 299_000,
        // Option "預購, LP".
        availability: 'pre_order',
        stockQty: 5,
        title: 'Last Christmas',
        artistNames: ['WHAM!'],
        edition: '雪花片膠',
        format: 'LP',
      });
    });

    it('Cosmic: a record sold in two options, its price from the first', async () => {
      const page = 'https://www.cosmicmusicrecord.com/products/-lp-adele-19';
      const fetcher = fakeFetcher({ [page]: fixture('easystore-cosmic-options.html') });
      const adapter = new EasyStoreAdapter(COSMIC, { fetcher, today: () => TODAY });

      expect(await adapter.fetchOffer(page)).toMatchObject({
        externalId: '-lp-adele-19',
        sourceTitle: '愛黛兒 Adele- 19（黑膠唱片 LP）',
        priceCents: 102_000,
        currency: 'TWD',
        // Options "預購, LP" (15) and "現貨, LP" (none).
        availability: 'pre_order',
        stockQty: 15,
        imageUrl: 'https://cdn.store-assets.com/s/971474/i/59930175.jpeg',
      });
    });

    it('sold out when no option can be bought', async () => {
      const html = fixture('easystore-tht-in-stock.html').replace(
        '"available":true',
        '"available":false',
      );
      const { adapter } = tht({ [THT_IN_STOCK]: html });

      expect((await adapter.fetchOffer(THT_IN_STOCK)).availability).toBe('sold_out');
    });

    it('a barcode when the shop fills one', async () => {
      const html = fixture('easystore-tht-in-stock.html').replace(
        '"barcode":null',
        '"barcode":"852428007792"',
      );
      const { adapter } = tht({ [THT_IN_STOCK]: html });

      expect((await adapter.fetchOffer(THT_IN_STOCK)).barcode).toBe('852428007792');
    });

    it('fetches the page at its canonical address, whatever was pasted', async () => {
      const { adapter, fetcher } = tht({ [THT_IN_STOCK]: fixture('easystore-tht-in-stock.html') });

      await adapter.fetchOffer('https://thtrecords.com/products/山本剛-daahoud-lp/?ref=x#top');

      expect(fetcher.asked).toEqual([new URL(THT_IN_STOCK).href]);
    });

    it.each([
      ['another shop', 'https://www.cosmicmusicrecord.com/products/x'],
      ['not a product page', 'https://www.thtrecords.com/collections/all'],
      ['below a product page', 'https://www.thtrecords.com/products/x/reviews'],
      ['not a URL', 'thtrecords.com/products/x'],
    ])('refuses %s without fetching', async (_case, url) => {
      const { adapter, fetcher } = tht({});

      await expect(adapter.fetchOffer(url)).rejects.toThrow(
        new ShopPageUnreadable('not a product page of this shop'),
      );
      expect(fetcher.asked).toHaveLength(0);
    });

    describe('a page it cannot read is refused, not read with gaps', () => {
      it.each([
        [
          'no JSON-LD',
          (html: string) => html.replace('application/ld+json', 'text/plain'),
          'no product data on the page',
        ],
        [
          'no price',
          (html: string) => html.replace('"price":1180,', ''),
          'no product data on the page',
        ],
        [
          'an unknown availability',
          (html: string) => html.replace('https://schema.org/InStock', 'InStock'),
          'no product data on the page',
        ],
        [
          'no variants',
          (html: string) => html.replace('variants = [', 'options = ['),
          'no variants on the page',
        ],
        [
          'variants without stock',
          (html: string) => html.replace('"infinite_stock":false,', ''),
          'variants not as expected',
        ],
      ])('%s', async (_case, change, message) => {
        const { adapter } = tht({ [THT_IN_STOCK]: change(fixture('easystore-tht-in-stock.html')) });

        await expect(adapter.fetchOffer(THT_IN_STOCK)).rejects.toThrow(
          new ShopPageUnreadable(message),
        );
      });
    });
  });

  describe('the catalog', () => {
    const index = fixture('easystore-sitemap-index.xml');
    const SITEMAP_1 = 'https://www.thtrecords.com/sitemap_products_1.xml';
    const SITEMAP_2 = 'https://www.thtrecords.com/sitemap_products_2.xml';

    it('walks the sitemap index, a file at a time', async () => {
      const { adapter, fetcher } = tht({
        'https://www.thtrecords.com/sitemap_products.xml': index,
        [SITEMAP_1]: fixture('easystore-sitemap-tht.xml'),
        [SITEMAP_2]: fixture('easystore-sitemap-tht.xml'),
      });

      const batches = await collect(adapter.syncCatalog());

      expect(fetcher.asked).toEqual([
        'https://www.thtrecords.com/sitemap_products.xml',
        SITEMAP_1,
        SITEMAP_2,
      ]);
      expect(batches).toHaveLength(2);
      expect(batches[0]).toEqual([
        {
          externalId: '山本剛-daahoud-lp',
          url: 'https://www.thtrecords.com/products/山本剛-daahoud-lp',
          title: '山本剛 - Daahoud LP',
          imageUrl: 'https://cdn.store-assets.com/s/270153/i/113461475.jpeg?width=480',
          priceCents: null,
          isVinyl: true,
          isUsed: false,
          sourceUpdatedAt: new Date('2026-11-18T08:05:17Z'),
        },
        expect.objectContaining({
          externalId: 'grey-october-sound-late-night-lo-fi-2-lp-2027-2-17發行預訂-',
          isVinyl: true,
        }),
      ]);
    });

    it("an entry's id is its offer's, so the two can be matched", async () => {
      const { adapter } = tht({
        'https://www.thtrecords.com/sitemap_products.xml': index.replace(
          /<sitemap>\s*<loc>[^<]*_2\.xml[\s\S]*?<\/sitemap>/,
          '',
        ),
        [SITEMAP_1]: fixture('easystore-sitemap-tht.xml'),
        [THT_IN_STOCK]: fixture('easystore-tht-in-stock.html'),
      });

      const [[entry]] = await collect(adapter.syncCatalog());
      const offer = await adapter.fetchOffer(entry.url);

      expect(offer.externalId).toBe(entry.externalId);
    });

    it('Cosmic: decodes the names, and flags a CD and a calendar as not vinyl', async () => {
      const fetcher = fakeFetcher({
        'https://www.cosmicmusicrecord.com/sitemap_products.xml': index.replaceAll(
          'www.thtrecords.com',
          'www.cosmicmusicrecord.com',
        ),
        'https://www.cosmicmusicrecord.com/sitemap_products_1.xml': fixture(
          'easystore-sitemap-cosmic.xml',
        ),
        'https://www.cosmicmusicrecord.com/sitemap_products_2.xml': fixture(
          'easystore-sitemap-cosmic.xml',
        ),
      });
      const adapter = new EasyStoreAdapter(COSMIC, { fetcher, today: () => TODAY });

      const [batch] = await collect(adapter.syncCatalog());

      expect(batch.map(({ title, isVinyl }) => ({ title, isVinyl }))).toEqual([
        { title: "Barbara Acklin - Someone Else's Arms【日盤】（CD）", isVinyl: false },
        {
          title: "鄭彩娟 JUNG CHAE YEON - 2027 SEASON'S GREETINGS【TIMELESS】（年曆）",
          isVinyl: false,
        },
      ]);
    });

    it('stops at a sitemap that lists nothing, rather than look empty', async () => {
      const { adapter } = tht({
        'https://www.thtrecords.com/sitemap_products.xml': index,
        [SITEMAP_1]: '<urlset></urlset>',
      });

      await expect(collect(adapter.syncCatalog())).rejects.toThrow(
        new ShopPageUnreadable('a product sitemap lists nothing'),
      );
    });

    describe('when the index fails: the files in turn, to the last', () => {
      const INDEX = 'https://www.thtrecords.com/sitemap_products.xml';
      const file = (n: number) => `https://www.thtrecords.com/sitemap_products_${n}.xml`;
      const timedOut = new ShopFetchError('failed', 'timed out', true);

      /** A sitemap file of `count` products, numbered from `from`. */
      const sitemapOf = (from: number, count: number) =>
        `<urlset>${Array.from(
          { length: count },
          (_, i) =>
            `<url><loc>https://www.thtrecords.com/products/record-${from + i}</loc>` +
            `<image:image><image:title>Test Artist - Record ${from + i} LP</image:title></image:image></url>`,
        ).join('')}</urlset>`;

      it('reads 1, 2, … and ends at the file with fewer than 300', async () => {
        const { adapter, fetcher } = tht({
          [INDEX]: timedOut,
          [file(1)]: sitemapOf(1, 300),
          [file(2)]: sitemapOf(301, 300),
          [file(3)]: sitemapOf(601, 246),
        });

        const batches = await collect(adapter.syncCatalog());

        expect(batches.map((batch) => batch.length)).toEqual([300, 300, 246]);
        expect(fetcher.asked).toEqual([INDEX, file(1), file(2), file(3)]);
      });

      it('ends at a file the same as the one before: past the last, EasyStore answers the last again', async () => {
        const { adapter, fetcher } = tht({
          [INDEX]: timedOut,
          [file(1)]: sitemapOf(1, 300),
          [file(2)]: sitemapOf(1, 300),
        });

        expect((await collect(adapter.syncCatalog())).map((batch) => batch.length)).toEqual([300]);
        expect(fetcher.asked).toEqual([INDEX, file(1), file(2)]);
      });

      it('ends at an empty file after the first: the last reached', async () => {
        const { adapter, fetcher } = tht({
          [INDEX]: timedOut,
          [file(1)]: sitemapOf(1, 300),
          [file(2)]: '<urlset></urlset>',
        });

        expect((await collect(adapter.syncCatalog())).map((batch) => batch.length)).toEqual([300]);
        expect(fetcher.asked).toEqual([INDEX, file(1), file(2)]);
      });

      it('throws at 200 files without an end: not known whole, so nothing is deleted', async () => {
        const pages: Record<string, string | Error> = { [INDEX]: timedOut };
        for (let n = 1; n <= 201; n += 1) pages[file(n)] = sitemapOf(n * 1000, 300);
        const { adapter, fetcher } = tht(pages);

        await expect(collect(adapter.syncCatalog())).rejects.toThrow(
          new ShopPageUnreadable('more product sitemaps than expected'),
        );
        expect(fetcher.asked).toHaveLength(201);
      });

      it('an empty first file is unreadable, not an empty shop', async () => {
        const { adapter } = tht({ [INDEX]: timedOut, [file(1)]: '<urlset></urlset>' });

        await expect(collect(adapter.syncCatalog())).rejects.toThrow(
          new ShopPageUnreadable('a product sitemap lists nothing'),
        );
      });

      it('a fetch the rules refuse is not a failed index: it stops', async () => {
        const { adapter } = tht({ [INDEX]: new ShopFetchError('refused', 'not https') });

        await expect(collect(adapter.syncCatalog())).rejects.toMatchObject({ kind: 'refused' });
      });
    });

    it('stops at an index that lists no sitemaps', async () => {
      const { adapter } = tht({
        'https://www.thtrecords.com/sitemap_products.xml': '<sitemapindex/>',
      });

      await expect(collect(adapter.syncCatalog())).rejects.toThrow(
        new ShopPageUnreadable('no product sitemaps listed'),
      );
    });
  });

  describe('price and stock, from the list of every product', () => {
    const page = (n: number) => `https://www.thtrecords.com/collections/all?page=${n}`;
    const LIST = fixture('easystore-collection.html');
    /** The same page, listing nothing: past the last page. */
    const EMPTY = LIST.replace(/"products":\[.*\](?=,"sort_by")/, '"products":[]');

    const stockOf = async (adapter: EasyStoreAdapter) => {
      const pages: ParsedStock[][] = [];
      for await (const batch of adapter.syncStock()) pages.push(batch.entries);
      return pages;
    };

    it('reads each product’s price in cents, whether it can be bought, and its count', async () => {
      const { adapter, fetcher } = tht({ [page(1)]: LIST, [page(2)]: EMPTY });

      expect(await stockOf(adapter)).toEqual([
        [
          // Sold out: nothing left of its one option.
          {
            externalId: 'what-is-your-name-the-now-now-and-never-2lp',
            priceCents: 188_000,
            available: false,
            stockQty: 0,
          },
          // A pre-order: "infinite" stock, so the shop gives no count.
          {
            externalId: 'olive-oil-vitamin-o-lp-2027-3-17發行預訂-',
            priceCents: 138_000,
            available: true,
            stockQty: null,
          },
          {
            externalId: '大野雄二-full-course-lp',
            priceCents: 128_000,
            available: true,
            stockQty: 2,
          },
        ],
      ]);
      expect(fetcher.asked).toEqual([page(1), page(2)]);
    });

    it('a product listing no options says no count, and doesn’t stop the walk', async () => {
      // As Cosmic lists a T-shirt (2026-11-20).
      const noOptions = LIST.replace(
        /("handle":"what-is-your-name-the-now-now-and-never-2lp".*?"variants":)\[[^\]]*\]/,
        '$1[]',
      );
      const { adapter } = tht({ [page(1)]: noOptions, [page(2)]: EMPTY });

      const [[first, ...rest]] = await stockOf(adapter);

      expect(first).toMatchObject({
        externalId: 'what-is-your-name-the-now-now-and-never-2lp',
        stockQty: null,
      });
      expect(rest).toHaveLength(2);
    });

    it('ends at a page the same as the one before: past the last, the last again', async () => {
      const { adapter, fetcher } = tht({ [page(1)]: LIST, [page(2)]: LIST });

      expect(await stockOf(adapter)).toHaveLength(1);
      expect(fetcher.asked).toEqual([page(1), page(2)]);
    });

    it.each([
      ['a first page listing nothing', EMPTY, 'the list of products lists nothing'],
      ['a page with no product list', '<html>maintenance</html>', 'no product list on the page'],
      [
        'a list not as expected',
        LIST.replace(/"available":(true|false),"variants/g, '"variants'),
        'the product list not as expected',
      ],
    ])('refuses %s', async (_case, body, message) => {
      const { adapter } = tht({ [page(1)]: body });

      await expect(stockOf(adapter)).rejects.toThrow(new ShopPageUnreadable(message));
    });
  });

  describe('the records its home page features', () => {
    /** Cosmic's adapter, its home page this HTML. */
    const cosmicHome = (html: string) =>
      new EasyStoreAdapter(COSMIC, {
        fetcher: fakeFetcher({ 'https://www.cosmicmusicrecord.com/': html }),
        today: () => TODAY,
      });

    it('Cosmic: its slideshow, a record a slide, in its order', async () => {
      const handles = await cosmicHome(fixture('easystore-home-slides.html')).syncPopular();

      expect(handles).toHaveLength(7);
      expect(handles[0]).toMatch(/^-田馥甄-hebe-/);
      expect(handles[6]).toMatch(/^-電台司令-radiohead-/);
      // Products around the slideshow aren't its slides.
      expect(handles).not.toContain('not-a-slide-above');
      expect(handles).not.toContain('not-a-slide');
    });

    it('Cosmic: a slide to a search, a collection, another host or nowhere is skipped', async () => {
      const slides = [
        { url: '/search?q=GTA6' },
        { url: '/collections/all' },
        { url: 'https://elsewhere.example/products/theirs' },
        { url: null },
        {},
        { title: 'A "];" in a title', url: 'https://www.cosmicmusicrecord.com/products/ours' },
      ];
      const html = `<script>window.__HH__=${JSON.stringify({ s: slides })};</script>`;

      expect(await cosmicHome(html).syncPopular()).toEqual(['ours']);
    });

    it.each([
      ['gone', '<ul class="splide__list"></ul>'],
      ['cut short', '<script>window.__HH__={"s":[{"url":"/products/a"}'],
      ['in another shape', '<script>window.__HH__={"slides":[{"url":"/products/a"}]};</script>'],
      ['empty', '<script>window.__HH__={"s":[]};</script>'],
    ])('Cosmic: a slideshow %s makes the page unreadable', async (_, html) => {
      await expect(cosmicHome(html).syncPopular()).rejects.toThrow(
        new ShopPageUnreadable('no featured products on the home page'),
      );
    });

    it('THT: the row under "Featured collection", not the players around it', async () => {
      const { adapter, fetcher } = tht({
        'https://www.thtrecords.com/': fixture('easystore-home-featured.html'),
      });

      const handles = await adapter.syncPopular();

      expect(handles).toHaveLength(4);
      expect(handles[0]).toMatch(/^菅野祐悟-yugo-kanno-仁王/);
      expect(handles).not.toContain('pro-ject-debut-evo-2');
      expect(handles).not.toContain('pro-ject-rpm-5-carbon');
      expect(fetcher.asked).toEqual(['https://www.thtrecords.com/']);
    });

    it('a home page featuring nothing it can read is unreadable', async () => {
      const { adapter } = tht({ 'https://www.thtrecords.com/': '<html>a new theme</html>' });

      await expect(adapter.syncPopular()).rejects.toThrow(
        new ShopPageUnreadable('no featured products on the home page'),
      );
    });
  });

  it("gives the fetcher the shop's hosts, product pages, sitemaps, list and home page — nothing else", async () => {
    const { rules } = new EasyStoreAdapter(THT);
    const fetch = jest.fn();

    expect(rules).toEqual({
      hosts: ['www.thtrecords.com', 'thtrecords.com'],
      paths: ['/products/', '/sitemap_products', '/collections/all'],
      pages: ['/'],
    });
    // robots.txt forbids search; the fetcher refuses it before sending.
    await expect(
      new ShopFetcher(rules, { fetch }).fetchText('https://www.thtrecords.com/search?q=x'),
    ).rejects.toMatchObject({ kind: 'refused' });
    expect(fetch).not.toHaveBeenCalled();
  });
});
