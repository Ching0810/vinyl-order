import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { ShopFetchError } from '../src/catalog/shop-fetcher';
import { ShopPageUnreadable } from '../src/catalog/supplier-adapter';
import { CANDLELIGHT, WacaAdapter } from '../src/catalog/waca-adapter';

/**
 * The WACA adapter, for Candlelight (docs/design/tracker.md §6): product
 * pages into offers. Its catalog comes with step 11b.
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
      ['below a product page', 'https://www.candlelightrecords.tw/product/detail/2734420/x'],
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
    });
  });

  it("walks no catalog yet: step 11b's", async () => {
    const { adapter, fetcher } = candlelight({});
    const walked: unknown[] = [];

    for await (const batch of adapter.syncCatalog()) walked.push(batch);
    for await (const batch of adapter.syncStock()) walked.push(batch);
    expect(walked).toEqual([]);
    expect(await adapter.syncPopular()).toEqual([]);
    expect(fetcher.asked).toHaveLength(0);
  });
});
