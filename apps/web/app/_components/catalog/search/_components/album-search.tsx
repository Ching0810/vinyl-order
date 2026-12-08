'use client';

import { Button, Spinner, Text } from '@chakra-ui/react';
import NextLink from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import EmptyState from '@/components/ui/empty-state';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import {
  type CatalogSearchState,
  catalogSearchHref,
  toCatalogQuery,
} from '@/lib/utils/catalog-search';
import { useMe } from '@/services/queries/auth/useMe';
import { useCatalogSearch } from '@/services/queries/catalog/useCatalogSearch';

import Albums from './albums';
import SearchControls from './controls';
import Popular from './popular';

/**
 * The search box, its filters, and under them what's popular at the shops —
 * or, once something is searched, the albums found. The URL holds the
 * search, so going back from a record keeps it: the words reach it 400ms
 * after the last keystroke, a filter at once.
 *
 * Anyone sees what's popular; searching is for members, so someone not
 * signed in who searches is asked to sign in.
 *
 * The albums found come ten a page, the page in the URL too, so going back
 * from a record lands on the page it was opened from. A new search or filter
 * starts at the first page.
 *
 * @param search - the search the URL describes
 * @param page - the page of results the URL names
 */
export default function AlbumSearch({
  search,
  page,
}: {
  search: CatalogSearchState;
  page: number;
}) {
  const router = useRouter();
  const { data: user, isPending: userPending } = useMe();
  const [words, setWords] = useState(search.q);
  const [urlWords, setUrlWords] = useState(search.q);
  // The URL's words changed from outside — the logo's link home, the back
  // button — and the box follows them. A change the box made itself already
  // matches, and leaves what's typed alone.
  if (search.q !== urlWords) {
    setUrlWords(search.q);
    if (search.q !== words.trim()) setWords(search.q);
  }
  const settled = useDebouncedValue(words.trim(), 400);
  const lastSettled = useRef(settled);

  const go = (next: CatalogSearchState) =>
    router.replace(catalogSearchHref(next), { scroll: false });

  // Typing moves the URL once the words settle — only then: comparing the
  // box with the URL whenever either changed would put back the words a
  // link home had just cleared. A filter moves the URL itself.
  useEffect(() => {
    if (settled === lastSettled.current) return;
    lastSettled.current = settled;
    if (settled !== search.q) {
      router.replace(catalogSearchHref({ ...search, q: settled }), { scroll: false });
    }
  }, [settled, search, router]);

  // Words long enough, or an artist: their albums with no words at all.
  const query = toCatalogQuery(search);
  const searchable = query !== null;
  const {
    data: albums,
    isPending,
    isError,
    isFetching,
  } = useCatalogSearch(query, {
    enabled: !!user,
  });

  /** A popular listing picked: its words in the box, the box in view. */
  const pick = (picked: string) => {
    setWords(picked);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const renderBody = () => {
    if (!searchable) return <Popular onPick={pick} />;
    if (userPending) return <Spinner color="fg.muted" />;
    if (!user) {
      return (
        <EmptyState
          title="Sign in to search the shops"
          body="Search every shop by album, and track the versions you want to compare. No account? The sign-in page has a demo account to try it with."
          cta={
            <Button asChild colorPalette="brand" borderRadius="full">
              <NextLink href="/login">Sign in</NextLink>
            </Button>
          }
        />
      );
    }
    if (isPending) return <Spinner color="fg.muted" />;
    if (isError) return <Text color="fg.error">The search failed. Try again.</Text>;
    if (albums.length === 0) {
      return <Text color="fg.muted">Nothing at the shops matches that.</Text>;
    }
    return (
      <Albums
        albums={albums}
        page={page}
        onPageChange={(next) => router.replace(catalogSearchHref(search, next), { scroll: false })}
        stale={isFetching}
      />
    );
  };

  return (
    <>
      <SearchControls words={words} onWordsChange={setWords} search={search} onChange={go} />
      {renderBody()}
    </>
  );
}
