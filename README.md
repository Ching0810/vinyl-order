# Vinyl Order

Compare one record's price, stock and pre-order date across four Taiwanese
record shops, track the versions you want, and keep every order you placed
at those shops on one page.

**Live:** https://vinyl-order.vercel.app

**Try it without signing up:** press **Use demo account** on the sign-in
page. The account is shared with other visitors, so you may see their
changes. Payments are simulated, so no real money is
taken.

<!--
Screenshots: put them in docs/images/ and uncomment.

| Search the shops | Compare a record | Supplier orders |
| --- | --- | --- |
| ![Search](docs/images/search.png) | ![Comparison](docs/images/comparison.png) | ![Supplier orders](docs/images/supplier-orders.png) |
-->

## What it does

- **Search every shop at once.** Each night the four shops' catalogs are
  copied into Postgres. Search runs there, never against the shops. Listings are grouped into albums, so the same record
  at four shops reads as one result.
- **Track and compare.** Tracking a version reads its shop's page live and
  adds it to a record compared across shops. Price changes are kept as
  history, and a price drop notifies everyone tracking it.
- **Supplier orders.** A personal log of orders placed at the shops: typed
  in, or imported from the shops' confirmation emails by a Gmail Apps
  Script. Shipping emails move an order along.
- **A demo store.** A cart and checkout that sell the shops' real listings
  at their real prices, paid through a mock payment provider.

## Architecture

```mermaid
flowchart LR
  Browser --> Vercel["Vercel<br/>Next.js web"]
  Vercel -- "/api/* rewrite" --> Render["Render<br/>NestJS API + MockPay"]
  Render --> Neon[("Neon<br/>Postgres")]
  Actions["GitHub Actions<br/>nightly sync"] --> Neon
  Actions -. "reads catalogs" .-> Shops["4 record shops<br/>EasyStore · Shopify · WACA"]
  Gmail["Gmail Apps Script"] -- "order emails" --> Render
```

A pnpm monorepo:

| Path              | What                                                              |
| ----------------- | ----------------------------------------------------------------- |
| `apps/web`        | Next.js 16 (App Router), Chakra UI v3, TanStack Query             |
| `apps/api`        | NestJS 11, Prisma 7, Postgres                                     |
| `apps/mockpay`    | A fake payment provider with its own database, mounted in the API |
| `packages/shared` | zod schemas and types, the contract between web and API           |
| `tools/`          | The Gmail Apps Script that forwards the shops' order emails       |

Everything runs on free plans. CI runs lint, typecheck and the e2e suite
against a real Postgres. It migrates the production database before
deploying the API.

## Design decisions worth a look

Each feature started as a design doc in [`docs/design/`](docs/design/),
with the decisions, the alternatives not chosen, and why.

- **A local search index instead of the shops' search.** It respects
  robots.txt, needs no live requests, and makes matching a query. pg_trgm
  word similarity, plus a substring fallback for Chinese and Japanese titles
  written without spaces
  ([tracker §7](docs/design/tracker.md)).
- **One adapter interface, three platforms, four shops.** Parsers are
  tested against saved pages. A sync that can't tell it read the whole
  catalog deletes nothing
  ([tracker §6, §7.2](docs/design/tracker.md)).
- **Selling the last copy exactly once.** A conditional `UPDATE` under row
  locks, and holds kept apart from the shop's own stock count
  ([checkout-orders §7](docs/design/checkout-orders.md),
  [tracker §8](docs/design/tracker.md)).
- **Idempotent checkout.** A retried request lands on the order the first
  one created ([idempotency](docs/design/idempotency.md)).
- **Payments driven by signed webhooks.** The customer returning from the
  payment page proves nothing. A redelivered event is a no-op, and a cancel
  voids the payment first ([payments](docs/design/payments.md)).
- **Respecting a shop that says no.** One shop's CDN refuses cloud hosts.
  It is synced from a laptop instead, and the site says its listings can't
  be tracked here. No proxies, no getting around the block
  ([tracker §4, §7.2](docs/design/tracker.md)).
- **Deploying on free plans.** A first-party cookie through a rewrite,
  trusted proxy hops for rate limiting, and migrate-then-deploy in CI
  ([deploy](docs/design/deploy.md)).

## Running it locally

Needs Node 24 (`.nvmrc`), pnpm and Docker.

```bash
pnpm install
docker compose up -d postgres

# The databases besides `vinyl`: MockPay's, and one each for the tests.
for db in mockpay vinyl_test mockpay_test; do
  docker exec vinyl-postgres createdb -U vinyl "$db"
done

# Each app's settings; set the secrets in apps/api/.env and apps/mockpay/.env.
cp apps/api/.env.example apps/api/.env
cp apps/mockpay/.env.example apps/mockpay/.env
cp apps/web/.env.example apps/web/.env.local

pnpm --filter @vinyl-order/shared build
pnpm --filter api exec prisma migrate dev
pnpm --filter @vinyl-order/mockpay exec prisma migrate dev

pnpm dev   # web on http://localhost:3000, API on http://localhost:3001
```

Filling the catalog and the demo account:

```bash
pnpm --filter api catalog:sync all   # copy the shops' catalogs (~20 min)
pnpm --filter api demo:seed          # once at least one record is tracked
```

## Tests

```bash
pnpm lint && pnpm typecheck
pnpm --filter api test:e2e   # resets the *_test databases
```
