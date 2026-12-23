import { HttpError } from '@/lib/core/http';

/**
 * Waits before each retry while the API wakes, in ms: 65 seconds in all, past
 * a cold start of up to a minute (docs/design/deploy.md §6.3). Spread out,
 * because the host also limits how often a sleeping service may be called.
 */
const WAKING_DELAYS_MS = [5_000, 10_000, 20_000, 30_000];

const WAKING_STATUSES = [429, 502, 503, 504];

/**
 * Whether the hosting in front of the API answered instead of the API, as it
 * does while the API sleeps. The API's own errors are JSON, its rate limit's
 * 429 included; the host's are HTML or plain text, which http.ts reads as a
 * null body.
 */
const isApiWaking = (error: unknown): boolean =>
  error instanceof HttpError && error.body === null && WAKING_STATUSES.includes(error.status);

/** React Query `retry`: only while the API wakes; any other error is final. */
export const retryWhileWaking = (failures: number, error: unknown): boolean =>
  isApiWaking(error) && failures < WAKING_DELAYS_MS.length;

/** React Query `retry` for reads: as above, and one retry of any other error. */
export const retryRead = (failures: number, error: unknown): boolean =>
  isApiWaking(error) ? retryWhileWaking(failures, error) : failures < 1;

/** React Query `retryDelay`: the waking waits, else React Query's own default. */
export const retryReadDelay = (failures: number, error: unknown): number =>
  (isApiWaking(error) ? WAKING_DELAYS_MS[failures] : undefined) ??
  Math.min(1_000 * 2 ** failures, 30_000);
