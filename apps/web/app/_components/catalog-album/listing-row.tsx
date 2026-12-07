'use client';

import { Badge, Button, HStack, Link, Stack, Text } from '@chakra-ui/react';
import { type CatalogAlbumListing, isBuyable } from '@vinyl-order/shared';
import NextLink from 'next/link';

import AddToCart from '@/components/cart/add-to-cart';
import SupplierBadge from '@/components/supplier-order/supplier-badge';
import Cover from '@/components/ui/cover';
import { AVAILABILITY_BADGE } from '@/lib/utils/catalog-search';
import { formatPrice } from '@/lib/utils/currency';
import { formatTimeAgo } from '@/lib/utils/date';

/** An admin's button on a listing: its label, and what it does. */
export interface Correction {
  label: 'Not this album' | 'Put back';
  pending: boolean;
  onClick: () => void;
}

/**
 * One version at one shop: its cover, shop, whether it can be bought as far
 * as search knows, its own title, "Add to cart" when it's in stock and
 * priced — the demo store sells the shop's listing (tracker.md §8) —
 * "Track" or "Tracking", greyed out for a shop this site can't read, and the
 * admin's correction.
 *
 * @param coverHref - where the cover opens, or null for a plain cover: the
 *   page it's on decides, as an album's own page has nowhere further to go
 */
export default function ListingRow({
  listing,
  productId,
  coverHref,
  tracking,
  disabled,
  failure,
  onTrack,
  correction,
}: {
  listing: CatalogAlbumListing;
  productId: string | null;
  coverHref: string | null;
  tracking: boolean;
  disabled: boolean;
  failure: string | null;
  onTrack: () => void;
  correction: Correction | null;
}) {
  return (
    <Stack as="li" gap="1">
      <HStack gap="3" align="center">
        <ListingCover listing={listing} href={coverHref} />
        <Stack gap="1" flex="1" minW="0" align="start">
          <HStack gap="1.5" wrap="wrap">
            <SupplierBadge supplier={listing.supplier} />
            <Badge
              colorPalette={AVAILABILITY_BADGE[listing.availability].palette}
              variant={listing.availability === 'unknown' ? 'outline' : 'subtle'}
              borderRadius="full"
            >
              {AVAILABILITY_BADGE[listing.availability].label}
            </Badge>
            {/* Found only when the search asks for them (controls.tsx), and
              grouped with the album's new vinyl, so each says what it is. */}
            {listing.isUsed ? (
              <Badge colorPalette="orange" variant="subtle" borderRadius="full">
                Used
              </Badge>
            ) : null}
            {listing.isVinyl ? null : (
              <Badge colorPalette="purple" variant="subtle" borderRadius="full">
                CD / other
              </Badge>
            )}
          </HStack>
          <Link href={listing.url} target="_blank" rel="noreferrer" fontSize="sm" lineClamp={2}>
            {listing.title} ↗
          </Link>
          <StockLine listing={listing} />
        </Stack>
        <Stack gap="2" flexShrink="0" align="end">
          {isBuyable(listing.availability) && listing.priceCents !== null ? (
            <AddToCart catalogEntryId={listing.id} />
          ) : null}
          {listing.watched && productId ? (
            <Button asChild size="xs" variant="subtle" colorPalette="brand" borderRadius="full">
              <NextLink href={`/products/${productId}`}>Tracking</NextLink>
            </Button>
          ) : (
            // A shop this site can't read keeps its Track, greyed out, so the
            // row looks like the others; the note under the results says why
            // (untrackable-note.tsx). `=== false`, not falsy: the web deploys
            // before the API, and an API a release behind sends no
            // `trackable` — every Track would grey out for those minutes.
            <Button
              size="xs"
              colorPalette="brand"
              borderRadius="full"
              loading={tracking}
              loadingText="Tracking…"
              disabled={listing.trackable === false || (!!disabled && !tracking)}
              onClick={onTrack}
            >
              Track
            </Button>
          )}
          {correction ? (
            <Button
              size="xs"
              variant="ghost"
              color="fg.muted"
              borderRadius="full"
              loading={correction.pending}
              onClick={correction.onClick}
            >
              {correction.label}
            </Button>
          ) : null}
        </Stack>
      </HStack>
      {failure ? (
        <Text fontSize="sm" color="fg.error">
          {failure}
        </Text>
      ) : null}
    </Stack>
  );
}

/** The listing's cover, a link when `href` says where to. */
const ListingCover = ({ listing, href }: { listing: CatalogAlbumListing; href: string | null }) => {
  const cover = <Cover src={listing.imageUrl} size={{ base: '14', md: '16' }} px={64} />;
  if (!href) return cover;
  return (
    <NextLink href={href} aria-label={listing.title}>
      {cover}
    </NextLink>
  );
};

/**
 * The listing's price, its count when the shop keeps one, and how old they
 * are — the list pages are walked nightly (tracker.md §7.2). Nothing when
 * nothing has read it.
 */
const StockLine = ({ listing }: { listing: CatalogAlbumListing }) => {
  if (listing.priceCents === null && listing.checkedAt === null) return null;
  return (
    <HStack gap="2" wrap="wrap" align="baseline">
      {listing.priceCents === null ? null : (
        <Text fontWeight="semibold">{formatPrice(listing.priceCents, listing.currency)}</Text>
      )}
      {listing.stockQty !== null && isBuyable(listing.availability) ? (
        <Text fontSize="sm" color="fg.muted">
          {listing.stockQty} left
        </Text>
      ) : null}
      {listing.checkedAt === null ? null : (
        <Text fontSize="xs" color="fg.subtle">
          checked {formatTimeAgo(listing.checkedAt)}
        </Text>
      )}
    </HStack>
  );
};
