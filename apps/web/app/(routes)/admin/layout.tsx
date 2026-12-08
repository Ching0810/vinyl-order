import type { ReactNode } from 'react';

import Guard from '@/components/admin/guard';
import AdminNav from '@/components/admin/nav';
import PageShell from '@/components/layout/page-shell';

// server component — composes the shell; the guard and nav are client islands.
/**
 * Shell shared by every admin screen: the storefront's own header and footer,
 * with an admin sub-nav below the header, so moving between the shop and the
 * tools never feels like leaving the site.
 *
 * Guard lives here rather than on each page: one gate covering the whole
 * segment can't be forgotten when a route is added. It remains a UX gate only —
 * RolesGuard on the API is the real boundary.
 */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <PageShell nav={<AdminNav />}>
      <Guard>{children}</Guard>
    </PageShell>
  );
}
