import { Link } from '@chakra-ui/react';
import NextLink from 'next/link';

import { catalogSearchHref } from '@/lib/utils/catalog-search';

/**
 * An album's artist above its title, opening their albums at every shop: a
 * search for the name, with search's own defaults (tracker.md §12.3).
 *
 * @param name - the artist as the page names them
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
      <NextLink
        href={catalogSearchHref({ q: name, supplier: undefined, used: false, nonVinyl: false })}
      >
        {name}
      </NextLink>
    </Link>
  );
}
