'use client';

import { Button, Flex, Heading, Skeleton, Stack, Text } from '@chakra-ui/react';
import type { CatalogAlbum } from '@vinyl-order/shared';
import NextLink from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import ArtistDialog from '@/components/catalog/artist-dialog';
import ListingRow from '@/components/catalog/listing-row';
import UntrackableNote from '@/components/catalog/untrackable-note';
import ArtistLink from '@/components/ui/artist-link';
import Cover from '@/components/ui/cover';
import EmptyState from '@/components/ui/empty-state';
import { useAlbumTrack } from '@/hooks/useAlbumTrack';
import { HttpError } from '@/lib/core/http';
import { useMe } from '@/services/queries/auth/useMe';
import { useCatalogAlbum } from '@/services/queries/catalog/useCatalogAlbum';

const BackToSearch = () => (
  <Button asChild colorPalette="brand" borderRadius="full">
    <NextLink href="/">Search the shops</NextLink>
  </Button>
);

/** Placeholder in the album's layout, so nothing shifts when it lands. */
const AlbumSkeleton = () => (
  <Stack gap={{ base: '8', md: '10' }}>
    <Flex direction={{ base: 'column', sm: 'row' }} gap={{ base: '5', md: '8' }} align="start">
      <Skeleton boxSize={{ base: '40', md: '56' }} borderRadius="card" />
      <Stack gap="3" flex="1">
        <Skeleton h="5" w="32" />
        <Skeleton h="12" w="70%" />
        <Skeleton h="4" w="40" />
      </Stack>
    </Flex>
    <Stack gap="4">
      <Skeleton h="16" />
      <Skeleton h="16" />
    </Stack>
  </Stack>
);

/**
 * An album nobody tracks yet, on its own page (tracker.md §12.3): the album
 * search groups around a listing, read from the catalog alone. A tracked
 * album has its record's page instead, so this one hands over to it.
 *
 * @param id - the listing the album is opened from, from the URL
 */
export default function CatalogAlbumPage({ id }: { id: string }) {
  const router = useRouter();
  const { data: user, isPending: authPending } = useMe();
  const { data: album, isPending, error } = useCatalogAlbum(id);
  const productId = album?.productId;

  // Replaced, so Back skips the page that only handed over.
  useEffect(() => {
    if (productId) router.replace(`/products/${productId}`);
  }, [productId, router]);

  if (authPending) return <AlbumSkeleton />;
  if (!user) {
    return (
      <EmptyState
        title="Sign in to see this album"
        body="Every version of it at every shop, to compare and track. No account? The sign-in page has a demo account to try it with."
        cta={
          <Button asChild colorPalette="brand" borderRadius="full">
            <NextLink href="/login">Sign in</NextLink>
          </Button>
        }
      />
    );
  }
  if (isPending || productId) return <AlbumSkeleton />;
  if (!album) {
    const gone = error instanceof HttpError && error.status === 404;
    return (
      <EmptyState
        title={gone ? 'This album is no longer listed' : "Couldn't load this album"}
        body={gone ? 'The shop has taken the listing down.' : 'Please try again in a moment.'}
        cta={<BackToSearch />}
      />
    );
  }

  return <Album album={album} />;
}

/**
 * The album, loaded: on top its cover, artist, title and how many versions
 * at how many shops; then every version, unfolded, each with its "Track"
 * and "Add to cart" as search has them.
 */
const Album = ({ album }: { album: CatalogAlbum }) => {
  const track = useAlbumTrack();
  const shops = new Set(album.listings.map((listing) => listing.supplier)).size;

  return (
    <Stack gap={{ base: '8', md: '10' }}>
      <Flex direction={{ base: 'column', sm: 'row' }} gap={{ base: '5', md: '8' }} align="start">
        <Cover src={album.imageUrl} size={{ base: '40', md: '56' }} px={224} radius="card" />
        <Stack gap="2" minW="0">
          {album.artist ? <ArtistLink name={album.artist} /> : null}
          <Heading as="h1" textStyle="display" fontSize={{ base: '3xl', md: '5xl' }}>
            {album.title}
          </Heading>
          <Text color="fg.muted" fontSize="sm">
            {album.listings.length === 1
              ? 'One version, at one shop.'
              : `${album.listings.length} versions at ${shops} ${shops === 1 ? 'shop' : 'shops'}.`}
          </Text>
        </Stack>
      </Flex>

      <Stack as="ul" gap="3" borderTopWidth="1px" borderColor="border.muted" pt="4">
        {album.listings.map((listing) => (
          <ListingRow
            key={listing.id}
            listing={listing}
            productId={album.productId}
            coverHref={null}
            tracking={track.trackingId === listing.id}
            disabled={track.pending}
            failure={track.failure?.listingId === listing.id ? track.failure.message : null}
            onTrack={() => track.trackListing(listing, album)}
            correction={null}
          />
        ))}
      </Stack>
      <UntrackableNote albums={[album]} />
      <ArtistDialog {...track.dialog} />
    </Stack>
  );
};
