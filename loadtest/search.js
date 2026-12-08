// Load test of the catalog search and the album page
// (docs/design/load-testing.md §5). k6 runs this, not Node: see README.md.
//
// Each virtual user searches with a query from queries.json — or, one time
// in five, opens the album page of a listing its last search found — then
// waits as someone reading the results would. Every answer's Server-Timing
// is kept per phase, so the summary says where the time went.

import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import http from 'k6/http';
import { Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3003';
// One steady level of concurrency per run: run it at 1, 5, 10, 15 and 20 to
// find where p95 bends (§5.2).
const VUS = Number(__ENV.VUS || 1);
const DURATION = __ENV.DURATION || '2m';

// The demo account: every deployment has it, and searching changes nothing.
const EMAIL = __ENV.EMAIL || 'demo@example.com';
const PASSWORD = __ENV.PASSWORD || 'vinyl-demo-2026';

const queries = new SharedArray('queries', () => JSON.parse(open('./queries.json')));

/** Server-Timing's phases (apps/api/src/common/server-timing.ts). */
const PHASES = [
  'auth',
  'aliases',
  'entry',
  'listings',
  'artists',
  'offers',
  'walks',
  'stock',
  'splits',
  'group',
  'total',
];
const phaseTrends = Object.fromEntries(
  PHASES.map((phase) => [phase, new Trend(`phase_${phase}`, true)]),
);

/** Search's wait by query shape: metric names allow no "-". */
const labelTrends = Object.fromEntries(
  [...new Set(queries.map((query) => query.label))].map((label) => [
    label,
    new Trend(`search_${label.replace(/-/g, '_')}`, true),
  ]),
);

export const options = {
  scenarios: {
    searchers: { executor: 'constant-vus', vus: VUS, duration: DURATION },
  },
  // §3's targets: the run fails when it misses them.
  thresholds: {
    'http_req_duration{name:search}': ['p(95)<500'],
    'http_req_duration{name:album}': ['p(95)<500'],
    http_req_failed: ['rate<0.01'],
  },
  summaryTrendStats: ['med', 'p(90)', 'p(95)', 'max'],
};

/** Signs in once for every virtual user: login allows 5 a minute. */
export function setup() {
  const response = http.post(
    `${BASE_URL}/auth/login`,
    JSON.stringify({ email: EMAIL, password: PASSWORD }),
    { headers: { 'Content-Type': 'application/json' }, tags: { name: 'login' } },
  );
  const cookie = response.cookies.access_token;
  if (response.status !== 200 || !cookie) {
    throw new Error(`Sign-in failed: ${response.status} ${response.body}`);
  }
  return { token: cookie[0].value };
}

/** `auth;dur=3.1, listings;dur=41.0` into each phase's series. */
const recordPhases = (header) => {
  for (const entry of (header || '').split(', ')) {
    const [phase, duration] = entry.split(';dur=');
    if (phaseTrends[phase]) phaseTrends[phase].add(Number(duration));
  }
};

const queryString = (params) =>
  Object.entries(params)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&');

/** A listing the last search found, per virtual user, for the album page. */
let lastListingId = null;

export default function searcher({ token }) {
  const headers = { Authorization: `Bearer ${token}` };

  if (lastListingId && Math.random() < 0.2) {
    const response = http.get(`${BASE_URL}/catalog/albums/${lastListingId}`, {
      headers,
      tags: { name: 'album' },
    });
    check(response, { 'album 200': (r) => r.status === 200 });
    recordPhases(response.headers['Server-Timing']);
  } else {
    const query = queries[Math.floor(Math.random() * queries.length)];
    const response = http.get(`${BASE_URL}/catalog/search?${queryString(query.params)}`, {
      headers,
      tags: { name: 'search', label: query.label },
    });
    check(response, { 'search 200': (r) => r.status === 200 });
    recordPhases(response.headers['Server-Timing']);
    labelTrends[query.label].add(response.timings.duration);
    if (response.status === 200) {
      const albums = response.json();
      if (albums.length > 0) lastListingId = albums[0].listings[0].id;
    }
  }

  // Reading the results before the next search.
  sleep(1 + Math.random() * 2);
}
