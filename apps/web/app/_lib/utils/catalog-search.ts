import type { CatalogAlbumListing, ListingAvailability, Supplier } from '@vinyl-order/shared';

/** The shops with a copied catalog to search. */
export const CATALOG_SHOPS: Supplier[] = ['tht', 'cosmic', 'rotten_blues', 'candlelight'];

/** Fewer characters match almost everything; the API refuses them too. */
export const MIN_SEARCH_LENGTH = 2;

/** A catalog search as the page's URL holds it, so going back keeps it. */
export interface CatalogSearchState {
  q: string;
  /** One shop, or every shop when undefined. */
  supplier: Supplier | undefined;
  used: boolean;
  nonVinyl: boolean;
}

/**
 * The search the home page's URL describes. An unknown `?shop=` searches
 * every shop rather than nothing.
 *
 * @param params - the page's search params
 */
export const toCatalogSearchState = (params: URLSearchParams): CatalogSearchState => {
  return {
    q: params.get('q') ?? '',
    supplier: CATALOG_SHOPS.find((shop) => shop === params.get('shop')),
    used: params.get('used') === '1',
    nonVinyl: params.get('nonVinyl') === '1',
  };
};

/**
 * The page of results the URL names, kept apart from the search: turning a
 * page shows other albums of the same answer, not a new search. Anything but
 * a whole number from 1 is page 1.
 *
 * @param params - the page's search params
 */
export const toCatalogPage = (params: URLSearchParams): number => {
  const page = Number(params.get('page'));
  return Number.isInteger(page) && page >= 1 ? page : 1;
};

/**
 * The home page's URL for a search; empty and off values are left out, and
 * page 1. A new search or filter names no page, so it starts at the first.
 */
export const catalogSearchHref = (
  { q, supplier, used, nonVinyl }: CatalogSearchState,
  page = 1,
): string => {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (supplier) params.set('shop', supplier);
  if (used) params.set('used', '1');
  if (nonVinyl) params.set('nonVinyl', '1');
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return query ? `/?${query}` : '/';
};

/**
 * A listing's availability as its badge says it. "Unknown" is said, not
 * hidden: a listing no list page or product page has read yet — one added
 * since the last stock walk — isn't guessed in stock.
 */
export const AVAILABILITY_BADGE: Record<ListingAvailability, { label: string; palette: string }> = {
  in_stock: { label: 'In stock', palette: 'green' },
  pre_order: { label: 'Pre-order', palette: 'blue' },
  sold_out: { label: 'Sold out', palette: 'gray' },
  unknown: { label: 'Unknown', palette: 'gray' },
};

/** The cheapest listing priced and of this availability; the first on a tie. */
const cheapestOf = (
  listings: CatalogAlbumListing[],
  availability: ListingAvailability,
): CatalogAlbumListing | undefined => {
  let cheapest: { listing: CatalogAlbumListing; priceCents: number } | undefined;
  for (const listing of listings) {
    const { priceCents } = listing;
    if (listing.availability !== availability || priceCents === null) continue;
    if (!cheapest || priceCents < cheapest.priceCents) cheapest = { listing, priceCents };
  }
  return cheapest?.listing;
};

/**
 * The listing an album shows while folded: the cheapest in stock, else the
 * cheapest pre-order — both can be bought — else the best match, sold out or
 * not yet read. Ties keep search's order.
 *
 * @param listings - an album's listings, best match first; never empty
 */
export const featuredListingOf = (listings: CatalogAlbumListing[]): CatalogAlbumListing =>
  cheapestOf(listings, 'in_stock') ?? cheapestOf(listings, 'pre_order') ?? listings[0];
