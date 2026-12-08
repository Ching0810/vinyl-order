import type { SupplierOrder } from '@vinyl-order/shared';

import { type ReadOptions, http } from '@/lib/core/http';

/**
 * GET /supplier-orders/:id — one of the signed-in user's orders with its
 * lines, as the edit form loads it. 404 for one that's gone or isn't theirs.
 */
export const getSupplierOrder = (
  id: string,
  { signal }: ReadOptions = {},
): Promise<SupplierOrder> => http.get<SupplierOrder>(`/supplier-orders/${id}`, {}, { signal });
