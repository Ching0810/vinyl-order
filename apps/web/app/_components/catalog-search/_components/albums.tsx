'use client';

import { Stack } from '@chakra-ui/react';
import type { CatalogAlbum, CatalogAlbumListing } from '@vinyl-order/shared';
import { useRef, useState } from 'react';

import ArtistDialog from '@/components/catalog-album/artist-dialog';
import UntrackableNote from '@/components/catalog-album/untrackable-note';
import ConfirmDialog from '@/components/ui/confirm-dialog';
import Paginator from '@/components/ui/paginator';
import { useAlbumTrack } from '@/hooks/useAlbumTrack';
import type { PageTarget } from '@/hooks/useCursorPages';
import { useMe } from '@/services/queries/auth/useMe';
import { useToggleAlbumSplit } from '@/services/queries/catalog/useToggleAlbumSplit';

import AlbumCard, { type AlbumCorrections } from './album-card';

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
  const { data: user } = useMe();
  const track = useAlbumTrack();
  const correction = useToggleAlbumSplit();
  const [splitting, setSplitting] = useState<CatalogAlbumListing | null>(null);
  const { listRef, shown, current, totalPages, turn } = useAlbumPage(albums, page, onPageChange);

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
            trackingId={track.trackingId}
            disabled={track.pending}
            failure={track.failure ?? correctionFailure}
            onTrack={(listing) => track.trackListing(listing, album)}
            corrections={corrections}
          />
        ))}
      </Stack>
      <AlbumPager page={current} totalPages={totalPages} onChange={turn} />
      <UntrackableNote albums={shown} />
      <ArtistDialog {...track.dialog} />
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
