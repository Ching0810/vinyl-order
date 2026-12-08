# Load test

How fast the catalog search and the album page answer, and where their time
goes (docs/design/load-testing.md). k6 runs `search.js`; both k6 and the API
run in Docker, so nothing is installed.

## What runs

- **`api-loadtest`** — the production image, capped like Render's free plan:
  0.1 CPU, 512 MB, the rate limit raised. On the dev database, so it searches
  the catalog the dev API does. Published on port 3003.
- **`k6`** — `grafana/k6`, pinned in `docker-compose.yml`. It reaches the API
  as `http://api-loadtest:3001` on Compose's network.

## Before the first run

1. Postgres up, migrated, with the catalog copied — if it's empty:
   `pnpm --filter api catalog:sync`.
2. The demo account, which the test signs in as:
   `pnpm --filter api demo:seed`.

## Running

Build and start the API, then wait for it to answer — on a tenth of a CPU
it takes about 25 seconds to boot, as on Render:

```bash
docker compose --profile loadtest up --build -d api-loadtest
until curl -sf http://localhost:3003/health; do sleep 2; done
```

**Warm up — always, after the API starts.** Its first requests are much
slower than the rest: measured, one user straight after boot waited a median
869 ms — six times what five users waited in the run after it — and one
search took 55 seconds. A short run that records nothing gets that out of
the way:

```bash
docker compose --profile loadtest run --rm k6 run \
  -e VUS=5 -e DURATION=30s --no-thresholds --summary-mode=disabled search.js
```

It is a run of its own, not a stage of the measured one, so every number a
measured run reports — the requests a second included — is about measured
traffic only.

**Baseline — one user, two minutes:**

```bash
docker compose --profile loadtest run --rm k6 run \
  -e VUS=1 --summary-export results/vus-1.json search.js
```

**Concurrency — one steady run per level**, to find where p95 bends
(design §5.2). The design's target is met if 10 still passes:

```bash
for vus in 5 10 15 20; do
  docker compose --profile loadtest run --rm k6 run \
    -e VUS=$vus --summary-export results/vus-$vus.json search.js
done
```

`-e DURATION=30s` shortens a run while trying the script out.

Stop the API afterwards — that service only: `down` would take the dev
Postgres with it.

```bash
docker compose --profile loadtest rm --stop --force api-loadtest
```

## Reading the summary

- `http_req_duration{name:search}` / `{name:album}` — the wait, with the
  thresholds: **p95 < 500 ms**, failures under 1%. A run that misses them
  exits non-zero and marks them ✗.
- `phase_*` — each Server-Timing phase: which one grows is where the time
  goes. `phase_total` is the API's whole handling; the wait beyond it is
  serializing the answer and the network.
- `search_*` — the wait by query shape (`queries.json`'s labels): broad
  words and the artist filter are expected to cost most.
- `http_reqs` — its rate is the throughput, requests answered a second. It
  rises with users until the CPU is full, then stays put while the wait
  grows: that level is the capacity.

`results/` keeps each run's JSON summary for comparing runs. The folder is
in the repo so k6 can write to it; what it holds isn't committed.

## Notes

- Absolute numbers are this laptop's, not Render's: compare runs with each
  other, not with production (design §4).
- Other work on the laptop competes for the CPU — close what you can, and run
  the before and after of a change the same way.
- To run against another API, add `-e BASE_URL=https://<host>/api`.
  Against the live site, keep to one user — its
  rate limit is 100 requests a minute (design §4).
