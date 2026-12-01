import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { Logger } from '@nestjs/common';

import { ShopFetchError } from '../src/catalog/shop-fetcher';
import type { CatalogBatch, ParsedStock } from '../src/catalog/supplier-adapter';
import { ShopPageUnreadable } from '../src/catalog/supplier-adapter';
import { CANDLELIGHT, WacaAdapter } from '../src/catalog/waca-adapter';

/**
 * The WACA adapter, for Candlelight (docs/design/tracker.md §6): product
 * pages into offers; the list of every product into the catalog, and with
 * the pre-order category, into price and stock — in one walk.
 *
 * The fixtures are the shop's public pages (2026-11-30), trimmed to what is
 * read. A fake fetch answers from them, so nothing here reaches the shop.
 * Pure, no app: kept as an e2e spec only because CI runs those.
 */

const fixture = (name: string): string =>
  readFileSync(resolve(__dirname, 'fixtures/shops', name), 'utf8');

const TODAY = '2026-11-30';

const page = (id: number) => `https://www.candlelightrecords.tw/product/detail/${id}`;
const PRE_ORDER = page(2696454);
const PRE_ORDER_UNTRACKED = page(2598928);
const USED = page(2734420);
const SOLD_OUT = page(1919160);

/** A fetcher that answers from fixtures, keyed by the URL as fetched. */
const fakeFetcher = (pages: Record<string, string | Error>) => {
  const asked: string[] = [];
  return {
    asked,
    fetchText: (url: string) => {
      asked.push(url);
      const body = pages[url];
      if (body instanceof Error) return Promise.reject(body);
      return body === undefined
        ? Promise.reject(new Error(`no fixture for ${url}`))
        : Promise.resolve(body);
    },
  };
};

const candlelight = (pages: Record<string, string | Error>) => {
  const fetcher = fakeFetcher(pages);
  return { adapter: new WacaAdapter(CANDLELIGHT, { fetcher, today: () => TODAY }), fetcher };
};

describe('WACA adapter (e2e)', () => {
  describe('a product page', () => {
    it('a pre-order: counted, with the date the page gives', async () => {
      const { adapter } = candlelight({ [PRE_ORDER]: fixture('waca-pre-order.html') });

      expect(await adapter.fetchOffer(PRE_ORDER)).toEqual({
        externalId: '2696454',
        url: PRE_ORDER,
        sourceTitle: '坂本龍一 Ryuichi Sakamoto - 1996 歐美版黑膠2LP',
        priceCents: 155_000,
        currency: 'TWD',
        availability: 'pre_order',
        // A pre-order the shop counts: 14 it can take.
        stockQty: 14,
        // availabilityStarts 2026-12-31T23:59:59+08:00, Taipei's day.
        expectedAt: '2026-12-31',
        expectedNote: null,
        barcode: null,
        imageUrl:
          'https://img.cloudimg.in/uploads/shops/37376/products/49/49f1b0a7d698ba2bf3bf5ec160a0c1f2.jpg',
        title: '1996',
        // Split where the script changes, as an artist's aliases (§6.2).
        artistNames: ['坂本龍一', 'Ryuichi Sakamoto'],
        format: '2LP',
        edition: '歐美版',
        isVinyl: true,
        isUsed: false,
      });
    });

    it("a pre-order the shop doesn't count: -1, no count", async () => {
      const { adapter } = candlelight({
        [PRE_ORDER_UNTRACKED]: fixture('waca-pre-order-untracked.html'),
      });

      expect(await adapter.fetchOffer(PRE_ORDER_UNTRACKED)).toMatchObject({
        priceCents: 145_000,
        availability: 'pre_order',
        stockQty: null,
        expectedAt: '2027-05-31',
      });
    });

    it('used, in stock', async () => {
      const { adapter } = candlelight({ [USED]: fixture('waca-used-in-stock.html') });

      expect(await adapter.fetchOffer(USED)).toMatchObject({
        sourceTitle: 'John Coltrane - My Favorite Things｜二手老膠1LP',
        priceCents: 100_000,
        availability: 'in_stock',
        stockQty: 1,
        expectedAt: null,
        isUsed: true,
        isVinyl: true,
      });
    });

    it('sold out', async () => {
      const { adapter } = candlelight({ [SOLD_OUT]: fixture('waca-sold-out.html') });

      expect(await adapter.fetchOffer(SOLD_OUT)).toMatchObject({
        priceCents: 108_000,
        availability: 'sold_out',
        stockQty: 0,
      });
    });

    it('a barcode when the shop fills one', async () => {
      const html = fixture('waca-used-in-stock.html').replace(
        '\\u0022gtin\\u0022:null',
        '\\u0022gtin\\u0022:\\u00224988005123456\\u0022',
      );
      const { adapter } = candlelight({ [USED]: html });

      expect((await adapter.fetchOffer(USED)).barcode).toBe('4988005123456');
    });

    it('a link with the name after the id, as older listings have', async () => {
      const { adapter, fetcher } = candlelight({ [USED]: fixture('waca-used-in-stock.html') });

      await adapter.fetchOffer(
        'https://www.candlelightrecords.tw/product/detail/2734420/john-coltrane-my-favorite-things',
      );

      expect(fetcher.asked).toEqual([USED]);
    });

    it('fetches the page at its canonical address, whatever was pasted', async () => {
      const { adapter, fetcher } = candlelight({ [USED]: fixture('waca-used-in-stock.html') });

      await adapter.fetchOffer(
        'https://candlelightrecords.tw/en/product/detail/2734420/?ref=x#top',
      );

      expect(fetcher.asked).toEqual([USED]);
    });

    it.each([
      ['another shop', 'https://www.thtrecords.com/product/detail/2734420'],
      ['not a product page', 'https://www.candlelightrecords.tw/product/all?page=1'],
      ['an id that is not one', 'https://www.candlelightrecords.tw/product/detail/abc'],
      ['below a product page', 'https://www.candlelightrecords.tw/product/detail/2734420/x/y'],
      ['not a URL', 'candlelightrecords.tw/product/detail/2734420'],
    ])('refuses %s without fetching', async (_case, url) => {
      const { adapter, fetcher } = candlelight({});

      await expect(adapter.fetchOffer(url)).rejects.toThrow(
        new ShopPageUnreadable('not a product page of this shop'),
      );
      expect(fetcher.asked).toHaveLength(0);
    });

    it('passes a failed fetch on', async () => {
      const failed = new ShopFetchError('failed', 'the shop answered 503', true);
      const { adapter } = candlelight({ [USED]: failed });

      await expect(adapter.fetchOffer(USED)).rejects.toBe(failed);
    });

    describe('a page it cannot read is refused, not read with gaps', () => {
      // Each logs what came instead; kept out of the test run's output.
      let warn: jest.SpyInstance;
      beforeEach(() => {
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      });
      afterEach(() => warn.mockRestore());

      it.each([
        [
          'no JSON-LD',
          (html: string) => html.replace('application/ld+json', 'text/plain'),
          'no product data on the page',
        ],
        [
          'no price',
          (html: string) => html.replace('"price":"1000",', ''),
          'no product data on the page',
        ],
        [
          'an unknown availability',
          (html: string) => html.replace('https://schema.org/InStock', 'InStock'),
          'no product data on the page',
        ],
        [
          'no options',
          (html: string) => html.replace('var shops = ', 'var other = '),
          'no options on the page',
        ],
        [
          'options without stock',
          (html: string) => html.replace('\\u0022stock\\u0022:1,', ''),
          'options not as expected',
        ],
      ])('%s', async (_case, change, message) => {
        const { adapter } = candlelight({ [USED]: change(fixture('waca-used-in-stock.html')) });

        await expect(adapter.fetchOffer(USED)).rejects.toThrow(new ShopPageUnreadable(message));
      });

      it('logs which page came instead of the product, for the server’s log alone', async () => {
        const other = '<html><head><title>Just a moment &amp; more</title></head></html>';
        const { adapter } = candlelight({ [USED]: other });

        await expect(adapter.fetchOffer(USED)).rejects.toThrow(
          new ShopPageUnreadable('no product data on the page'),
        );
        expect(warn).toHaveBeenCalledWith(
          `${USED}: no product data — ${other.length} chars, title "Just a moment & more"`,
        );
      });
    });
  });

  describe('the catalog and its stock, in one walk', () => {
    const ORIGIN = 'https://www.candlelightrecords.tw';
    const LIST_1 = `${ORIGIN}/product/all?page=1`;
    const LIST_2 = `${ORIGIN}/product/all?page=2`;
    const PRE_ORDERS = `${ORIGIN}/category/159866?page=1`;
    const shop = {
      [LIST_1]: fixture('waca-list-1.html'),
      [LIST_2]: fixture('waca-list-2.html'),
      [PRE_ORDERS]: fixture('waca-pre-order-category.html'),
    };

    const catalogOf = async (adapter: WacaAdapter) => {
      const batches: CatalogBatch[] = [];
      for await (const batch of adapter.syncCatalog()) batches.push(batch);
      return batches;
    };
    const stockOf = async (adapter: WacaAdapter) => {
      const entries: ParsedStock[] = [];
      for await (const batch of adapter.syncStock()) entries.push(...batch.entries);
      return entries;
    };

    it('the catalog: every card, to the last page the pagination names', async () => {
      const { adapter, fetcher } = candlelight(shop);

      const batches = await catalogOf(adapter);

      expect(fetcher.asked).toEqual([LIST_1, LIST_2]);
      expect(batches.map((batch) => batch.listedByIndex)).toEqual([true, true]);
      expect(batches[0].entries[0]).toEqual({
        externalId: '2598928',
        url: page(2598928),
        // Its entities decoded.
        title: '大野雄二、You & Explosion Band - 魯邦三世 ルパン三世 Part 2 原聲帶 第一輯 紅膠1LP',
        imageUrl: expect.stringMatching(
          /^https:\/\/img\.cloudimg\.in\/uploads\/shops\/37376\/products\//,
        ) as string,
        priceCents: 145_000,
        isVinyl: true,
        isUsed: false,
        sourceUpdatedAt: null,
      });
      expect(batches[0].entries[1]).toMatchObject({ externalId: '2734420', isUsed: true });
      expect(batches[1].entries.map((entry) => [entry.externalId, entry.url])).toEqual([
        // Linked with its name after the id: the id alone kept.
        ['1931483', page(1931483)],
        ['1921148', page(1921148)],
        ['1921174', page(1921174)],
      ]);
      expect(batches[1].entries[1].title).toBe('<絕版>Tzusing – 東方不敗 黑膠2LP');
    });

    it('the stock: as the catalog walk read it, with the pre-order category', async () => {
      const { adapter, fetcher } = candlelight(shop);
      await catalogOf(adapter);
      fetcher.asked.length = 0;

      const entries = await stockOf(adapter);

      // The list isn't read again: only the pre-order category.
      expect(fetcher.asked).toEqual([PRE_ORDERS]);
      expect(entries).toEqual([
        {
          externalId: '2598928',
          priceCents: 145_000,
          available: true,
          stockQty: null,
          preOrder: true,
        },
        {
          externalId: '2734420',
          priceCents: 100_000,
          available: true,
          stockQty: null,
          preOrder: false,
        },
        {
          externalId: '2734425',
          priceCents: 280_000,
          available: true,
          stockQty: null,
          preOrder: false,
        },
        // 已售完: no price shown.
        {
          externalId: '1931483',
          priceCents: null,
          available: false,
          stockQty: null,
          preOrder: false,
        },
        {
          externalId: '1921148',
          priceCents: null,
          available: false,
          stockQty: null,
          preOrder: false,
        },
        // On sale: $980, now $700.
        {
          externalId: '1921174',
          priceCents: 70_000,
          available: true,
          stockQty: null,
          preOrder: false,
        },
      ]);
    });

    it('the stock, without a catalog walk before it: the list read for it', async () => {
      const { adapter, fetcher } = candlelight(shop);

      const entries = await stockOf(adapter);

      expect(fetcher.asked).toEqual([PRE_ORDERS, LIST_1, LIST_2]);
      expect(entries).toHaveLength(6);
    });

    it('a catalog walk is handed on once: the next stock reads the list', async () => {
      const { adapter, fetcher } = candlelight(shop);
      await catalogOf(adapter);
      await stockOf(adapter);
      fetcher.asked.length = 0;

      await stockOf(adapter);

      expect(fetcher.asked).toEqual([PRE_ORDERS, LIST_1, LIST_2]);
    });

    it('a page with no cards before the last stops the walk, so nothing is deleted', async () => {
      const { adapter } = candlelight({ ...shop, [LIST_2]: '<html></html>' });

      await expect(catalogOf(adapter)).rejects.toThrow(
        new ShopPageUnreadable('a list page lists nothing'),
      );
    });

    it('more pages than any shop of ours has: refused', async () => {
      const html = fixture('waca-list-1.html').replace('data-page="2"', 'data-page="5000"');
      const { adapter, fetcher } = candlelight({ [LIST_1]: html });

      await expect(catalogOf(adapter)).rejects.toThrow(
        new ShopPageUnreadable('more list pages than expected'),
      );
      expect(fetcher.asked).toEqual([LIST_1]);
    });

    it('no home page picks yet', async () => {
      const { adapter, fetcher } = candlelight({});

      expect(await adapter.syncPopular()).toEqual([]);
      expect(fetcher.asked).toHaveLength(0);
    });
  });
});
