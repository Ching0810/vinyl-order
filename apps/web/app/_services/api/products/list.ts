import type { Connection, PageArgs, Product } from '@vinyl-order/shared';

import { type ReadOptions, http } from '@/lib/core/http';

/**
 * GET /products — cursor-paginated catalog (Relay connection).
 * Forward paging: `{ first, after }`; backward: `{ last, before }`.
 * Cursors are opaque — echo a previous `endCursor`/`startCursor` back.
 *
 * @param args - page window
 */
export const getProducts = (
  args: PageArgs = {},
  { signal }: ReadOptions = {},
): Promise<Connection<Product>> => http.get<Connection<Product>>('/products', args, { signal });
