import { Alert } from '@chakra-ui/react';
import type { CatalogAlbum } from '@vinyl-order/shared';

import { SUPPLIER_LABEL } from '@/lib/utils/supplier-order';

/**
 * Why some listings' "Track" is greyed out: their shop refuses this site's server,
 * so their pages can't be read to track them (tracker.md §15, Q7). Said once
 * under the albums, not on every listing; nothing when none has.
 *
 * @param albums - the albums shown
 */
export default function UntrackableNote({ albums }: { albums: CatalogAlbum[] }) {
  // `=== false`: an API a release behind sends no `trackable` (listing-row.tsx).
  const suppliers = [
    ...new Set(
      albums
        .flatMap((album) => album.listings)
        .filter((listing) => listing.trackable === false)
        .map((listing) => listing.supplier),
    ),
  ];
  if (suppliers.length === 0) return null;
  return (
    <Alert.Root status="info" borderRadius="card" mt="6">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Title>
          {suppliers.map((supplier) => SUPPLIER_LABEL[supplier]).join('、')} can’t be tracked here
        </Alert.Title>
        <Alert.Description>
          The shop doesn’t let this site’s server read its pages, so its listings can’t be tracked.
          They can still be found and added to the cart.
        </Alert.Description>
      </Alert.Content>
    </Alert.Root>
  );
}
