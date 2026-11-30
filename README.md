# OpenSplit

> Split expenses with friends. Every feature, free forever.

OpenSplit is a free, open-source app for sharing bills with friends, housemates, partners and travel groups. It does everything Splitwise does — including every Splitwise Pro feature — with **no daily expense limit, no ads and no paywall**.

Coming to [opensplit.io](https://opensplit.io). The product name, colors and app identifiers live in one file: [`packages/brand/brand.json`](packages/brand/brand.json).

## Status

Early development. See the [build plan](.bridge/plans/chat-1.plan-1.free-open-source-splitwise.md) for milestones.

| Milestone | Scope | State |
| --- | --- | --- |
| M0 | Repo setup, Splitwise feature walk-through | in progress |
| M1 | Money math core, API, sign-in | not started |
| M2 | Web app (all free Splitwise features) | not started |
| M3 | Pro features, free: receipt scanning, itemization, currency conversion, charts, search, backups, import | not started |
| M4 | Cloudflare deploy, CI, self-hosting docs | not started |
| M5 | Native iOS app (SwiftUI) | not started |
| M6 | Native Android app (Jetpack Compose) | after iOS is validated |

## Features

Everything is free for everyone:

- Friends, groups (home, trip, couple, other) and non-group expenses
- Split equally, by exact amounts, percentages, shares, adjustments, or item by item
- Multiple payers, recurring expenses, notes, comments, receipts and edit history
- Simplify debts, settle up, and payment links (Venmo, PayPal, Cash App, Revolut, UPI, Monzo)
- Unlimited expenses, no ads
- Receipt scanning and itemization
- 100+ currencies with conversion
- Charts, search and default split settings
- CSV export, full JSON backup and restore, bank statement import (CSV/OFX/QFX)
- Offline mode and real-time sync between devices
- Sign in with a passkey, Apple or Google. OpenSplit never stores passwords

## Stack

| Part | Technology |
| --- | --- |
| Web | React, Vite, TypeScript, TanStack Router and Query, Tailwind |
| API | Cloudflare Workers, Hono, D1 (SQLite) with Drizzle, R2, Durable Objects, Workers AI |
| Email | [Resend](https://resend.com) |
| iOS | SwiftUI, SwiftData |
| Android | Jetpack Compose (planned) |
| Shared logic | `packages/core` (TypeScript) with JSON test vectors that the Swift and Kotlin ports must also pass |

## Repository layout

```
apps/web               React + Vite web app
apps/api               Cloudflare Worker (API)
apps/ios               SwiftUI iOS app
packages/core          Splits, balances, simplify debts, currencies
packages/test-vectors  Shared money-math test cases for every platform
packages/brand         Product name, colors and identifiers
docs/                  Feature parity checklist, architecture, self-hosting
```

## Development

Requirements: Node 22+, pnpm 11, and Xcode for the iOS app.

```sh
pnpm install
pnpm test
```

Local development needs no Cloudflare or Resend account. Wrangler runs D1 and R2 locally, and emails are printed to the console.

## License

[MIT](LICENSE)
