# Measuring Search, Then Caching It

- **Status:** Accepted — step 0 done (§9); the one decision marked ⚖️ waits for the numbers
- **Date:** 2026-12-08
- **Scope:** load-testing the catalog search and the album page, finding
  where their time goes, and making them faster — with a cache only if the
  numbers ask for one
- **Follows:** [tracker.md](./tracker.md) §7.3 (how search works),
  [deploy.md](./deploy.md) (where it runs, and what that machine is)

## 1. Why this feature

Search is the home page and the most expensive request the API answers. Each
one reads up to 500 listings, looks up their offers and who tracks them,
reads every title again to group them into albums, and sends back up to 150.
The filters added last (availability, artist) made it heavier: every one of
the 500 now gets its price and stock before anything is cut.

Nobody has measured it. "It feels fine on my laptop" says nothing about
Render's free plan, which is a tenth of a CPU. The roadmap's next step is a
Redis cache, but **a cache added before measuring is a guess**: it may cache
the cheap part, and it always brings invalidation with it. So this feature
measures first, fixes what the numbers point at, and caches only what is
still slow after that.

| Concept                              | Where it appears                                          |
| ------------------------------------ | --------------------------------------------------------- |
| Measure before optimizing            | targets set before the first run; a baseline (§3, §7)     |
| Latency percentiles, not averages    | p95 is the target; the mean hides the slow tail (§3)      |
| Finding the bottleneck               | per-phase timings on every response (§6)                  |
| Saturation and the knee of the curve | concurrency raised until p95 breaks (§5.2)                |
| Query plans                          | `EXPLAIN ANALYZE` of the slow phase (§7)                  |
| What to cache, and for whom          | the user-independent part only; per-user parts read fresh |
| Cache invalidation                   | version keys bumped by sync and splits, TTL as backstop   |
| In-process cache vs a shared one     | one instance today; Redis when there are two (§8.3)       |

## 2. Where we are today

Facts from the code, which shape the design:

- **One search is up to six queries** (`catalog-search.service.ts`):
  1. the JWT guard re-loads the user (`jwt.strategy.ts`);
  2. the artist's aliases, only when filtering by artist;
  3. the listings: pg_trgm `<%` **or** a substring `LIKE`, scored with
     `word_similarity`, sorted by score and then by `similarity`,
     `LIMIT 500`;
  4. the offers of those listings: one `findMany` whose `WHERE` is an `OR`
     of up to 500 `(supplier, externalId)` pairs, with this user's watches;
  5. every shop's last stock walk (`CatalogStockRun`);
  6. the admin's splits among those listings (`splitsAmong`).
- **Then JavaScript, on one thread:** each title is parsed by
  `readListingTitle` — again in `groupIntoAlbums`, again for the artist
  filter, again for a listing with no stock — and grouping compares each
  listing with the albums found so far, so it grows with listings × albums.
- **The answer is user-specific in one field only:** `watched`. Everything
  else — the albums, their listings, prices and stock — is the same for
  everyone who searches the same words.
- **The album page** (`GET /catalog/albums/:id`) is one more query to read
  the listing, then the same path with one album kept.
- **The data:** about 41 000 listings across four shops locally, the same
  catalog that was copied to Neon (deploy.md §9). Few offers so far (29
  locally): most listings belong to no record yet.
- **The rate limit is 100 requests a minute per IP**, hard-coded in
  `app.module.ts`. A load test from one machine hits it within a minute.
- **The API runs as one instance** on Render's free plan: 0.1 CPU, 512 MB,
  Singapore, next to Neon. The `prod` Compose profile already runs the same
  image locally on port 3002.
- **No timings are recorded anywhere** — no request log with durations, no
  metrics.

## 3. Goals and non-goals

**Goals**

1. Targets written down **before** the first run:
   - search: **p95 ≤ 500 ms** at the API, at 10 concurrent searchers;
   - album page: **p95 ≤ 500 ms**, same load;
   - **errors < 1%**, none of them a 5xx.

   Why these: the search box waits 400 ms after the last keystroke before it
   asks; half a second more is about where a result stops feeling like an
   answer to what was typed. Ten concurrent searchers is far beyond what a
   portfolio demo sees, so meeting it leaves room.

2. A repeatable load test in the repo: one command, the same queries, the
   same machine size, results comparable from run to run.
3. Each response says where its time went, so a slow run names its phase
   instead of being guessed at.
4. A baseline, then every change measured against it — a change that
   doesn't move the numbers is reverted.
5. This document ends with the before-and-after numbers.

**Non-goals**

- Load-testing writes: tracking, checkout, payments. Their cost is the
  shops' pages and the provider, not this API.
- A metrics stack (Prometheus, Grafana). The timings here are per response;
  collecting them over time is Month 3's observability.
- Paging search in the API. §7.3 of tracker.md keeps it out until search
  is too slow to answer 150 albums at once — this feature finds out whether
  it is.
- Sustained heavy load on the live site (§4).

## 4. Where to run it

|            | Local, Render-sized container (the loop)         | The live site (one light run)                               |
| ---------- | ------------------------------------------------ | ----------------------------------------------------------- |
| Machine    | the production image, capped at 0.1 CPU / 512 MB | the real one                                                |
| Database   | Docker Postgres, same data, no network between   | Neon: real latency, autosuspend, its own CPU                |
| Rate limit | raised for the test (§6.2)                       | 100/min per IP: about 1 search a second at most             |
| Costs      | nothing                                          | Neon compute hours (100 a month, shared, §6.3 of deploy.md) |
| Repeatable | yes                                              | no: cold starts, Neon waking, other visitors                |
| Answers    | where the time goes, and whether a change helped | what a real visitor waits, end to end                       |

**Decided:** do the measuring and optimizing loop locally, on the
production image capped to Render's size (`cpus: 0.1`, `mem_limit: 512m`).
The CPU cap matters most: the JavaScript phase that takes 20 ms on a laptop
core can take ten times that on a tenth of one. Absolute numbers will
differ from Render's; **comparisons between runs on the same setup are what
the loop needs**.

Then **one light run against the live site** before and after: one virtual
user, within the rate limit, at a quiet hour, after a warm-up request so a
cold start isn't measured as search. That tells what the local numbers
leave out — Neon's round trips and Vercel's proxy.

## 5. The test

### 5.1 What a virtual user does

k6 (a load-testing tool whose scripts are JavaScript) runs virtual users.
`setup()` signs in once as the demo account and shares its cookie, since
login is limited to 5 a minute. Each user then loops:

1. pick a query from a fixed file, `queries.json`;
2. `GET /catalog/search` with it — or, for one in five, the album page of
   a listing the last search returned;
3. wait 1–3 seconds, as someone reading results would.

The queries are chosen to cover the shapes search handles differently, each
labelled so results can be split by it:

| Label     | Example                               | Why it's different                                   |
| --------- | ------------------------------------- | ---------------------------------------------------- |
| artist    | `radiohead`, `坂本龍一`               | the common case; Latin and CJK take different paths  |
| album     | `kind of blue`                        | few matches, high scores                             |
| broad     | `jazz`, `live`                        | thousands of matches: the sort and the 500 cut       |
| cjk-sub   | `珍妮`                                | found by the substring `LIKE`, not the trigram match |
| filtered  | `radiohead` + `availability=in_stock` | stock computed for all 500 before the cut            |
| by-artist | `artist=Radiohead`                    | the alias query, then the artist test on each title  |

### 5.2 The runs

- **Baseline, one user:** latency with nothing competing — the floor.
- **Concurrency:** one steady run each at 5, 10, 15 and 20 users.
  Throughput rises with users until the CPU is full; after that each new
  user only adds waiting, and p95 bends upward. That bend — the knee — is
  the capacity; the target is met if it comes after 10 users. Steady runs
  rather than one ramp: k6's summary covers a whole run, so each level's
  p95 needs a run of its own.
- **A warm-up before them**, a run of its own that records nothing: the
  API's first requests after boot are far slower than the rest (one user
  waited a median of 869 ms straight after boot, five users 142 ms in the
  run after), so measuring without it puts the start-up into the baseline.
- No soak test: nothing here accumulates over hours.

k6 thresholds encode §3's targets, so a run **fails** when it misses them,
and the same script can later run in CI.

## 6. Code changes needed first

### 6.1 Per-phase timings: `Server-Timing`

Search and the album page answer with a `Server-Timing` header, the
standard header browsers show in DevTools:

```
Server-Timing: auth;dur=3, listings;dur=41, offers;dur=12, splits;dur=2, group;dur=95, total;dur=158
```

k6 reads it and keeps a series per phase, so a run reports "p95 of
`group` is 95 ms" next to the total. Phases are named, never their data.

Who gets it: **everyone**, on these two routes only. It tells a
caller how long our phases take — nothing they couldn't time themselves,
less precisely. The alternative is admins only, which would mean the load
test signs in as an admin.

Why not log it instead: a log needs collecting and joining with k6's
results afterwards; a header arrives with the response it describes.

### 6.2 A rate limit the test can raise

`RATE_LIMIT_PER_MINUTE`, default **100** — today's value — validated as a
positive integer, so it can be raised but never switched off by a typo
(`0`, `false`, empty). The API logs a warning at boot when it isn't 100,
as it does for `PAYMENT_DEMO`. Login keeps its own 5 a minute, untouched.

Why a number and not an "off" switch: a load test needs a high limit, not
none — and a switch that turns protection off is one a deploy can set by
mistake.

### 6.3 The load-test setup

- `loadtest/` at the repo root: the k6 script, `queries.json`, and a README
  saying how to run each run of §5.2.
- A `loadtest` Compose profile: the `prod` profile's API with `cpus: 0.1`,
  `mem_limit: 512m` and the raised limit, and k6 itself.
- k6 runs from its Docker image, pinned in `docker-compose.yml`, not
  installed: it is a Go binary, not an npm package, so pnpm can't hold it,
  and a global install would let each machine run its own version. In
  Compose it also reaches the API by name on the same network.

## 7. Finding the bottleneck

The baseline's phase timings say where to look. What each answer would
lead to — **hypotheses, to confirm or drop, not decisions**:

| If the slow phase is | Likely cause                                                | Fix to try first                                           |
| -------------------- | ----------------------------------------------------------- | ---------------------------------------------------------- |
| `listings`           | broad words match thousands of rows, all scored and sorted  | `EXPLAIN ANALYZE`; check both conditions use the GIN index |
| `offers`             | a 500-way `OR` is slow to plan                              | `(supplier, externalId) IN (VALUES …)`, or join in SQL     |
| `group`              | each title parsed three times; grouping grows as n × albums | parse once per row; group by a key in a `Map`              |
| `auth`               | the user re-loaded on every request                         | unlikely to matter; noted, not fixed                       |
| total ≫ the phases   | serializing 150 albums                                      | measure the response size first                            |

Each fix is its own change, measured on its own, kept only if it moves its
phase. A fix that leaves the target met makes the cache unnecessary — that
is a good outcome, not a failed one.

## 8. Caching, if it's still needed

Written now so the measuring knows what a cache could and couldn't help;
**built only if §7 leaves search over its target**.

### 8.1 What to cache

Not the response: `watched` makes every response one user's. Instead, the
part that is **expensive and the same for everyone** — the listings found
for these words and filters, grouped into albums — and read fresh, per
request, the part that is **cheap and per-user or fast-changing**: offers
and watches (one indexed query) and the splits.

Key: the normalized query and filters, e.g.
`search:v{version}:{words}|{artist}|{supplier}|{used}|{nonVinyl}`.

Price and stock stay out of the cached part. Offers change whenever a
record is refreshed; keeping them out means a refresh needs no
invalidation at all.

### 8.2 Invalidating it

| What changes                | Effect on the cached part        | How the cache hears                         |
| --------------------------- | -------------------------------- | ------------------------------------------- |
| nightly catalog sync        | listings added, changed, removed | bump the catalog version at the end of sync |
| a stock walk                | catalog price and stock          | not cached (§8.1)                           |
| an admin split / put back   | an album's membership            | bump the version                            |
| a record refreshed, a track | offers, watches                  | not cached (§8.1)                           |

A **version number in the key**, bumped by sync and splits, instead of
deleting keys: one write invalidates every search at once, and the old
entries simply age out. A TTL (an hour) is the backstop for anything
missed.

### 8.3 Where the cache lives ⚖️

- **In the API's memory (an LRU)**: no new service, no network hop, free.
  Correct while there is one instance — today. Lost on restart, which on a
  service that sleeps after 15 minutes means often cold.
- **Redis**: shared by every instance, survives the API's restarts, and is
  the roadmap's plan. Costs a network hop per lookup, a free plan to find
  and its limits to check, and a fallback when it's down.

**Proposed:** decide with the numbers. If the cached part takes, say, 150 ms
to compute and Redis answers in 2 ms, both win; the choice is then about
instances and restarts, and the honest answer for one sleeping instance is
memory. Redis earns its place with a second instance — the same moment the
rate limit's in-memory store needs it (deploy.md §11 #5).

## 9. Implementation order

Each code step is its own PR.

0. This document. ✅
1. `Server-Timing` on search and the album page (§6.1).
2. `RATE_LIMIT_PER_MINUTE` (§6.2).
3. `loadtest/`: the script, the queries, the README, the Compose profile
   (§6.3).
4. Baseline: both runs of §5.2, locally; the light live run; numbers into
   §10 below.
5. Fixes from §7, one PR each, each with its before-and-after.
6. Only if search is still over target: the cache (§8).
7. The light live run again; this document updated with what was learned.

Timings first: without them a baseline says "slow" but not where. The rate
limit before the scripts, because the scripts can't run without it.

## 10. Results

_Filled in from step 4._

## 11. Open questions

1. ~~The targets in §3?~~ p95 ≤ 500 ms at 10 concurrent searchers, errors
   under 1%.
2. ~~Where to run (§4)?~~ The loop locally on a capped container; one light
   run live, before and after.
3. ~~`Server-Timing` for everyone, or admins only (§6.1)?~~ Everyone, on
   search and the album page only.
4. ⚖️ Where a cache would live (§8.3) — deferred to the numbers.
5. Should the k6 run join CI? It would need the catalog in CI's database,
   which today starts empty. Not now.

## 12. Interview talking points

- **"Your endpoint is slow — what do you do?"** → measure first: set a
  target, take a baseline, find the slow phase with per-phase timings, fix
  that, measure again. A cache is the last step, not the first (§1, §7).
- **"Why p95 and not the average?"** → the average hides the slow tail,
  and the tail is what users remember; one 3-second search in twenty
  barely moves the mean.
- **"How do you know how many users it can take?"** → raise concurrency
  until p95 bends: past the knee, each extra user only adds queueing (§5.2).
- **"What would you cache, and how do you keep it fresh?"** → the
  expensive part that is the same for everyone; per-user and fast-changing
  data read fresh. Invalidate with a version key bumped by the writes that
  matter, and a TTL for whatever you missed (§8).
- **"Redis or in-memory?"** → in-memory is right for one instance; Redis
  when there are several, or the cache must survive restarts (§8.3).
- **"Why test on a smaller container than your laptop?"** → a laptop core
  hides CPU-bound code; the production machine is a tenth of a CPU (§4).
