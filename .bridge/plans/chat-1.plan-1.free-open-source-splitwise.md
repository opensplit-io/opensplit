# Free open-source Splitwise

Build a free, open-source copy of Splitwise. It has every Splitwise feature, including the paid Pro features, with no limits and no ads. The one paid option is OpenSplit Pro ($5/month) for AI receipt reading, which costs money for each scan; anyone can use it free with their own AI key. It runs on Cloudflare, with a React web app first and then a native iOS app. Android comes in a later plan, after you validate iOS.

_Size: XL · Areas: Frontend, Backend, Database, API, Infra, Mobile, Docs, Tests · Risk: medium (Sign-in, balance math and billing are sensitive: a rounding or permission bug would show wrong debts or expose a group's data, and a billing bug would charge people wrongly or give away paid AI scans.)_

**What changes**

- Every Splitwise feature free: unlimited expenses, no ads, itemized splits, currency conversion, charts, search, default splits, backups and import
- Receipt split: everyone claims their own items on their own phone. AI reading of the receipt is OpenSplit Pro ($5/month) or free with your own AI key
- Faster expense entry: a live split preview, one-line quick add and real-time sync between devices
- Runs fully on Cloudflare with an MIT license, and anyone can host their own copy
- The app name lives in one config file, so a rename later is a one-line change

# OpenSplit: a free, open-source Splitwise

The project folder is empty and is not a git repo yet. The plan is **XL**, so I will build it in milestones (M0-M5). Each milestone ends with a working state that you can review. Android (M6) is a separate plan, made after you validate iOS.

## Decisions (from your answers)
- Name: **OpenSplit**, domain **opensplit.io**. It is defined once in `packages/brand/brand.json` (name, tagline, colors, bundle id, domain). The web app, emails and iOS build all read the name from that file.
- Identifiers: iOS bundle id `io.opensplit.app`, Apple Services ID (web sign-in) `io.opensplit.web`, Android application id `io.opensplit.app`, email sender `hello@opensplit.io`.
- License: MIT.
- Mobile: SwiftUI now. Jetpack Compose later.
- Sign-in: **Sign in with Apple, Sign in with Google and passkeys only. OpenSplit never stores a password or a password hash.** There is no password field anywhere, in any app.
- Money: **everything is free except AI receipt work**, which has a real cost for each scan. AI scanning and AI item assignment need **OpenSplit Pro ($5/month)**, the user's own Anthropic or OpenAI key, or a server key on a self-hosted copy. The revenue goal is small: pay the Apple, Google and domain fees.
- Pro reach: **one Pro member unlocks AI scanning for everyone in their groups.** A scan by a non-Pro member is billed against the Pro member's monthly quota.
- Billing timing: scanning is built in M3 with your own key. Billing (StoreKit, Google Play Billing, Stripe) is a new milestone after iOS is validated and before Android ships.

## Receipt split and OpenSplit Pro

### What is free and what is Pro
| Feature | Free | Pro / own key |
| --- | --- | --- |
| Itemized split typed by hand (items, tax, tip) | yes | yes |
| Claim your items on a receipt, on your own phone | yes | yes |
| Attach a receipt photo to an expense | yes | yes |
| AI reads the receipt photo into items | no | yes |
| AI assigns items from a sentence ("Sam had the burger, Ana and I shared the nachos") | no | yes |

### Who pays for a scan
- A scan in a group is allowed when the scanner is Pro, the scanner has their own key, or the group has a **sponsor**: a Pro member who shares Pro with that group.
- Sharing is on by default for every group a Pro member is in, and each Pro member can turn it off per group in settings.
- The scan is charged to the sponsor's quota. With more than one sponsor, it is charged to the sponsor with the most quota left.
- The scan screen says whose Pro paid for it ("Scanned with Ana's Pro, 63 scans left this month"), so nobody is surprised.
- A non-group (friend-only) expense needs the scanner's own Pro or own key. _(Default; confirm when billing is built.)_
- Limits protect the sponsor: a group can use at most half of a sponsor's monthly quota unless the sponsor raises the limit.

### Quota and models (estimates, to be measured in M3)
- Pro includes **100 scans a month** and **500 AI assignment messages a month**. Both numbers live in one config file, so they are easy to tune.
- One scan is about 2,000 input tokens and 600 output tokens: about **1¢ with Sonnet 5.5** and **2¢ with Opus 5.5** at current prices.
- Default model: **Sonnet 5.5**. The server checks that items + tax + tip = the printed total. If the numbers do not reconcile, it retries once with **Opus 5.5**. A retry does not cost the user a second scan.
- An eval set of 30-50 real receipts (`packages/receipt-evals`, images stored outside git) decides the default model with measured accuracy.
- Your own key: no quota. Self-hosted copies can set one server key for all their users, or none.

### AI provider design
- One `AiProvider` interface with two adapters: **Anthropic Messages API** and **OpenAI-compatible** (covers OpenAI, the Bridge router and other compatible hosts). The model id is a setting.
- Hosted OpenSplit uses the operator key (a wrangler secret). During development, the build uses a Bridge project API key.
- A user's own key is stored encrypted (AES-GCM with a server key-encryption secret), used only for that user's requests, never logged, and deletable in settings. The web app can also keep the key only in the browser and call the provider directly; the user picks.
- The model returns strict JSON (items, quantities, prices, tax, tip, service charge, discounts, total, currency). zod validates it before anything is shown.
- Privacy: the photo goes to the chosen AI provider. The scan screen says which one. Receipt images are kept in R2 with the expense and deleted with it.

### Receipt split UX
Copied from Apple's iOS 27 Wallet "Split the Bill": tap your items, tax and tip split by each person's subtotal, a live total for each person.

Better than Apple:
1. **Everyone claims on their own phone.** A share link or QR code opens the receipt. Each person taps their items, and claims show live for everyone (a Durable Object per receipt). People without an account claim from the web link by picking their name (placeholder users).
2. **Shared items:** long-press to split an item between people. Items with a quantity ("3 beers") split by unit.
3. **Paint mode:** tap a person, then tap their items, for one person assigning everything fast.
4. **Assign in words** (Pro / own key): a sentence assigns the items.
5. **Not tied to a payment app:** the result is a normal itemized expense in the group, in any currency, with the photo attached.
6. **"Split the rest evenly"** for unclaimed items, and a clear "unclaimed: $X" bar until everything is assigned.
7. **Review before save:** the payer sees every person's total, can fix any item the AI read wrong, and saves once.

### Billing design (built in milestone M6)
- One server-side `entitlements` table is the single truth for Pro, whatever platform it was bought on.
- **iOS:** StoreKit 2 auto-renewable subscription. `appAccountToken` = the OpenSplit user id. The server verifies with the App Store Server API and listens to App Store Server Notifications v2.
- **Android:** Google Play Billing subscription. `obfuscatedAccountId` = the user id. The server verifies with the Play Developer API and listens to Real-time Developer Notifications (Pub/Sub push to the Worker).
- **Web:** Stripe Checkout, Stripe webhooks and the Stripe customer portal.
- Pro bought on one platform works on all of them, because Pro follows the account.
- Restore purchases on iOS and Android. Cancel and manage links go to the store that sold it.
- Check Apple's US rules on links to web checkout when M6 starts; they have changed several times.
- Required with subscriptions: Terms of Service and Privacy Policy pages, and the subscription terms in the stores.

### Revenue sanity check
- Fixed costs: about $210-235 a year (Apple $99/year, Google Play $25 once, domain $50/year, possibly Workers Paid $60/year).
- After the 15% store fee and AI costs, one subscriber brings about $35-45 a year.
- About **5-7 subscribers** pay the fixed costs.

## Sign-in design (no passwords)
- **Apple and Google:** standard OAuth / OpenID Connect. The server verifies the ID token and links the account by its `sub`.
- **Passkeys (WebAuthn):** discoverable credentials, user verification required. Server side uses `@simplewebauthn/server`. iOS uses `ASAuthorizationPlatformPublicKeyCredentialProvider` with the associated domain `webcredentials:opensplit.io`, so the Worker serves `/.well-known/apple-app-site-association`.
- **Email confirms a passkey, nothing else.** To create an account with a passkey, the user types an email address. Resend sends a 6-digit code. After the code is correct, the browser or the phone creates the passkey, and only then does the server start a session. An email code alone never signs anyone in.
- **A new device:** sign in with a passkey that syncs (iCloud Keychain, Google Password Manager), or with Apple or Google, then add a passkey. If the user has no other way in, an email code allows them to register a new passkey.
- **Account recovery:** the email code is the recovery path. This makes the mailbox the root of trust, the same as for most apps. A user can turn on "recovery only with Apple or Google" in settings to remove the email path.
- **Email codes:** single use, valid for 10 minutes, stored only as a SHA-256 hash, 5 attempts at most, and rate limited per address and per IP. Turnstile protects the "send code" form.
- **Linking:** a verified email that matches links Apple, Google and passkeys to one user. Apple "Hide My Email" relay addresses do not match, so Settings can link methods by hand.
- **A guard against passwords:** a schema test fails if any column name contains `password`, so a later change cannot add one by mistake.

## Architecture

```mermaid
flowchart LR
  Web[React + Vite web app] -->|same origin, cookie session| W[Cloudflare Worker: Hono API + static assets]
  iOS[SwiftUI iOS app] -->|bearer token| W
  W --> D1[(D1: SQL data)]
  W --> R2[(R2: receipts, avatars)]
  W --> DO[Durable Object per group: live update pings]
  W -->|AiProvider| AI[Anthropic or OpenAI-compatible: receipt reading]
  W --> Billing[StoreKit / Play Billing / Stripe webhooks]
  W -->|REST API| Mail[Resend: transactional email]
  W --> APNs[Apple Push]
  Cron[Cron triggers] --> W
  Cron -->|daily| FX[Frankfurter FX rates]
```

- **One Worker** serves the web build and `/api/*`. The `@cloudflare/vite-plugin` runs the Worker inside Vite, so dev runs on one port (5173) and production deploys as one unit. A single origin also means no CORS problems and simpler cookies.
- **Money math lives in `packages/core`** (TypeScript). It stores all amounts as integer minor units with the correct exponent for each currency. JSON test vectors in `packages/test-vectors` run against the TS code and against the Swift port. This keeps the web, iOS and Android results identical.
- **Email goes through Resend.** The Worker calls the Resend REST API with `fetch` (no Node-only SDK). The API key is a wrangler secret (`RESEND_API_KEY`), and the sender is `EMAIL_FROM`. An `EmailTransport` interface has two implementations: `resend` for staging and production, and `console` for local dev and tests. Templates are React Email components, rendered to HTML and plain text. The Resend free plan allows 3,000 emails a month and 100 a day. Above that, a host needs Resend Pro ($20/month for 50,000).
- **Sync:** each write creates a change row. Clients pull `/api/sync?since=cursor`. A Durable Object WebSocket per group sends a "changed" ping, so other devices update in about 1 second. Offline clients queue writes in an outbox, and the server applies them in order. A write that conflicts with a newer version gets a clear error message.

## Repo layout
```
apps/web        React 19, Vite, TypeScript, TanStack Router + Query, Tailwind, i18next
apps/api        Hono Worker, Drizzle ORM (D1), wrangler config
apps/ios        SwiftUI app (XcodeGen project.yml; the .xcodeproj file is generated)
packages/core   splits, balances, simplify-debts, currency, recurrence, CSV
packages/test-vectors  shared JSON cases
packages/brand  name / colors / ids
docs/           feature-parity.md, self-hosting.md, architecture.md
```

## Feature parity checklist (the full scope)
In M0, I will write `docs/feature-parity.md` from a live walk-through of Splitwise. Each row links to a test. The list below is the starting point:

- **Accounts:** profile, avatar, default currency, time zone, language, notification preferences (email/push for each event), data export, account deletion.
- **Friends:** add by email/phone/contacts, invite email, placeholder users for people who are not signed up (the person claims the account at sign-up), friend balances, remove a friend (only when settled up).
- **Groups:** types (home, trip, couple, other), cover image, members, invite link, leave/remove (only when settled up), simplify-debts switch, whiteboard notes, delete. Non-group expenses also have their own bucket.
- **Expenses:** description, amount, currency, date, category (the Splitwise category tree), notes, receipt photo, one or more payers. Split types: equally (on a subset of people), exact amounts, percentages, shares, adjustments and itemized. Repeat: weekly, fortnightly, monthly or yearly. Also comments, edit history, and delete with restore.
- **Settle up:** record a payment, suggested payments, payment deep links (Venmo, PayPal.me, Cash App, Revolut, UPI, Monzo) and reminder emails.
- **Balances:** total / you owe / you are owed, per friend and per group, multi-currency.
- **Activity feed** with unread state.
- **Splitwise Pro features, free here:** unlimited expenses, no ads, manual itemization and receipt claiming, currency conversion (balances shown in your default currency, and conversion of a single expense), charts and graphs (by category, by month, by group, your share against what you paid), search, default split settings for each group, a JSON backup with restore, and transaction import.
- **OpenSplit Pro (or own key):** AI receipt reading and AI item assignment. See "Receipt split and OpenSplit Pro".
- **Other:** dark mode, 7+ languages (the first build ships English, with strings in catalogs), 100+ ISO 4217 currencies, offline mode.

### Limits we cannot copy without cost
- **Bank sync:** Splitwise uses Plaid, which charges for each connection. I will build CSV/OFX/QFX file import with a review screen ("split this transaction with..."). A `TransactionSource` adapter interface lets a host plug in Plaid or SimpleFIN later.
- **Splitwise Pay / Splitwise Card:** these need a money-transmitter license. The deep links above replace them.

## UX improvements (where we can do better)
- A live split preview on the add-expense screen. It shows each person's share as you type, and a "remaining to assign" bar for exact, percentage and share splits.
- Quick add in one line: "Dinner 84.20 with Sam and Ana" fills the form. On web, Cmd-K opens quick add and search.
- Undo toasts in place of "Are you sure?" dialogs for deletes.
- Settle up shows the fewest payments, and each payment opens the correct payment app with the amount filled in.
- Real-time updates between devices. The whole app is keyboard accessible, with screen-reader labels and support for large text sizes on iOS.
- The web app installs as a PWA. On iOS: a balance widget, Sign in with Apple, passkeys, and a VisionKit receipt camera.

## Money rules (test-vector driven)
- Each currency uses its ISO exponent (JPY 0, USD 2, KWD 3).
- If a split leaves extra minor units, the largest remainder gets them first. Ties go by member order. The result is deterministic, so all platforms agree.
- Simplify debts runs per currency. Each step pairs the largest debtor with the largest creditor. This is the same practical algorithm as Splitwise.
- Converted totals use the stored rate for that date and show "approx." text. The original amounts never change.

## Data model (D1, short form)
`users`, `identities` (apple/google subject), `passkeys` (credential id, public key, sign count, transports), `sessions`, `email_codes` (hashed, short-lived, for passkey confirmation only), `friendships`, `groups`, `group_members`, `expenses` (a payment is an expense with `is_payment` set), `expense_shares` (paid/owed per user), `expense_items` (itemization), `comments`, `activities` + `activity_reads`, `changes` (sync feed), `invites`, `push_tokens`, `notification_prefs`, `fx_rates`, `import_batches`, `receipts` (image key, parsed JSON, status), `receipt_items`, `receipt_claims` (item, user, share), `entitlements` (user, source app_store/play/stripe, external id, status, expires_at), `group_sponsors` (group, Pro user, on/off, monthly cap), `ai_usage` (user charged, scanner, group, kind, model, tokens, cost), `user_ai_keys` (provider, encrypted key).

Every API query checks group or friendship membership in one shared guard. Tests cover access by non-members.

## Accounts and services setup (computer use, before the research step)
I do the clicks on your computer. You type passwords, 2FA codes and card details, and you confirm each payment before I click buy.

1. **Cloudflare:** sign in or create the account. Register `opensplit.io` with Cloudflare Registrar, so DNS, Workers and the domain are in one account. I show you the price before checkout.
2. **Resend:** create the account, add `opensplit.io` as a sending domain, add its DNS records (SPF, DKIM, MX for bounces) in Cloudflare, and wait for "Verified". Create an API key that can only send.
3. **Google:** create a Google Cloud project "OpenSplit". Set the OAuth consent screen (name, logo later, support email, `opensplit.io` as an authorized domain, scopes `openid email profile`). Create two OAuth clients:
   - Web: redirect URIs `https://opensplit.io/api/auth/google/callback` and `http://127.0.0.1:5173/api/auth/google/callback`.
   - iOS: bundle id `io.opensplit.app`.
4. **Apple:** in the Apple Developer account, create:
   - the App ID `io.opensplit.app` with Sign in with Apple, Push Notifications, Associated Domains and App Groups (`group.io.opensplit.app`);
   - the Services ID `io.opensplit.web` for web sign-in, with domain `opensplit.io` and return URL `https://opensplit.io/api/auth/apple/callback`;
   - one key for Sign in with Apple and one for APNs.

**Secrets:** the Resend API key, the Google client secret and the Apple `.p8` keys go directly into the gitignored `apps/api/.dev.vars`. Later, they also go into `wrangler secret put`. I do not write them in the chat or in a commit. Public values (client ids, Team ID, Key IDs) go into `wrangler.jsonc` vars.

**Things that are slow or that only you can do:**
- An Apple Developer Program enrollment ($99/year) can take up to 48 hours for Apple to approve. Apple can also ask for an ID check in the Apple Developer app on your iPhone.
- Resend domain verification waits for DNS. On Cloudflare this is usually some minutes.
- The Google consent screen can be used at once in "Testing" mode. "In production" for the basic scopes does not need a Google review, but brand verification can take some days.

## Research step (needs your Desktop grant)
For M0, I will ask for computer use. Then I will open splitwise.com in your browser, already signed in, and screenshot every screen and flow. I will only look and read. Before I add any test data to your Splitwise account, I will ask you first. The screenshots go in the scratch folder, not in the repo, because they are Splitwise's copyrighted UI. Only the written parity checklist goes in the repo. The iOS simulator check comes in M5.

## What you need to provide
The setup section above creates most of this with you. You pay for or approve:
- The `opensplit.io` registration through Cloudflare Registrar (at cost). The passkey RP ID is `opensplit.io`.
- Possibly the Workers Paid plan ($5/month). With no password hashing, the free plan may be enough. We check the real CPU and request numbers in M4 before we decide.
- Resend on the free plan (3,000 emails/month, 100/day) to start.
- The Apple Developer Program ($99/year), if you do not have it already.
- A GitHub repo for the open-source release (the org `opensplit-io` exists).
- For M3: an AI key for hosted scanning (Anthropic, or a Bridge project key during development).
- For M6 billing: the Paid Apps Agreement, tax and bank details in App Store Connect; a Google Play merchant account; a Stripe account. Only you can sign these.

None of these are needed for local dev. Locally, the build uses wrangler dev with local D1/R2, and it writes emails to the console log.

## Milestones
- **M0 Setup and research:** git init, pnpm workspace, MIT LICENSE, README, brand config, then the accounts setup (domain, Resend, Google, Apple), then the Splitwise walk-through that produces `docs/feature-parity.md`.
- **M1 Core + API:** `packages/core` with test vectors, the D1 schema and migrations, all five auth methods, and CRUD for friends, groups, expenses, payments, comments and activity, plus sync. Vitest runs on `@cloudflare/vitest-pool-workers`.
- **M2 Web parity (Splitwise's free features):** all screens, the UX improvements, i18n structure, dark mode, and Playwright end-to-end tests for the main flows.
- **M3 Pro features, free, plus receipt split:** the receipt split flow (live claiming, shared items, paint mode, review), AI receipt reading and AI assignment through the `AiProvider` interface with your own key and a quota check that already reads `entitlements` and `group_sponsors` (Pro can be granted by hand until M6), the receipt eval set, itemization, the FX cron and conversion, charts, search (SQLite FTS5 in D1), default splits, the JSON backup and restore, file import, recurring-expense cron, email and push notifications, and a web offline outbox.
- **M4 Deploy:** staging on `workers.dev` and production on your domain, a GitHub Actions CI (lint, typecheck, tests, deploy) and `docs/self-hosting.md`.
- **M5 iOS:** a SwiftUI app with the same features. It includes a Swift port of `core` that passes the same vectors, SwiftData offline cache and outbox, native Apple and passkey sign-in, Google sign-in through ASWebAuthenticationSession, VisionKit receipt capture, APNs and a widget. You and I then validate it together on the simulator.
- **M6 Billing and Pro:** StoreKit 2 on iOS, Stripe on web, Google Play Billing on the server side (ready for Android), store notifications and webhooks into `entitlements`, sponsor settings, usage and quota screens, Terms and Privacy pages, App Store review of the subscription.
- **M7 Android:** a separate plan after iOS is validated and billing works.

## Verification
- The core vectors pass in Vitest and in XCTest.
- API tests cover auth, permissions, sync and offline conflicts.
- Playwright covers the main flows: sign up, add friend, create group, add each split type, scan a receipt, claim items from two browsers at once, settle up, convert currency, export and restore.
- Quota tests: a non-Pro scan in a sponsored group charges the sponsor; a scan with no Pro and no key is refused; a reconcile retry does not charge twice.
- The receipt eval set reports item and total accuracy for each model before the default is chosen.
- Billing tests (M6): sandbox purchases on each platform create, renew, cancel and expire `entitlements` correctly.
- Each row of `docs/feature-parity.md` is checked against the Splitwise screenshots before a milestone closes.

## Todos

- [ ] M0: git init, pnpm workspace (apps/web, apps/api, apps/ios, packages/core, packages/test-vectors, packages/brand), MIT LICENSE, README, .gitignore, packages/brand/brand.json with NAME_PLACEHOLDER, .bridge/servers.json (dev, port 5173, strictPort, host 127.0.0.1)
- [ ] M0: Accounts setup by computer use - register opensplit.io on Cloudflare Registrar; Resend account, domain verified, send-only API key; Google Cloud project, consent screen, web + iOS OAuth clients; Apple App ID, Services ID, Sign in with Apple key, APNs key. Secrets only in gitignored apps/api/.dev.vars
- [ ] M0: Ask for Desktop access; walk splitwise.com (read-only, ask before adding test data); save screenshots to scratch folder; write docs/feature-parity.md with every screen, field, split type, setting and Pro feature
- [ ] M1: packages/core - currency table (ISO 4217 exponents), integer money, split engines (equal/subset, exact, percent, shares, adjustment, itemized), multi-payer, balances, simplify-debts per currency, recurrence dates, CSV; packages/test-vectors JSON + Vitest runner
- [ ] M1: apps/api Hono Worker + Drizzle D1 schema and migrations for all tables listed in the plan; shared membership guard
- [ ] M1: Auth - Sign in with Apple, Google OAuth, passkeys (@simplewebauthn/server) with email-code confirmation for new passkeys and recovery only (no password storage, no email-only login); AASA file for webcredentials; schema test that rejects any password column; cookie sessions for web, bearer tokens for iOS; Turnstile on the send-code form; EmailTransport interface with Resend (fetch to api.resend.com) and console implementations
- [ ] M1: API for users, friends (placeholder users + claim), groups, invites, expenses, payments, comments, activity, edit history, delete/restore, sync feed with cursor; Durable Object per group for live pings; vitest-pool-workers tests incl. non-member access
- [ ] M2: apps/web with Vite + @cloudflare/vite-plugin, TanStack Router/Query, Tailwind, i18next, dark mode, auth screens, dashboard (total, owe, owed), friend and group pages, activity feed
- [ ] M2: Add/edit expense with all split types, multi-payer, live split preview and remaining bar, categories, notes, receipt attach, repeat; one-line quick add and Cmd-K; undo toasts
- [ ] M2: Settle up with suggested payments and payment deep links, reminders, group settings (simplify debts, whiteboard, members, leave/delete rules), account settings and notification prefs, CSV export, PWA manifest
- [ ] M2: Playwright e2e for core flows; check against feature-parity.md
- [ ] M3: Receipt split - R2 upload, AiProvider (Anthropic + OpenAI-compatible), Sonnet 5.5 default with Opus 5.5 retry on reconcile failure, zod-validated JSON, review screen, live claiming via Durable Object + share link/QR, shared items, paint mode, assign-in-words, "split the rest evenly"
- [ ] M3: Pro gating without payments - entitlements, group_sponsors, ai_usage, user_ai_keys (encrypted); quota check charging the sponsor; own-key path; manual Pro grant for testing; receipt eval set and model report
- [ ] M3: Daily cron fetches Frankfurter rates into fx_rates; convert balances to default currency; convert single expense currency
- [ ] M3: Charts (category, month, group, share vs paid), FTS5 search across expenses/comments/notes, default split settings per group
- [ ] M3: JSON backup and restore, CSV/OFX/QFX transaction import with review, TransactionSource adapter interface
- [ ] M3: Cron for recurring expenses and digest emails, React Email templates sent through Resend, notification fan-out, web offline outbox (IndexedDB)
- [ ] M4: wrangler envs (staging workers.dev, prod custom domain), D1/R2/DO/AI bindings, RESEND_API_KEY secret and EMAIL_FROM var per env, GitHub Actions CI (lint, typecheck, tests, deploy), docs/self-hosting.md, docs/architecture.md, CONTRIBUTING.md
- [ ] M5: apps/ios XcodeGen project; Swift package MoneyCore ported from packages/core passing shared test vectors in XCTest; brand constants generated from brand.json
- [ ] M5: SwiftUI screens matching web parity; SwiftData cache + outbox sync; Sign in with Apple, passkeys (with email-code confirmation), Google via ASWebAuthenticationSession; VisionKit receipt capture; APNs registration; balance widget
- [ ] M5: Validate on iOS simulator with the user (Desktop access); fix gaps against feature-parity.md; prepare TestFlight notes.
- [ ] M6: Billing - StoreKit 2 subscription + App Store Server API/Notifications v2; Stripe Checkout, webhooks, customer portal; Play Billing server verification + RTDN endpoint; all into entitlements; sponsor and quota settings UI; Terms and Privacy pages; sandbox tests per platform
- [ ] M7: Android (Jetpack Compose) as a separate plan, after iOS is validated and billing works
