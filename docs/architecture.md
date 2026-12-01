# Architecture

```
apps/web          React + Vite. Served as static assets by the Worker.
apps/api          The Cloudflare Worker: Hono API, D1, R2, Durable Objects, cron.
apps/ios          SwiftUI app (M5). Talks to the same API with bearer tokens.
packages/core     Money math in TypeScript: splits, balances, debts, FX, import.
packages/test-vectors  JSON cases every port of the money math must pass.
packages/brand    Name, colors and identifiers, in one file.
```

## One Worker, one origin

`apps/web` builds with `@cloudflare/vite-plugin`, which also bundles `apps/api`.
The deployed Worker answers `/api/*` and `/.well-known/*` itself and serves the
web app for every other path (single-page app fallback). Web sign-in uses an
HttpOnly cookie on the same origin, so there is no CORS and no token in
JavaScript. The iOS app uses a bearer token from the same sign-in routes.

## Money

All amounts are integers in the currency's smallest unit (cents, yen, fils),
with the exponent from ISO 4217. `packages/core` does every calculation:

- **Splits:** equal, exact, percent, shares, adjustment, reimbursement and
  itemized (items with claims, then tax, tip, service and discounts in
  proportion). Leftover cents go by largest remainder, ties to the earlier
  person, so every platform gets the same cents.
- **Balances:** per currency, never mixed. Simplify debts runs per currency.
- **Exchange rates:** decimal strings against EUR, crossed exactly with
  BigInt. Converted totals are for display only; balances stay per currency.

`packages/test-vectors` holds JSON cases. The Swift port in `apps/ios` must
pass the same file, so the apps can never disagree about who owes what.

## Data

D1 (SQLite) through Drizzle. Every write to an expense stores the full input
(so it can be edited), a row per person (`expense_shares`: paid, owed, net),
an edit history row, `changes` rows for sync, and an activity row with its
recipients. Expenses are soft deleted, so they can be restored.

Edits carry the version the client saw. A stale version gets
`409 version_conflict`, and the client reloads.

A batch of statements counts as one D1 query, and the free plan allows 50
queries per request, so writes go in batches and imports write a few hundred
rows per batch.

## Live updates

Each signed-in user has one `LiveRoom` Durable Object (`user:<id>`). Every
device keeps a WebSocket open to it (hibernating, so idle rooms cost nothing).
A write pings the rooms of everyone it touches with `{"type":"changed"}`; the
clients then refetch. The room never carries data.

## Sign-in

Only Sign in with Apple, Sign in with Google and passkeys. There is no
password column anywhere, and a schema test fails if one is added. Email
(6-digit codes through Resend) is used only to confirm a new passkey and to
recover one.

## Receipts and AI

A receipt is a draft that becomes an itemized expense. Typing items and
claiming them is free. Two calls use AI: reading the photo, and turning
"Ben and I shared the nachos" into claims.

- `src/ai/provider.ts`: Anthropic Messages API with structured JSON output,
  or any OpenAI-compatible endpoint. Plain `fetch`, no SDK.
- `src/ai/receipt.ts`: the prompt, the JSON schema, exact money from the
  answer, and a check that the lines add up to the printed total. If they do
  not, one retry with the stronger model; the closer answer wins.
- `src/ai/access.ts`: who pays. Own key first, then an open self-hosted
  server, then a receipt already paid for, then the scanner's receipt credits,
  then a group member who shares theirs (off by default). See docs/billing.md.

## Scheduled jobs

One cron trigger a day runs `src/jobs/index.ts`: refresh exchange rates, copy
repeating expenses that are due, send digest emails, and on the 1st the
monthly summary. Each job records what it did, so running it twice is safe.

## Offline

The web app keeps new expenses and payments in an IndexedDB outbox when there
is no connection, and sends them when the connection is back. Each carries a
client-made id, so a repeat send never makes a copy. Edits and deletes need a
connection.
