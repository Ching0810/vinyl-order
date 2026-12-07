import type {
  Availability,
  CatalogAlbumListing,
  CatalogSearchQuery,
  ListingAvailability,
  Supplier,
} from '@vinyl-order/shared';

/** The shops with a copied catalog to search. */
export const CATALOG_SHOPS: Supplier[] = ['tht', 'cosmic', 'rotten_blues', 'candlelight'];

/** Fewer characters match almost everything; the API refuses them too. */
export const MIN_SEARCH_LENGTH = 2;

/** The availabilities search filters by; not "unknown", which says nothing is known. */
export const CATALOG_AVAILABILITIES: Availability[] = ['in_stock', 'pre_order', 'sold_out'];

/** A catalog search as the page's URL holds it, so going back keeps it. */
export interface CatalogSearchState {
  q: string;
  /** Only this artist's albums, by any of their names, or any artist when undefined. */
  artist: string | undefined;
  /** One shop, or every shop when undefined. */
  supplier: Supplier | undefined;
  /** One availability, or any when undefined. */
  availability: Availability | undefined;
  used: boolean;
  nonVinyl: boolean;
}

/** No words and no filters: what the home page starts from. */
export const NEW_CATALOG_SEARCH: CatalogSearchState = {
  q: '',
  artist: undefined,
  supplier: undefined,
  availability: undefined,
  used: false,
  nonVinyl: false,
};

/**
 * The search the home page's URL describes. An unknown `?shop=` or
 * `?availability=` filters nothing rather than finding nothing.
 *
 * @param params - the page's search params
 */
export const toCatalogSearchState = (params: URLSearchParams): CatalogSearchState => {
  return {
    q: params.get('q') ?? '',
    artist: params.get('artist')?.trim() || undefined,
    supplier: CATALOG_SHOPS.find((shop) => shop === params.get('shop')),
    availability: CATALOG_AVAILABILITIES.find((choice) => choice === params.get('availability')),
    used: params.get('used') === '1',
    nonVinyl: params.get('nonVinyl') === '1',
  };
};

/**
 * The search to ask the API for, or null when there is nothing to search:
 * words too short to search and no artist. With an artist, short words are
 * left out rather than holding the search (tracker.md §7.3).
 */
export const toCatalogQuery = ({
  q,
  artist,
  supplier,
  availability,
  used,
  nonVinyl,
}: CatalogSearchState): CatalogSearchQuery | null => {
  const words = q.length >= MIN_SEARCH_LENGTH ? q : undefined;
  if (!words && !artist) return null;
  return { q: words, artist, supplier, availability, used, nonVinyl };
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
  { q, artist, supplier, availability, used, nonVinyl }: CatalogSearchState,
  page = 1,
): string => {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (artist) params.set('artist', artist);
  if (supplier) params.set('shop', supplier);
  if (availability) params.set('availability', availability);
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
