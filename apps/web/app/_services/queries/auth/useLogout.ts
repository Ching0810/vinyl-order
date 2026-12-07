'use client';

import { hashKey, useMutation, useQueryClient } from '@tanstack/react-query';

import { logout } from '@/services/api/auth/logout';
import { meQueryKey } from '@/services/queries/auth/useMe';

/**
 * Logout mutation. On success it clears the cached user (so the header flips to
 * logged-out immediately) and drops any other cached queries — admin data, etc.
 * shouldn't linger for the next visitor on a shared machine.
 */
export const useLogout = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: logout,
    onSuccess: () => {
      // `me` is set, never removed: removing a query detaches the header's
      // observer from it, so a later setQueryData would land in a fresh query
      // nobody watches and the header would stay logged in. Seeding it as null
      // notifies the header (no refetch); everything else is dropped.
      queryClient.setQueryData(meQueryKey, null);
      queryClient.removeQueries({ predicate: (query) => query.queryHash !== hashKey(meQueryKey) });
    },
  });
};
