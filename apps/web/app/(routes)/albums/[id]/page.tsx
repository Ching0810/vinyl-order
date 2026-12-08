'use client';

import { Container } from '@chakra-ui/react';
import { useParams } from 'next/navigation';

import CatalogAlbumPage from '@/components/catalog/album';
import PageShell from '@/components/layout/page-shell';

/** `/albums/[id]` — an album nobody tracks yet, opened from one of its listings. */
export default function AlbumPage() {
  const { id } = useParams<{ id: string }>();

  return (
    <PageShell>
      <Container maxW="7xl" px={{ base: '4', md: '8' }} py={{ base: '8', md: '14' }}>
        <CatalogAlbumPage id={id} />
      </Container>
    </PageShell>
  );
}
