import { Logger } from '@nestjs/common';
import type { ThrottlerModuleOptions } from '@nestjs/throttler';

/** Requests a minute per client when RATE_LIMIT_PER_MINUTE is unset. */
export const DEFAULT_RATE_LIMIT_PER_MINUTE = 100;

/**
 * The global rate limit: `perMinute` requests a minute per client address.
 * Routes with a tighter limit of their own — login, register, the email
 * import — keep it whatever this is.
 *
 * In memory, per instance: a second instance needs a shared store
 * (@nest-lab/throttler-storage-redis), or each would allow the full limit.
 *
 * Off under test: every e2e request comes from the same address, so the limit
 * would refuse requests for reasons unrelated to what a test asserts — the
 * concurrent-checkout spec alone fires dozens at once.
 *
 * @param perMinute - RATE_LIMIT_PER_MINUTE, validated (config/env.validation):
 *   raised for a load test (docs/design/load-testing.md §6.2), never zero
 * @param nodeEnv - NODE_ENV
 */
export const rateLimitOptions = (perMinute: number, nodeEnv: string): ThrottlerModuleOptions => {
  if (perMinute !== DEFAULT_RATE_LIMIT_PER_MINUTE) {
    // Allowed on purpose, but anyone reading the logs should see it.
    new Logger('RateLimit').warn(
      `The rate limit is ${perMinute} requests a minute per client, not ${DEFAULT_RATE_LIMIT_PER_MINUTE} (RATE_LIMIT_PER_MINUTE)`,
    );
  }
  return {
    throttlers: [{ ttl: 60_000, limit: perMinute }],
    skipIf: () => nodeEnv === 'test',
  };
};
