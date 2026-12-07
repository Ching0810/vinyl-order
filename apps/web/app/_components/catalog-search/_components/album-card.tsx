'use client';

import { Accordion, Stack, Text } from '@chakra-ui/react';
import type { CatalogAlbum, CatalogAlbumListing } from '@vinyl-order/shared';
import { useState } from 'react';

import ListingRow, { type Correction } from '@/components/catalog-album/listing-row';
import { ChevronDownIcon } from '@/components/ui/icons';
import { featuredListingOf } from '@/lib/utils/catalog-search';

/**
 * The admin's corrections to an album, for everyone (tracker.md §7.3): take
 * a listing out of it, or put one split before back.
 */
export interface AlbumCorrections {
  /** The listing whose split or put-back is running, if any. */
  pendingId: string | null;
  onSplit: (listing: CatalogAlbumListing) => void;
  onPutBack: (listing: CatalogAlbumListing) => void;
}

/**
 * One album: artist and title, then one listing of it in view — the
 * cheapest in stock, else the cheapest pre-order, else the best match
 * (featuredListingOf) — and its other listings folded under "Show N more".
 * Each listing is a version at a shop, with its own cover and the shop's own
 * title, a link there, "Add to cart" when it's in stock, and its own
 * "Track". Two pressings at a shop are two rows: different records,
 * different covers and prices, tracked one at a time. For the admin, each
 * listing of an album of two or more also has "Not this album", and a
 * listing split before has "Put back".
 *
 * Each album folds on its own, and starts folded: a new page or search
 * mounts new cards.
 *
 * @param album - the album
 * @param trackingId - the listing whose track is running, if any
 * @param disabled - a track is running
 * @param failure - the listing whose last track or correction failed, and why
 * @param onTrack - track a listing
 * @param corrections - the admin's, or null for anyone else
 */
export default function AlbumCard({
  album,
  trackingId,
  disabled,
  failure,
  onTrack,
  corrections,
}: {
  album: CatalogAlbum;
  trackingId: string | null;
  disabled: boolean;
  failure: { listingId: string; message: string } | null;
  onTrack: (listing: CatalogAlbumListing) => void;
  corrections: AlbumCorrections | null;
}) {
  const [open, setOpen] = useState<string[]>([]);
  const featured = featuredListingOf(album.listings);
  const others = album.listings.filter((listing) => listing.id !== featured.id);

  const rowOf = (listing: CatalogAlbumListing) => (
    <ListingRow
      key={listing.id}
      listing={listing}
      productId={album.productId}
      coverHref={coverHrefOf(listing, album)}
      tracking={trackingId === listing.id}
      disabled={disabled}
      failure={failure?.listingId === listing.id ? failure.message : null}
      onTrack={() => onTrack(listing)}
      correction={correctionOf(listing, album, corrections)}
    />
  );

  return (
    <Stack as="li" gap="3" py="4" borderBottomWidth="1px" borderColor="border.muted">
      <Stack gap="0">
        {album.artist ? (
          <Text fontSize="sm" color="fg.muted" lineClamp={1}>
            {album.artist}
          </Text>
        ) : null}
        <Text fontWeight="semibold" lineClamp={2}>
          {album.title}
        </Text>
      </Stack>
      <Stack as="ul" gap="3">
        {rowOf(featured)}
      </Stack>
      {others.length > 0 ? (
        <Accordion.Root
          collapsible
          lazyMount
          variant="plain"
          value={open}
          onValueChange={(details) => setOpen(details.value)}
        >
          <Accordion.Item value="others">
            <Accordion.ItemContent>
              <Accordion.ItemBody pt="0" pb="3">
                <Stack as="ul" gap="3">
                  {others.map(rowOf)}
                </Stack>
              </Accordion.ItemBody>
            </Accordion.ItemContent>
            <Accordion.ItemTrigger
              w="auto"
              py="1"
              gap="1"
              fontSize="sm"
              color="fg.muted"
              cursor="pointer"
              _hover={{ color: 'fg' }}
            >
              {open.length > 0 ? 'Show fewer' : `Show ${others.length} more`}
              <Accordion.ItemIndicator>
                <ChevronDownIcon />
              </Accordion.ItemIndicator>
            </Accordion.ItemTrigger>
          </Accordion.Item>
        </Accordion.Root>
      ) : null}
    </Stack>
  );
}

/**
 * Where a listing's cover opens (tracker.md §12.3): its album's record when
 * the album is tracked, else the album's page, from the catalog.
 */
const coverHrefOf = (listing: CatalogAlbumListing, album: CatalogAlbum): string =>
  album.productId ? `/products/${album.productId}` : `/albums/${listing.id}`;

/**
 * The admin's button on a listing, if any: "Put back" on one split before;
 * "Not this album" on one in an album with others, as alone it has nothing
 * to be taken out of.
 */
const correctionOf = (
  listing: CatalogAlbumListing,
  album: CatalogAlbum,
  corrections: AlbumCorrections | null,
): Correction | null => {
  if (!corrections) return null;
  const pending = corrections.pendingId === listing.id;
  if (listing.split) {
    return { label: 'Put back', pending, onClick: () => corrections.onPutBack(listing) };
  }
  if (album.listings.length < 2) return null;
  return { label: 'Not this album', pending, onClick: () => corrections.onSplit(listing) };
};
