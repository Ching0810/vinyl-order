import { supplierSchema } from '@vinyl-order/shared';
import { z } from 'zod';

import { DEFAULT_RATE_LIMIT_PER_MINUTE } from '../common/rate-limit';

/**
 * Every environment variable the API depends on, in one place. Validated once
 * at boot (see ConfigModule.forRoot in AppModule) so a missing/invalid var
 * fails fast and loudly at startup instead of surfacing as a vague runtime
 * error deep in a request later.
 *
 * This is also the contract across environments: local dev reads .env files,
 * production (e.g. Cloud Run) injects the same vars via the platform — both go
 * through this schema.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),

  // Postgres connection string (consumed by Prisma).
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  // Auth
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  JWT_EXPIRES_IN: z.string().min(1, 'JWT_EXPIRES_IN is required'),

  // CORS browser allowlist (comma-separated origins). Optional: unset -> no
  // cross-origin browser access allowed.
  WEB_ORIGIN: z.string().optional(),

  // How many proxies in front of the API to trust for the client's address
  // (X-Forwarded-For), which the rate limit counts by. A count, never "true":
  // trusting every hop would read the leftmost entry, which the client writes
  // itself. 0 (the default) trusts none — right when nothing is in front.
  // Measured on the deployed API, not guessed (docs/design/deploy.md §6.2).
  TRUST_PROXY: z.coerce
    .number({ error: 'TRUST_PROXY must be a number of proxies, never true/false' })
    .int()
    .min(0)
    .default(0),

  // Requests a minute each client may make: the global rate limit. Raised
  // for a load test (docs/design/load-testing.md §6.2), never switched off —
  // a positive whole number, so 0, "false" or an empty value stops the boot
  // instead of quietly removing the limit.
  RATE_LIMIT_PER_MINUTE: z.coerce
    .number({ error: 'RATE_LIMIT_PER_MINUTE must be a number of requests' })
    .int()
    .positive()
    .default(DEFAULT_RATE_LIMIT_PER_MINUTE),

  // Image storage. Dev writes to a local folder served at /uploads; prod will
  // use 'gcs'. PUBLIC_API_URL builds the absolute URL stored on Product.imageUrl.
  STORAGE_DRIVER: z.enum(['local', 'gcs']).default('local'),
  UPLOAD_DIR: z.string().min(1).default('./uploads'),
  PUBLIC_API_URL: z.string().min(1).default('http://localhost:3001'),

  // The web app's public address — one URL, unlike the WEB_ORIGIN list. Builds
  // the page a payment provider sends the customer's browser back to.
  PUBLIC_WEB_URL: z.url().default('http://localhost:3000'),

  // Which payment provider collects money. Only MockPay so far, which is
  // refused in production (PaymentsModule): it takes no real money.
  PAYMENT_PROVIDER: z.enum(['mockpay']).default('mockpay'),
  // Allows MockPay in production anyway, for a public demo where nobody pays
  // for real. Exactly "true" or "false": z.coerce.boolean() would read the
  // string "false" as true, and a typo here should stop the boot, not quietly
  // pick a side.
  PAYMENT_DEMO: z
    .stringbool({ truthy: ['true'], falsy: ['false'], case: 'sensitive' })
    .default(false),
  // MockPay's address for server-to-server calls. Unset: this API itself,
  // since MockPay is mounted inside it — read per call, as tests listen on a
  // random port. Set it once MockPay runs anywhere else.
  MOCKPAY_URL: z.url().optional(),
  // Shared with MockPay; signs every webhook, so only MockPay can tell us a
  // payment succeeded. No default: a secret with a default is public.
  MOCKPAY_WEBHOOK_SECRET: z
    .string()
    .min(32, 'MOCKPAY_WEBHOOK_SECRET must be at least 32 characters (openssl rand -hex 32)'),
  // Where MockPay sends webhooks — what a merchant would enter in a real
  // provider's dashboard. Unset: this API's own /payments/webhook, at the port
  // it is listening on, read per delivery.
  MOCKPAY_WEBHOOK_URL: z.url().optional(),
  // MockPay's own database, never ours (docs/design/deploy.md §6.5). Optional
  // here because only a mounted MockPay needs it — MockPay itself refuses to
  // start without it.
  MOCKPAY_DATABASE_URL: z.url().optional(),

  // Shops whose pages this host can't read (comma-separated suppliers):
  // their listings can't be tracked here, and no page of theirs is asked
  // for. Candlelight's CDN answers a cloud host abroad with a challenge, not
  // its page (tracker.md §4), so Render sets `candlelight`; a laptop, which
  // it answers, sets nothing. A name that isn't a shop stops the boot.
  UNREADABLE_SHOPS: z
    .string()
    .default('')
    .transform((list) =>
      list
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean),
    )
    .pipe(z.array(supplierSchema)),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Passed to ConfigModule.forRoot({ validate }). Receives the merged env
 * (process.env + loaded .env files); throws with a readable list on any
 * invalid/missing var, otherwise returns the parsed (and coerced) values.
 */
export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment variables:\n${issues}`);
  }
  return result.data;
}
