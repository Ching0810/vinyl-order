// The demo account: one shared sign-in for portfolio visitors (tracker.md
// §12.4), so the pages behind sign-in can be seen without registering.
//
// Public on purpose — the login page shows it — so it is a constant here
// rather than a secret: the web shows it, and the API's seed creates it. A
// customer, never the admin. `example.com` is reserved for examples, so the
// address can't reach a real inbox.

/** The demo account's sign-in. */
export const DEMO_ACCOUNT = {
  email: 'demo@example.com',
  password: 'vinyl-demo-2026',
} as const;
