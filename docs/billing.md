# Billing (OpenSplit Pro)

Everything in OpenSplit is free except AI receipt reading. Pro costs $5 a
month, and one Pro member turns receipt reading on for their groups. The price
only covers running costs (AI calls, the Apple and Google developer fees, the
domain).

The code is done for all three stores. **None of them is set up yet.** Each
store needs an account, agreements, tax and bank details, and a product. Only
the owner of the accounts can do this. Until then the server answers
`503 billing_unavailable`, and Pro can still be given by hand in local dev
(`POST /api/dev/pro`).

## How it works

`entitlements` is the single truth for Pro, whatever store it came from.
`isPro()` (apps/api/src/ai/access.ts) reads it, so quotas and group sharing
work the same for every store.

| Store | Buy | Keep current | Code |
|---|---|---|---|
| App Store (iOS) | StoreKit 2 in the app, with `appAccountToken` = the user's UUID from `GET /api/billing`. The app posts the signed transaction to `POST /api/billing/apple/transaction`. | App Store Server Notifications V2 → `POST /api/billing/apple/notifications` | `src/billing/apple.ts`, `apps/ios/OpenSplit/Core/ProStore.swift` |
| Web | Stripe Checkout (`POST /api/billing/stripe/checkout`), customer portal to cancel | Stripe webhook → `POST /api/billing/stripe/webhook` | `src/billing/stripe.ts` |
| Google Play (Android, M7) | Play Billing in the app; the app posts the purchase token to `POST /api/billing/play/purchase` | Real-time Developer Notifications (Pub/Sub push) → `POST /api/billing/play/notifications?token=…` | `src/billing/google.ts` |

Safety:

- App Store JWS are checked against a **pinned Apple Root CA - G3**, the
  certificate chain, the dates, Apple's marker OIDs, and the ES256 signature
  (src/billing/x509.ts, no libraries).
- A purchase made for one account cannot be claimed by another
  (`409 purchase_other_account`).
- Stripe webhooks are checked with HMAC-SHA256 and refused after 5 minutes.
- Google Play purchases are always confirmed with the Play Developer API;
  the app's word is never trusted.
- A daily job marks lapsed subscriptions `expired` in case a store never sends
  the last notification. `isPro()` already ignores anything past its end date.

## To launch: App Store

1. App Store Connect → Agreements, Tax, and Banking: accept the **Paid Apps
   Agreement** and add tax and bank details.
2. Create the app record for `io.opensplit.app` if it does not exist.
3. Subscriptions → new group "OpenSplit Pro" → auto-renewable subscription:
   - Product ID: `io.opensplit.app.pro.monthly` (must match exactly)
   - Duration: 1 month, price: $4.99 (or the tier you choose)
   - Display name and description, and a review screenshot of the Account tab.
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
2. Product "OpenSplit Pro" with a monthly recurring price → copy the price id
   (`price_…`).
3. Settings → Billing → Customer portal: allow cancelling and updating the
   payment method.
4. Developers → Webhooks → endpoint `https://opensplit.io/api/billing/stripe/webhook`
   with events `checkout.session.completed`, `customer.subscription.created`,
   `customer.subscription.updated`, `customer.subscription.deleted`.
5. Secrets (the owner copies them; never commit them):
   ```sh
   pnpm exec wrangler secret put STRIPE_SECRET_KEY --env production
   pnpm exec wrangler secret put STRIPE_WEBHOOK_SECRET --env production
   ```
   and add `"STRIPE_PRICE_ID": "price_…"` to the production `vars` in
   `apps/api/wrangler.jsonc` (a price id is not a secret).
6. Test first with test-mode keys on staging and card `4242 4242 4242 4242`.

## To launch: Google Play (with M7)

1. Play Console: payments profile, the app `io.opensplit.app`, a subscription
   with product id `pro_monthly` and a monthly base plan.
2. Google Cloud: a service account with access to the app in Play Console
   (Users and permissions → "View financial data, orders, and cancellation
   survey responses" and "Manage orders and subscriptions"). Create a JSON key.
3. Pub/Sub: a topic for Real-time Developer Notifications, set in Play Console
   → Monetization setup, and a **push** subscription to
   `https://opensplit.io/api/billing/play/notifications?token=<random token>`.
4. Secrets: `GOOGLE_PLAY_SERVICE_ACCOUNT` (the whole JSON key) and
   `GOOGLE_PLAY_RTDN_TOKEN` (the random token from step 3).

## Account deletion

`DELETE /api/me` (Settings on the web, Account tab on iOS) needs settled
balances. Stripe subscriptions are cancelled at once. App Store and Google Play
subscriptions can only be cancelled by the person in their store account, so
both apps warn them first.
