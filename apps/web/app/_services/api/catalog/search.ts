import type { CatalogAlbum, CatalogSearchQuery } from '@vinyl-order/shared';

import { type ReadOptions, http } from '@/lib/core/http';

/**
 * GET /catalog/search — the shops' copied catalogs, as albums: each with its
 * listing at every shop that carries it, best first, up to 150. Signed in
 * only. Words, an artist, or both; new vinyl unless `used` or `nonVinyl`
 * asks for more. A flag is sent only when on, a filter only when set.
 */
export const searchCatalog = (
  { q, artist, supplier, availability, used, nonVinyl }: CatalogSearchQuery,
  { signal }: ReadOptions = {},
): Promise<CatalogAlbum[]> =>
  http.get<CatalogAlbum[]>(
    '/catalog/search',
    {
      q,
      artist,
      supplier,
      availability,
      used: used || undefined,
      nonVinyl: nonVinyl || undefined,
    },
    { signal },
  );
