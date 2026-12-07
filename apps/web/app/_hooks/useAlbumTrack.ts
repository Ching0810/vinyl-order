'use client';

import type { CatalogAlbum, CatalogAlbumListing, TrackListingInput } from '@vinyl-order/shared';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { ambiguousArtistsOf, offerErrorCode } from '@/services/api/catalog/errors';
import { useTrackListing } from '@/services/queries/watches/useTrackListing';

/**
 * A track the API asked a question about, to send again with the answer:
 * what ArtistDialog asks — the album, and the artists owning its names.
 */
interface Pending {
  input: TrackListingInput;
  title: string;
  artists: { id: string; name: string }[];
}

/**
 * Tracking a listing of an album, wherever albums are listed (search, an
 * album's page): the whole album sent with it, so its record is whole
 * (tracker.md §7.3), the record's page opened once it's tracked, and the
 * artist asked when the API can't tell (§5.7), then sent again with the
 * answer.
 *
 * @returns the track's state for the listing rows, `trackListing` for their
 *   "Track", and `dialog` to spread on ArtistDialog
 */
export const useAlbumTrack = () => {
  const router = useRouter();
  const track = useTrackListing();
  const [asking, setAsking] = useState<Pending | null>(null);

  const send = (input: TrackListingInput, albumTitle: string) =>
    track.mutate(input, {
      onSuccess: (result) => router.push(`/products/${result.product.id}`),
      onError: (error) => {
        const code = offerErrorCode(error);
        if (code === 'ARTIST_AMBIGUOUS' || code === 'ARTIST_UNREAD') {
          setAsking({ input, title: albumTitle, artists: ambiguousArtistsOf(error) });
        }
      },
    });

  /** The listing whose last track failed, and why, if no dialog took it on. */
  const failure = (() => {
    if (!track.isError || asking) return null;
    const code = offerErrorCode(track.error);
    if (code === 'ARTIST_AMBIGUOUS' || code === 'ARTIST_UNREAD') return null;
    return {
      listingId: track.variables.catalogEntryId,
      message:
        code === 'SHOP_PAGE_UNREADABLE'
          ? 'The shop’s page couldn’t be read. Try again in a moment.'
          : 'It couldn’t be tracked. Try again.',
    };
  })();

  return {
    /** The listing whose track is running, if any. */
    trackingId: track.isPending ? track.variables.catalogEntryId : null,
    pending: track.isPending,
    failure,
    trackListing: (listing: CatalogAlbumListing, album: CatalogAlbum) =>
      send(
        { catalogEntryId: listing.id, catalogEntryIds: album.listings.map((each) => each.id) },
        album.title,
      ),
    dialog: {
      question: asking,
      onClose: () => setAsking(null),
      onAnswer: (answer: { artistId: string } | { artistName: string }) => {
        if (!asking) return;
        setAsking(null);
        send({ ...asking.input, ...answer }, asking.title);
      },
    },
  };
};
