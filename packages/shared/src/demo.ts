// The demo account: one shared sign-in for portfolio visitors (tracker.md
// §12.4), so the pages behind sign-in can be seen without registering.
//
// Not a secret — the login page's button sends it from the browser — so it
// is a constant here: the web signs in with it, the API's seed creates it. A
// customer, never the admin. `example.com` is reserved for examples, so the
// address can't reach a real inbox.

/** The demo account's sign-in. */
export const DEMO_ACCOUNT = {
  email: 'demo@example.com',
  password: 'vinyl-demo-2026',
} as const;
