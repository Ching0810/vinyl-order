import type { Cart } from '@vinyl-order/shared';

import { type ReadOptions, http } from '@/lib/core/http';

/** GET /cart — the signed-in user's cart. Requires a session. */
export const getCart = ({ signal }: ReadOptions = {}): Promise<Cart> =>
  http.get<Cart>('/cart', {}, { signal });
