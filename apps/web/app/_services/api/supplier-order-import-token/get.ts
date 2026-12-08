import type { SupplierOrderImportTokenStatus } from '@vinyl-order/shared';

import { type ReadOptions, http } from '@/lib/core/http';

/**
 * GET /supplier-orders/import-token — whether the signed-in user has an
 * import token, and when it was made and last used. Never the token itself.
 */
export const getSupplierOrderImportToken = ({
  signal,
}: ReadOptions = {}): Promise<SupplierOrderImportTokenStatus> =>
  http.get<SupplierOrderImportTokenStatus>('/supplier-orders/import-token', {}, { signal });
