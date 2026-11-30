# Contributing to OpenSplit

Thank you for helping. OpenSplit is MIT licensed, and every feature stays free
except AI receipt reading (see the README for why).

## Set up

```sh
pnpm install
pnpm dev          # http://localhost:5173, API and web together
```

No accounts are needed. Emails print to the console, and the sign-in page has
a demo button in local development.

Use `localhost`, not `127.0.0.1`: passkeys do not work on an IP address.

## Before you open a pull request

```sh
pnpm typecheck
pnpm test                               # core, API and web unit tests
cd apps/web && pnpm exec playwright test   # browser tests (needs Chrome)
```

CI runs the same commands.

## Rules that keep the money right

- Money is an integer in the currency's smallest unit. Never use a float for
  an amount.
- Put money logic in `packages/core`, with tests. If it changes a result, add
  a case to `packages/test-vectors` so the iOS port must agree.
- An API change needs a test in `apps/api/test`, including one where someone
  outside the group gets `404`.
- No password fields or columns, ever.

## Database changes

Edit `apps/api/src/db/schema.ts`, then generate a migration:

```sh
cd apps/api && pnpm exec drizzle-kit generate
```

Migrations must only add things, so an update never breaks a running server.
Do not use SQLite virtual tables (FTS5 and others): D1 cannot import a
database that has them, which breaks backups.

## Style

TypeScript with strict settings. Keep components small, use the helpers in
`apps/web/src/components/ui.tsx`, and put user-facing text through `t()` with
an English default.
