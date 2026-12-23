'use client';

import { useQuery } from '@tanstack/react-query';

import { retryWhileWaking } from '@/lib/core/retry';
import { getMe } from '@/services/api/auth/me';

/** Cache key for the current-user query — shared so mutations can prime/invalidate it. */
export const meQueryKey = ['auth', 'me'] as const;

/**
 * Root for every query that holds the signed-in user's own data (cart, and
 * later orders, wishlist…). Build those keys from it, and a change of user
 * clears them all by this one prefix — without auth having to know which
 * features exist.
 *
 * `me` deliberately sits outside it: login replaces `me` rather than clearing it.
 */
export const sessionQueryKey = ['session'] as const;

/**
 * Current auth state: `data` is the user when signed in, and null when not —
 * not an error, so every page can ask. `error` is left for real failures (the
 * API being unreachable), which aren't retried, so a failing call isn't
 * repeated on every page — except while the API wakes, when giving up would
 * show a signed-in user as signed out.
 */
export const useMe = () =>
  useQuery({
    queryKey: meQueryKey,
    queryFn: ({ signal }) => getMe({ signal }),
    retry: retryWhileWaking,
  });
