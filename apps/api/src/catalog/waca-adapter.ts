import { Logger } from '@nestjs/common';
import type { Supplier } from '@vinyl-order/shared';
import { z } from 'zod';

import { availabilityOf } from './availability';
import { readListingTitle, splitArtistNames } from './listing-title';
import { ShopFetcher, type ShopRules } from './shop-fetcher';
import { textOf } from './sitemap';
import {
  type CatalogBatch,
  handleFromUrl,
  parseJson,
  type ParsedCatalogEntry,
  type ParsedOffer,
  type ParsedStock,
  type StockBatch,
  type SupplierAdapter,
  ShopPageUnreadable,
  taipeiToday,
} from './supplier-adapter';

/** A WACA shop: Candlelight (tracker.md §4). */
export interface WacaShop {
  supplier: Supplier;
  /** Where the shop serves from, e.g. `https://www.candlelightrecords.tw`. */
  origin: string;
  /** The hosts a pasted URL may name; the bare domain redirects to `www.`. */
  hosts: readonly string[];
  /** The category that lists the shop's pre-orders: its titles don't say. */
  preOrderCategory: string;
}

export const CANDLELIGHT: WacaShop = {
  supplier: 'candlelight',
  origin: 'https://www.candlelightrecords.tw',
  hosts: ['www.candlelightrecords.tw', 'candlelightrecords.tw'],
  // 預購商品 (Pre-Order).
  preOrderCategory: '159866',
};

/**
 * Product pages, the list of every product and the categories: robots.txt
 * allows all three (§4).
 */
const PATHS = ['/product/detail/', '/product/all', '/category/'];

/**
 * A product page's path, `/product/detail/<id>`, also under `/en/`, and
 * with a name after the id, as some older listings link it. The id is the
 * handle: the list pages link it, while the JSON-LD's `productID` is the
 * shop's SKU.
 */
const PRODUCT_PATH = /^(?:\/en)?\/product\/detail\/(\d+)(?:\/[^/]+)?\/?$/;

/**
 * List pages read at most, whatever the pagination says: 20 products a
 * page, so a shop of 20 000. Candlelight had 462 (2026-11-30).
 */
const MAX_PAGES = 1000;

const SCHEMA_ORG = 'https://schema.org/';

/** The page's JSON-LD Product: name, price, availability and its date. */
const productLd = z.object({
  '@type': z.literal('Product'),
  name: z.string().min(1),
  image: z.string().optional(),
  offers: z.object({
    // A string: "1550".
    price: z.coerce.number().nonnegative(),
    priceCurrency: z.string().length(3),
    availability: z.string().startsWith(SCHEMA_ORG),
    /** A pre-order's expected date, e.g. `2026-12-31T23:59:59+08:00`. */
    availabilityStarts: z.iso.datetime({ offset: true }).optional(),
  }),
});

/** The page's `var shops`: each option's stock and barcode. */
const shops = z.object({
  product_standards: z
    .array(
      z.object({
        // -1 when the shop doesn't count it.
        stock: z.number().int(),
        gtin: z.string().nullable(),
      }),
    )
    .min(1),
});

const LD_SCRIPT = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;

const logger = new Logger('WacaAdapter');

/**
 * `var shops = JSON.stringify(JSON.parse('…'))`: the theme's data for the
 * page, as JSON inside a single-quoted JavaScript string — quotes written
 * `"`, slashes `\\\/`.
 */
const SHOPS_SCRIPT = /var shops = JSON\.stringify\(JSON\.parse\('((?:[^'\\]|\\.)*)'\)\)/;

/** Where one product's card begins on a list page. */
const CARD_START = '<li data-is-reservable';

/** A card's link to its product page; the id, then perhaps a name. */
const CARD_LINK = /href="(https:\/\/[^"]+)"/;
const CARD_TITLE = /<h4 class="pt_title[^>]*>([^<]*)<\/h4>/;
const CARD_IMAGE = /background-image:\s*url\(([^)\s]+)\)/;

/**
 * A card's price: the sale price when it has one, else the regular. Two
 * patterns, not one: the regular comes first on a sale's card, and a
 * pattern of either would take it.
 */
const CARD_SALE_PRICE = /class="pt_sale[^>]*>\s*\$([\d,]+(?:\.\d+)?)/;
const CARD_PRICE = /class="js_origin_price[^>]*>\s*\$([\d,]+(?:\.\d+)?)/;

/** A card the theme marks 已售完: no price, no cart button. */
const CARD_SOLD_OUT = /class="pt_soldout/;

/** The pagination's page numbers, the last page among them. */
const PAGINATION = /class="pt_pagination_list[\s\S]*?<\/ul>/;
const PAGE_NUMBER = /data-page="(\d+)"/g;

/** A JavaScript string literal's escapes undone: what `JSON.parse` is given. */
const JS_ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t' };
const unescapeJsString = (literal: string): string =>
  literal.replace(/\\(?:u([0-9a-fA-F]{4})|([\s\S]))/g, (_, hex?: string, char?: string) =>
    hex ? String.fromCharCode(parseInt(hex, 16)) : (JS_ESCAPES[char!] ?? char!),
  );

export interface WacaAdapterOptions {
  /** Tests pass one with a fake fetch; the default goes to the shop. */
  fetcher?: Pick<ShopFetcher, 'fetchText'>;
  /** `YYYY-MM-DD` in Taipei, for a title's "12月". */
  today?: () => string;
}

/** One card of a list page. */
interface Card {
  externalId: string;
  url: string;
  title: string;
  imageUrl: string | null;
  priceCents: number | null;
  available: boolean;
}

/**
 * Reads a WACA shop (tracker.md §6): its list of every product for the
 * catalog, with price and stock; its pre-order category; and a product page
 * for an offer.
 *
 * The list's cards carry a product's name, image, price and whether it's
 * sold out, so **one walk gives both the catalog and the stock** (§7.2):
 * `syncCatalog` keeps what it read, and `syncStock` hands it on rather than
 * reading the ~460 pages again — the sitemap names nothing, and a second
 * walk would double a nightly run. A process that hasn't walked the catalog
 * walks the list itself.
 *
 * The page carries what an offer needs in two scripts: a JSON-LD Product
 * (name, price, availability, a pre-order's date) and the theme's `var
 * shops` (each option's stock and barcode). Both are validated; a page
 * missing either is unreadable rather than an offer with gaps (§6.3).
 */
export class WacaAdapter implements SupplierAdapter {
  readonly supplier: Supplier;
  readonly rules: ShopRules;
  private readonly fetcher: Pick<ShopFetcher, 'fetchText'>;
  private readonly today: () => string;
  /** The last catalog walk's pages, as stock, until `syncStock` takes them. */
  private walked: ParsedStock[][] | null = null;

  constructor(
    private readonly shop: WacaShop,
    options: WacaAdapterOptions = {},
  ) {
    this.supplier = shop.supplier;
    this.rules = { hosts: shop.hosts, paths: PATHS };
    this.fetcher = options.fetcher ?? new ShopFetcher(this.rules);
    this.today = options.today ?? (() => taipeiToday());
  }

  async fetchOffer(url: string): Promise<ParsedOffer> {
    const handle = handleFromUrl(url, this.shop.hosts, PRODUCT_PATH);
    if (handle === null) throw new ShopPageUnreadable('not a product page of this shop');
    const pageUrl = new URL(`/product/detail/${handle}`, this.shop.origin).href;
    const html = await this.fetcher.fetchText(pageUrl);

    let ld: z.infer<typeof productLd>;
    try {
      ld = readProductLd(html);
    } catch (error) {
      // A 200 without the product: which page came instead goes to the
      // server's own log — a laptop gets the product where the API's host
      // abroad didn't (tracker.md §15).
      logger.warn(`${pageUrl}: no product data — ${html.length} chars, ${titleOf(html)}`);
      throw error;
    }
    const options = readOptions(html);
    const read = readListingTitle(ld.name, this.today());
    const { availability, availabilityStarts } = ld.offers;
    const starts = availabilityStarts ? taipeiToday(new Date(availabilityStarts)) : null;

    return {
      externalId: handle,
      url: pageUrl,
      sourceTitle: ld.name,
      priceCents: Math.round(ld.offers.price * 100),
      currency: ld.offers.priceCurrency,
      availability: availabilityOf({
        available: availability !== `${SCHEMA_ORG}OutOfStock`,
        preOrder: read.isPreOrder || availability === `${SCHEMA_ORG}PreOrder`,
      }),
      stockQty: options.some((option) => option.stock < 0)
        ? null
        : options.reduce((sum, option) => sum + option.stock, 0),
      // The page's date first; the title's note when it has one and the page none.
      expectedAt: starts ?? read.expected?.at ?? null,
      expectedNote: starts ? null : (read.expected?.note ?? null),
      barcode: options.map((option) => option.gtin?.trim()).find(Boolean) ?? null,
      imageUrl: ld.image ?? null,
      title: read.title,
      artistNames: read.artist ? splitArtistNames(read.artist) : [],
      format: read.format,
      edition: read.edition,
      isVinyl: read.isVinyl,
      isUsed: read.isUsed,
    };
  }

  /**
   * The catalog, from `/product/all?page=N`, to the last page its
   * pagination names. A walk that can't reach it throws: a short walk
   * listed by the index would delete the listings it missed.
   */
  async *syncCatalog(): AsyncIterable<CatalogBatch> {
    const walked: ParsedStock[][] = [];
    this.walked = walked;
    const today = this.today();
    for await (const cards of this.walk('/product/all')) {
      walked.push(cards.map(stockOf));
      yield { entries: cards.map((card) => entryOf(card, today)), listedByIndex: true };
    }
  }

  /**
   * Price and whether it can be bought, as the catalog walk read them —
   * or, without one, from the list's pages — and pre-order from the
   * pre-order category, read first.
   */
  async *syncStock(): AsyncIterable<StockBatch> {
    const preOrders = new Set<string>();
    for await (const cards of this.walk(`/category/${this.shop.preOrderCategory}`)) {
      for (const card of cards) preOrders.add(card.externalId);
    }
    const withPreOrder = (entries: ParsedStock[]): StockBatch => ({
      entries: entries.map((entry) => ({ ...entry, preOrder: preOrders.has(entry.externalId) })),
    });

    const walked = this.walked;
    this.walked = null;
    if (walked) {
      for (const entries of walked) yield withPreOrder(entries);
      return;
    }
    for await (const cards of this.walk('/product/all')) yield withPreOrder(cards.map(stockOf));
  }

  /** Not read yet: the home page's picks wait (§7.2). */
  syncPopular(): Promise<string[]> {
    return Promise.resolve([]);
  }

  /**
   * A list's cards, a page at a time, to the last page its pagination
   * names on the first. A page with no cards before then throws.
   */
  private async *walk(path: string): AsyncIterable<Card[]> {
    let last = 1;
    for (let page = 1; page <= last; page += 1) {
      const html = await this.fetcher.fetchText(`${this.shop.origin}${path}?page=${page}`);
      if (page === 1) {
        last = lastPageOf(html);
        if (last > MAX_PAGES) throw new ShopPageUnreadable('more list pages than expected');
      }
      const cards = this.readCards(html);
      if (cards.length === 0) throw new ShopPageUnreadable('a list page lists nothing');
      yield cards;
    }
  }

  /** A list page's cards; one without a product link or a name is left out. */
  private readCards(html: string): Card[] {
    return html
      .split(CARD_START)
      .slice(1)
      .flatMap((card) => {
        const link = CARD_LINK.exec(card)?.[1];
        const handle = link ? handleFromUrl(link, this.shop.hosts, PRODUCT_PATH) : null;
        const title = textOf(CARD_TITLE.exec(card)?.[1] ?? '').replace(/\s+/g, ' ');
        if (handle === null || !title) return [];
        const price = (CARD_SALE_PRICE.exec(card) ?? CARD_PRICE.exec(card))?.[1];
        const dollars = price ? price.replace(/,/g, '') : null;
        return [
          {
            externalId: handle,
            url: new URL(`/product/detail/${handle}`, this.shop.origin).href,
            title,
            imageUrl: CARD_IMAGE.exec(card)?.[1] ?? null,
            priceCents: dollars === null ? null : Math.round(Number(dollars) * 100),
            available: !CARD_SOLD_OUT.test(card),
          },
        ];
      });
  }
}

/** The last page a list's pagination names; 1 when it has none. */
const lastPageOf = (html: string): number => {
  const pagination = PAGINATION.exec(html)?.[0] ?? '';
  return Math.max(1, ...[...pagination.matchAll(PAGE_NUMBER)].map(([, page]) => Number(page)));
};

const entryOf = (card: Card, today: string): ParsedCatalogEntry => {
  const read = readListingTitle(card.title, today);
  return {
    externalId: card.externalId,
    url: card.url,
    title: card.title,
    imageUrl: card.imageUrl,
    priceCents: card.priceCents,
    isVinyl: read.isVinyl,
    isUsed: read.isUsed,
    // The list gives none, and the sitemap's moves for a stock change (§7.2).
    sourceUpdatedAt: null,
  };
};

const stockOf = (card: Card): ParsedStock => ({
  externalId: card.externalId,
  priceCents: card.priceCents,
  available: card.available,
  // Cards give no count; the product page does (fetchOffer).
  stockQty: null,
});

/** A page's `<title>`, short, for the log. */
const titleOf = (html: string): string => {
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1];
  return title === undefined ? 'no title' : `title "${textOf(title).slice(0, 80)}"`;
};

/** The page's JSON-LD Product, validated. */
const readProductLd = (html: string): z.infer<typeof productLd> => {
  for (const [, json] of html.matchAll(LD_SCRIPT)) {
    const parsed = productLd.safeParse(parseJson(json));
    if (parsed.success) return parsed.data;
  }
  throw new ShopPageUnreadable('no product data on the page');
};

/** The theme's options, from `var shops`, validated. */
const readOptions = (html: string): z.infer<typeof shops>['product_standards'] => {
  const literal = SHOPS_SCRIPT.exec(html)?.[1];
  if (literal === undefined) throw new ShopPageUnreadable('no options on the page');
  const parsed = shops.safeParse(parseJson(unescapeJsString(literal)));
  if (!parsed.success) throw new ShopPageUnreadable('options not as expected');
  return parsed.data.product_standards;
};
