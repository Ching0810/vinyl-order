'use client';

import { useQuery } from '@tanstack/react-query';

import { getCatalogAlbum } from '@/services/api/catalog/album';
import { useMe } from '@/services/queries/auth/useMe';
import { catalogSearchRootKey } from '@/services/queries/catalog/useCatalogSearch';

/**
 * Key for one album's page — under search's, as it's search's answer for one
 * album: whatever refreshes searches (a track, a split) refreshes it too.
 */
export const catalogAlbumQueryKey = (catalogEntryId: string) =>
  [...catalogSearchRootKey, 'album', catalogEntryId] as const;

/**
 * The album a listing is in, for its page. Held until signed in, as the API
 * answers members only; a 404 is final (delisted), so it isn't retried.
 *
 * @param catalogEntryId - the listing, from the URL
 */
export const useCatalogAlbum = (catalogEntryId: string) => {
  const { data: user } = useMe();

  return useQuery({
    queryKey: catalogAlbumQueryKey(catalogEntryId),
    queryFn: ({ signal }) => getCatalogAlbum(catalogEntryId, { signal }),
    enabled: Boolean(user),
    retry: false,
  });
};
