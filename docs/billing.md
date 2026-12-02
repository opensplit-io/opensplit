# Billing (receipt credits)

Everything in OpenSplit is free except AI receipt reading, which is the one
thing that costs real money for every use. That part runs on **receipt
credits**:

- One credit reads one receipt. Reading the same receipt again, the stronger
  model's retry, and "assign in words" on that receipt are free. A credit is
  spent only when the reading works (not on "this is not a receipt").
- Every account starts with **3 free credits** (`WELCOME_CREDITS`).
- After that, credits come in **one pack: 100 receipt scans for $20, paid once**.
  No subscription, nothing renews, credits do not expire.
- Someone can share their credits with a group. It is **off by default**, per
  group, with an optional monthly cap (`PUT /api/ai/sponsor/:groupId`).
- Typing items is always free, and so is AI with your own Anthropic or OpenAI
  key. A self-hosted server can open its key to everyone (`AI_OPEN_TO_ALL`).

The money pays the AI bill (and the Apple and Google developer fees, and the
domain), so OpenSplit can keep being built in the open.

The code is done for all three stores. **None of them is set up yet.** Each
store needs an account, agreements, tax and bank details, and a product. Only
the owner of the accounts can do this. Until then the server answers
`503 billing_unavailable`, and credits can still be added by hand in local dev
(`POST /api/dev/credits` with `{"credits": 100}`).

## Cost and the pack size

A receipt costs roughly $0.06 today (Sonnet, plus an Opus retry on about 15%
of receipts). The planned agent loop (look up the menu on the web, give items
their real names) adds roughly $0.05 to $0.25 depending on the model.

After a 30% store fee, $20 leaves $14, or $0.14 per receipt at 100 per pack.
That covers today's reading with a wide margin. Before the agent loop ships,
check its real cost per receipt and keep it under that number (cheaper models
for the lookup, a hard cost limit per receipt), or change `PACK_CREDITS`.
Apple's and Google's small-business programs take 15% instead of 30%.

The numbers live in one place: `apps/api/src/billing/products.ts`
(`PACK_CREDITS`, `PACK_PRICE_LABEL`, `WELCOME_CREDITS`). The stores' own
prices are set in each store's console.

## How it works

`credit_ledger` is the single truth. Every change to someone's balance is one
row (`welcome`, `purchase`, `refund`, `receipt`, `grant`), and the balance is
the sum. Each row has a unique `key`, so a store notification that arrives
twice, or a purchase the app reports again, never counts twice:

| Event | Key | Delta |
|---|---|---|
| Welcome credits | `welcome:<userId>` | +3 |
| A pack bought | `purchase:<store>:<id>` | +100 |
| That pack refunded | `refund:<store>:<id>` | −100 (the balance can go below zero) |
| A receipt read with credits | `receipt:<receiptId>` | −1, charged to the scanner or a sharer |
| A free pack from the admin panel | `grant:admin:<requestId>` | +100, `source: manual`, `external_id: admin:<adminUserId>` |

`resolveAi()` (`apps/api/src/ai/access.ts`) decides who pays: own key, then
an open server, then a receipt that was already paid for, then the scanner's
credits, then a group member who shares theirs.

| Store | Product | Buy | Refunds | Code |
|---|---|---|---|---|
| App Store (iOS) | consumable `io.opensplit.app.receipts100` | StoreKit 2 with `appAccountToken` = the user's UUID from `GET /api/billing`. The app posts the signed transaction to `POST /api/billing/apple/transaction`, and finishes it only after the server has it. | App Store Server Notifications V2 (`REFUND`, `REVOKE`) → `POST /api/billing/apple/notifications` | `src/billing/apple.ts`, `apps/ios/OpenSplit/Core/CreditStore.swift` |
| Google Play (Android) | one-time (consumable) product `receipts_100` | Play Billing with the same UUID as the obfuscated account id; the app posts the purchase token to `POST /api/billing/play/purchase`. The server checks it with the Play Developer API and consumes it. | Real-time Developer Notifications (`voidedPurchaseNotification`) → `POST /api/billing/play/notifications?token=…` | `src/billing/google.ts`, `apps/android/.../core/CreditStore.kt` |
| Web | a one-time $20 Stripe price | Stripe Checkout in `payment` mode (`POST /api/billing/stripe/checkout`) | `charge.refunded` (full refunds only) → `POST /api/billing/stripe/webhook` | `src/billing/stripe.ts` |

Safety:

- App Store JWS are checked against a **pinned Apple Root CA - G3**, the
  certificate chain, the dates, Apple's marker OIDs, and the ES256 signature
  (src/billing/x509.ts, no libraries).
- A purchase made for one account cannot be claimed by another
  (`409 purchase_other_account`).
- Stripe webhooks are checked with HMAC-SHA256 and refused after 5 minutes,
  and the server reads the Checkout session back from Stripe before it adds
  credits.
- Google Play purchases are always confirmed with the Play Developer API;
  the app's word is never trusted.
- A pack that was paid for but never reached the server is sent again: iOS
  keeps the transaction unfinished, and Android keeps the purchase unconsumed,
  until the server has it.

## Admin panel

`/admin` in the web app lists every customer (not placeholders, not deleted
accounts) with their top-ups, refunds, what they paid at the $20 list price,
free packs, receipts used, the AI cost charged to them (`ai_usage.cost_micros`)
and the credits they have left. Every column sorts, and a search box filters by
name or email. **Give pack** adds a free 100-credit pack; the person sees it as
"Free credits" in Settings.

Only verified accounts whose email is in `ADMIN_EMAILS` (comma-separated) can
open it. Anyone else gets a "not found" page, and the API
(`GET /api/admin/customers`, `POST /api/admin/customers/:userId/free-pack`)
answers 404. The list of emails is a secret, so it stays out of the public
repository:

```sh
cd apps/api
pnpm exec wrangler secret put ADMIN_EMAILS --env production
pnpm exec wrangler secret put ADMIN_EMAILS --env staging
```

Locally, put `ADMIN_EMAILS=you@example.com` in `apps/api/.dev.vars` and restart
the dev server. The admin entry then shows in the profile menu.

## To launch: App Store

1. App Store Connect → Agreements, Tax, and Banking: accept the **Paid Apps
   Agreement** and add tax and bank details.
2. Create the app record for `io.opensplit.app` if it does not exist.
3. In-App Purchases → new **Consumable**:
   - Product ID: `io.opensplit.app.receipts100` (must match exactly)
   - Reference name "Receipt credits (100)", price $19.99 or $20 (choose the
     price point closest to $20 in each storefront)
   - Display name "100 receipt credits", a description, and a review
     screenshot of the Account tab.
4. App Information → App Store Server Notifications, **Version 2**, both
   production and sandbox URL: `https://opensplit.io/api/billing/apple/notifications`
5. Test with a Sandbox tester account on a TestFlight build. App Review also
   buys in the sandbox against the production server; the server accepts that
   on purpose.
6. Locally, Xcode's StoreKit testing uses `apps/ios/OpenSplit/OpenSplit.storekit`
   (already set in the scheme). Those purchases are signed by Xcode, not Apple:
   to let a local server accept them, export Xcode's StoreKit certificate
   (Editor → Save Public Certificate, with the .storekit file open) and set its
   base64 DER as `APPLE_EXTRA_ROOT_CA_B64` in `apps/api/.dev.vars`. A deployed
   server ignores that setting.

Apple's US rules on linking from the app to web checkout have changed several
times (court rulings in 2025 and 2026). The app does **not** link to Stripe
today; it sells only through StoreKit. Check the current rules before you add a
web link to the iOS app.

## To launch: Stripe (web)

1. Create a Stripe account, finish activation (business details, bank).
2. Product "100 receipt credits" with a **one-time** price of $20.00 → copy the
   price id (`price_…`).
3. Developers → Webhooks → endpoint `https://opensplit.io/api/billing/stripe/webhook`
   with events `checkout.session.completed`,
   `checkout.session.async_payment_succeeded` and `charge.refunded`.
4. Secrets (the owner copies them; never commit them):
   ```sh
   pnpm exec wrangler secret put STRIPE_SECRET_KEY --env production
   pnpm exec wrangler secret put STRIPE_WEBHOOK_SECRET --env production
   ```
   and add `"STRIPE_PRICE_ID": "price_…"` to the production `vars` in
   `apps/api/wrangler.jsonc` (a price id is not a secret).
5. Test first with test-mode keys on staging and card `4242 4242 4242 4242`.

## To launch: Google Play

1. Play Console: payments profile, the app `io.opensplit.app`, and a
   **one-time product** with product id `receipts_100` at $20 (Monetize →
   Products → In-app products).
2. Google Cloud: a service account with access to the app in Play Console
   (Users and permissions → "View financial data, orders, and cancellation
   survey responses" and "Manage orders and subscriptions"). Create a JSON key.
3. Pub/Sub: a topic for Real-time Developer Notifications, set in Play Console
   → Monetization setup (include voided purchase notifications), and a **push**
   subscription to
   `https://opensplit.io/api/billing/play/notifications?token=<random token>`.
4. Secrets: `GOOGLE_PLAY_SERVICE_ACCOUNT` (the whole JSON key) and
   `GOOGLE_PLAY_RTDN_TOKEN` (the random token from step 3).

## Account deletion

`DELETE /api/me` (Settings on the web, Account on iOS and Android) needs
settled balances. Nothing renews, so there is nothing to cancel. Unused credits
go with the account; all three apps say so before the person confirms.
