# OpenSplit

> Split expenses with friends. 100% free forever.

OpenSplit is a free, open-source app for sharing bills with friends, housemates, partners and travel groups. It does everything Splitwise does — including every Splitwise Pro feature — with **no daily expense limit, no ads and no paywall**.

Live at [opensplit.io](https://opensplit.io). The product name, colors and app identifiers live in one file: [`packages/brand/brand.json`](packages/brand/brand.json).

## Status

The web app is live at [opensplit.io](https://opensplit.io), and the iPhone app is on the [App Store](https://apps.apple.com/app/opensplit/id6841790354). The Android app is in review on Google Play. See the [build plan](.bridge/plans/chat-1.plan-1.free-open-source-splitwise.md) for milestones.

| Milestone | Scope | State |
| --- | --- | --- |
| M0 | Repo setup, accounts, Splitwise feature walk-through | done |
| M1 | Money math core, API, sign-in | done |
| M2 | Web app (all free Splitwise features) | done |
| M3 | Receipt split with AI scanning, currency conversion, charts, search, backups, import, offline | done |
| M4 | Cloudflare deploy config, CI, self-hosting docs | done |
| M5 | Native iOS app (SwiftUI) | done |
| M6 | Receipt credits (App Store, Google Play, Stripe), account deletion, Terms and Privacy | App Store and Stripe live; Google Play product not set up yet ([docs/billing.md](docs/billing.md)) |
| M7 | Native Android app (Jetpack Compose) | done |

Still to do:

- Set up the receipt-credit product on Google Play ([docs/billing.md](docs/billing.md)).
- Publish the Android app (in review), and iOS 1.1 with iPad and iPhone Duo support.
- Measure receipt reading on real receipts (accuracy and cost per receipt).

## Features

Free for everyone:

- Friends, groups (home, trip, couple, other) and non-group expenses
- Split equally, by exact amounts, percentages, shares, adjustments, reimbursement, or item by item
- Multiple payers, recurring expenses, notes, comments, receipts and edit history
- Simplify debts, settle up, and payment links (Venmo, PayPal, Cash App, Revolut, UPI, Monzo)
- Unlimited expenses, no ads
- Receipt split: everyone claims their own items on their own phone, with shared dishes, tax and tip
- 100+ currencies with conversion
- Charts, search and default split settings
- CSV export, full JSON backup and restore, bank statement import (CSV/OFX/QFX)
- Offline mode and real-time sync between devices
- Sign in with a passkey, Apple or Google. OpenSplit never stores passwords

### Receipt credits (the one paid thing)

AI receipt reading costs real money for every receipt, so it runs on credits:

- AI reads a receipt photo into items, and assigns items from a sentence
  ("Sam had the burger, Ana and I shared the nachos").
- **3 free receipt scans** for every account, then **$20 once for 100 receipt scans**.
  No subscription, no expiry. You can share your credits with a group (off by default).
- **Or bring your own key:** add an Anthropic or OpenAI key in settings and use it free, with no limit.
- **Or self-host:** set one server key for every user of your copy.

The money pays our Claude bill, so we can keep building OpenSplit in the open.

## Stack

| Part | Technology |
| --- | --- |
| Web | React, Vite, TypeScript, TanStack Router and Query, Tailwind |
| API | Cloudflare Workers, Hono, D1 (SQLite) with Drizzle, R2, Durable Objects |
| AI receipts | Anthropic (Claude Sonnet 5.5, Opus 5.5 retry) or any OpenAI-compatible endpoint |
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
pnpm dev     # http://localhost:5173
pnpm test
```

Local development needs no Cloudflare or Resend account. Wrangler runs D1 and R2 locally, and emails are printed to the console. Optional local secrets are listed in [`apps/api/.dev.vars.example`](apps/api/.dev.vars.example).

- [Architecture](docs/architecture.md)
- [Self-hosting](docs/self-hosting.md)
- [Billing (receipt credits)](docs/billing.md)
- [Contributing](CONTRIBUTING.md)
- [Splitwise feature parity](docs/feature-parity.md)

## License

[MIT](LICENSE)
