import type { CatalogAlbum } from '@vinyl-order/shared';

import { http } from '@/lib/core/http';

/**
 * GET /catalog/albums/:catalogEntryId — the album a listing is in, as search
 * groups it, for the album's page. Signed in only; 404 for a listing the
 * shop has delisted.
 */
export const getCatalogAlbum = (catalogEntryId: string): Promise<CatalogAlbum> =>
  http.get<CatalogAlbum>(`/catalog/albums/${catalogEntryId}`);
