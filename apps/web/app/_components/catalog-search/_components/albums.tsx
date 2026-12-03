'use client';

import { Alert, Stack } from '@chakra-ui/react';
import type { CatalogAlbum, CatalogAlbumListing, TrackListingInput } from '@vinyl-order/shared';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

import ConfirmDialog from '@/components/ui/confirm-dialog';
import Paginator from '@/components/ui/paginator';
import type { PageTarget } from '@/hooks/useCursorPages';
import { SUPPLIER_LABEL } from '@/lib/utils/supplier-order';
import { ambiguousArtistsOf, offerErrorCode } from '@/services/api/catalog/errors';
import { useMe } from '@/services/queries/auth/useMe';
import { useToggleAlbumSplit } from '@/services/queries/catalog/useToggleAlbumSplit';
import { useTrackListing } from '@/services/queries/watches/useTrackListing';

import AlbumCard, { type AlbumCorrections } from './album-card';
import ArtistDialog, { type ArtistQuestion } from './artist-dialog';

/**
 * Why some listings have no "Track": their shop refuses this site's server,
 * so their pages can't be read to track them (tracker.md §15, Q7). Said once
 * under the results, not on every card; nothing when the page has none.
 *
 * @param albums - the albums on this page
 */
const UntrackableNote = ({ albums }: { albums: CatalogAlbum[] }) => {
  // `=== false`: an API a release behind sends no `trackable` (album-card.tsx).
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
          The shop doesn’t let this site’s server read its pages, so its listings have no Track.
          They can still be found and added to the cart.
        </Alert.Description>
      </Alert.Content>
    </Alert.Root>
  );
};

/** Albums a page: the search answers up to 150, best first, so fifteen pages at most. */
const ALBUMS_PER_PAGE = 10;

/**
 * The albums on the page the URL names, and the move to another: the list's
 * top back in view if it was scrolled past. A page past the last, from an
 * old link, shows the last.
 */
const useAlbumPage = (
  albums: CatalogAlbum[],
  page: number,
  onPageChange: (page: number) => void,
) => {
  const listRef = useRef<HTMLDivElement>(null);
  const totalPages = Math.max(1, Math.ceil(albums.length / ALBUMS_PER_PAGE));
  const current = Math.min(page, totalPages);

  const turn = (target: PageTarget) => {
    const reached: Record<PageTarget, number> = {
      first: 1,
      previous: current - 1,
      next: current + 1,
      last: totalPages,
    };
    onPageChange(reached[target]);
    const list = listRef.current;
    if (list && list.getBoundingClientRect().top < 0) {
      list.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return {
    listRef,
    shown: albums.slice((current - 1) * ALBUMS_PER_PAGE, current * ALBUMS_PER_PAGE),
    current,
    totalPages,
    turn,
  };
};

/** The page numbers under the list; none when one page holds every album. */
const AlbumPager = ({
  page,
  totalPages,
  onChange,
}: {
  page: number;
  totalPages: number;
  onChange: (target: PageTarget) => void;
}) =>
  totalPages > 1 ? (
    <Paginator
      page={page}
      totalPages={totalPages}
      hasPrevious={page > 1}
      hasNext={page < totalPages}
      onChange={onChange}
    />
  ) : null;

/** A track the API asked a question about, to send again with the answer. */
interface Pending extends ArtistQuestion {
  input: TrackListingInput;
}

/**
 * The albums found, each listing of each with a "Track" that puts that one
 * version on the user's list and opens the album's comparison (tracker.md
 * §5.8, §7.3). The album's other listings go with it, so its record holds
 * them all and the comparison is whole — only the one picked is tracked.
 * One track at a time: each reads shops' pages live.
 *
 * When the API can't tell the artist — two own the names, or the title
 * names none — a dialog asks, and the track is sent again with the answer.
 *
 * The admin also corrects albums here, for everyone (§7.3): "Not this
 * album", once confirmed, takes a listing out of its album; "Put back"
 * undoes it.
 *
 * Ten albums a page, from the answer already here: turning a page asks
 * nothing of the API.
 *
 * @param albums - the search's albums, best first
 * @param page - the page the URL names, 1-based
 * @param onPageChange - called with the page to show
 * @param stale - a newer search is loading; the list dims
 */
export default function Albums({
  albums,
  page,
  onPageChange,
  stale,
}: {
  albums: CatalogAlbum[];
  page: number;
  onPageChange: (page: number) => void;
  stale: boolean;
}) {
  const router = useRouter();
  const { data: user } = useMe();
  const track = useTrackListing();
  const correction = useToggleAlbumSplit();
  const [asking, setAsking] = useState<Pending | null>(null);
  const [splitting, setSplitting] = useState<CatalogAlbumListing | null>(null);
  const { listRef, shown, current, totalPages, turn } = useAlbumPage(albums, page, onPageChange);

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
  const trackFailure = (() => {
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

  /** The listing whose last correction failed. */
  const correctionFailure = correction.isError
    ? {
        listingId: correction.variables.catalogEntryId,
        message: 'The album couldn’t be corrected. Try again.',
      }
    : null;

  /** The admin's corrections, or none for anyone else. */
  const corrections: AlbumCorrections | null =
    user?.role === 'admin'
      ? {
          pendingId: correction.isPending ? correction.variables.catalogEntryId : null,
          onSplit: setSplitting,
          onPutBack: (listing) => correction.mutate({ catalogEntryId: listing.id, split: false }),
        }
      : null;

  const confirmSplit = () => {
    if (!splitting) return;
    correction.mutate(
      { catalogEntryId: splitting.id, split: true },
      { onSettled: () => setSplitting(null) },
    );
  };

  return (
    <>
      <Stack
        ref={listRef}
        as="ul"
        gap="0"
        opacity={stale ? 0.6 : 1}
        transition="opacity 0.15s"
        // Clears the sticky header when a page turn scrolls back to the top.
        scrollMarginTop="20"
      >
        {shown.map((album) => (
          <AlbumCard
            key={album.key}
            album={album}
            trackingId={track.isPending ? track.variables.catalogEntryId : null}
            disabled={track.isPending}
            failure={trackFailure ?? correctionFailure}
            onTrack={(listing) =>
              send(
                {
                  catalogEntryId: listing.id,
                  catalogEntryIds: album.listings.map((each) => each.id),
                },
                album.title,
              )
            }
            corrections={corrections}
          />
        ))}
      </Stack>
      <AlbumPager page={current} totalPages={totalPages} onChange={turn} />
      <UntrackableNote albums={shown} />
      <ArtistDialog
        question={asking}
        onClose={() => setAsking(null)}
        onAnswer={(answer) => {
          if (!asking) return;
          setAsking(null);
          send({ ...asking.input, ...answer }, asking.title);
        }}
      />
      <ConfirmDialog
        open={!!splitting}
        onOpenChange={(open) => {
          if (!open) setSplitting(null);
        }}
        title="Take this listing out of its album?"
        body="For everyone: search lists it as an album of its own from now on. A record holding it with others gives it up to a record of its own, with its price history and whoever tracks it. Put back undoes it."
        confirmLabel="Take it out"
        pending={correction.isPending}
        onConfirm={confirmSplit}
      />
    </>
  );
}
