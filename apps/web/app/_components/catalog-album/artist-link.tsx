import { Link } from '@chakra-ui/react';
import NextLink from 'next/link';

import { NEW_CATALOG_SEARCH, catalogSearchHref } from '@/lib/utils/catalog-search';

/**
 * An album's artist above its title, opening their albums at every shop:
 * search filtered by the artist, by any of their names, with no words and
 * search's own defaults (tracker.md §7.3, §12.3).
 *
 * @param name - the artist as the page names them; on the album page, the
 *   title's whole artist part, which the API splits into names
 */
export default function ArtistLink({ name }: { name: string }) {
  return (
    <Link
      asChild
      alignSelf="start"
      fontSize={{ base: 'lg', md: 'xl' }}
      color="fg.muted"
      _hover={{ color: 'fg' }}
    >
      <NextLink href={catalogSearchHref({ ...NEW_CATALOG_SEARCH, artist: name })}>{name}</NextLink>
    </Link>
  );
}
