import type { Supplier } from '@vinyl-order/shared';
import { z } from 'zod';

import { availabilityOf } from './availability';
import { readListingTitle, splitArtistNames } from './listing-title';
import { ShopFetcher, type ShopRules } from './shop-fetcher';
import {
  type CatalogBatch,
  handleFromUrl,
  parseJson,
  type ParsedOffer,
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
}

export const CANDLELIGHT: WacaShop = {
  supplier: 'candlelight',
  origin: 'https://www.candlelightrecords.tw',
  hosts: ['www.candlelightrecords.tw', 'candlelightrecords.tw'],
};

/** Product pages: robots.txt allows them (§4). The catalog's paths come with 11b. */
const PATHS = ['/product/detail/'];

/**
 * A product page's path, `/product/detail/<id>`, also under `/en/`. The id
 * in the path is the handle: the catalog's pages link it, while the JSON-LD's
 * `productID` is the shop's SKU.
 */
const PRODUCT_PATH = /^(?:\/en)?\/product\/detail\/(\d+)\/?$/;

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

/**
 * `var shops = JSON.stringify(JSON.parse('…'))`: the theme's data for the
 * page, as JSON inside a single-quoted JavaScript string — quotes written
 * `"`, slashes `\\\/`.
 */
const SHOPS_SCRIPT = /var shops = JSON\.stringify\(JSON\.parse\('((?:[^'\\]|\\.)*)'\)\)/;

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

/**
 * Reads a WACA shop (tracker.md §6): a product page for an offer. The
 * catalog — its list pages and sitemap — comes with step 11b; until then the
 * walks find nothing, and `catalog:sync` leaves the shop out.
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

    const ld = readProductLd(html);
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

  // The catalog's walks: step 11b.
  async *syncCatalog(): AsyncIterable<CatalogBatch> {}

  async *syncStock(): AsyncIterable<StockBatch> {}

  syncPopular(): Promise<string[]> {
    return Promise.resolve([]);
  }
}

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
