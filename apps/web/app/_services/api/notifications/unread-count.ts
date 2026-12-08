import type { UnreadCount } from '@vinyl-order/shared';

import { type ReadOptions, http } from '@/lib/core/http';

/** GET /notifications/unread-count — how many the user hasn't read. */
export const getUnreadCount = ({ signal }: ReadOptions = {}): Promise<UnreadCount> =>
  http.get<UnreadCount>('/notifications/unread-count', {}, { signal });
