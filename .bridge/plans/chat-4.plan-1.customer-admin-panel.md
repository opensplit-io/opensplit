# Customer admin panel

A new private Admin page in the web app lists every customer with their top-ups, credit spend, AI cost and credit balance in one sortable table. From the same table you can give a helpful user a free $20 credit pack (100 receipts). Only email addresses on a private server-side list (dpastusek@gmail.com) can open the page.

_Size: M · Areas: Backend, API, Frontend, Tests, Docs · Risk: medium (A fault in the new admin check would let any signed-in user read every customer's email and grant free credits.)_

**What changes**

- Admin page with a sortable, searchable table of all customers and their credits
- One-click "Give free pack" adds a $20 pack (100 credits), with a confirm step and no double grants
- Only your account sees the page; for everyone else it does not exist
- Customers see the free pack in their own credit history

# Customer admin panel

## Decisions
- **Who is admin:** a comma-separated `ADMIN_EMAILS` setting, never committed. Production and staging use `wrangler secret put`. Local dev uses the gitignored `apps/api/.dev.vars`. A user is admin when their verified, non-deleted account email is in the list. If the setting is empty, nobody is admin.
- **Non-admins get `404 not_found`** on every admin endpoint, so the panel does not show that it exists. Requests without a session get 401, as now.
- **No database migration.** All numbers come from `credit_ledger`, `ai_usage` and `users`. A free pack is a `credit_ledger` row with `reason: 'grant'` and `source: 'manual'`, and `externalId: 'admin:<adminUserId>'` records who gave it.
- **"Paid" in dollars** is (packs bought - packs refunded) x $20. The ledger does not store prices, so this is the list price, before store fees and local prices.

## API ([apps/api](apps/api))
1. [apps/api/src/env.ts](apps/api/src/env.ts): add `ADMIN_EMAILS?: string` with a doc comment.
2. New `apps/api/src/lib/admin.ts`:
   - `adminEmails(env)` parses, trims and lowercases the list.
   - `isAdmin(env, user)` checks `email && emailVerified && !deletedAt` and membership in the list.
   - The `requireAdmin` middleware runs the `requireUser` checks (including the CSRF origin check), loads the user, and throws 404 `not_found` when the user is not an admin.
3. [apps/api/src/billing/credits.ts](apps/api/src/billing/credits.ts): add `grantFreePack(db, { userId, adminId, requestId })`.
   - It writes `delta: PACK_CREDITS`, `reason: 'grant'`, `source: 'manual'`, `externalId: 'admin:<adminId>'` and `key: 'grant:admin:<requestId>'`.
   - The unique key means a double click or a retry grants only once.
4. New `apps/api/src/routes/admin.ts`, mounted at `/admin` in [apps/api/src/index.ts](apps/api/src/index.ts):
   - `GET /api/admin/customers` returns one row for each real user (`isPlaceholder = false`, `deletedAt IS NULL`): `id, name, email, createdAt, topUps, refunds, paidCents, freePacks, freeCredits, creditsUsed, aiCostMicros, balance, lastTopUpAt`.
     - The ledger numbers come from one `GROUP BY user_id` query with conditional sums. AI cost comes from one `GROUP BY charged_user_id` query on `ai_usage`. Users come from one query. The rows are merged in JS.
     - `balance` adds `WELCOME_CREDITS` when the user has no welcome row yet, because that grant is lazy. The number then matches what the user sees.
     - The response also includes totals (customers, paid, AI cost, outstanding credits) and the pack info (`PACK_CREDITS`, `PACK_PRICE_LABEL`).
   - `POST /api/admin/customers/:userId/free-pack` takes the body `{ requestId: uuid }` and validates it with zod through `jsonBody`.
     - It returns 404 when the user does not exist, is a placeholder or is deleted.
     - It returns `{ granted: boolean, balance }`.
5. [apps/api/src/routes/sync.ts](apps/api/src/routes/sync.ts): `GET /api/me` adds `isAdmin: isAdmin(c.env, user)`. The iOS and Android decoders ignore unknown keys (Android sets `ignoreUnknownKeys = true`), so the apps are not affected.

## Web ([apps/web](apps/web))
1. [apps/web/src/lib/types.ts](apps/web/src/lib/types.ts): add `isAdmin?: boolean` to `Me` and add the `AdminCustomer` and `AdminCustomers` types.
2. [apps/web/src/lib/query.ts](apps/web/src/lib/query.ts): add `useAdminCustomers()`.
3. New `apps/web/src/lib/admin-sort.ts`: a pure `sortCustomers(rows, key, dir)` function. Sorting is stable, empty values go last, and names sort case-insensitively. The function has unit tests.
4. New `apps/web/src/pages/admin.tsx` (`AdminPage`), lazy-loaded at `/admin` under the app layout in [apps/web/src/router.tsx](apps/web/src/router.tsx):
   - If `me.isAdmin` is false, the page shows `NotFoundPage`.
   - **Totals row:** customers, paid, AI cost and outstanding credits.
   - **Search box:** filters by name or email.
   - **Table** with these columns: Customer (name and email), Joined, Top-ups, Paid, Free packs, Credits used, AI cost, Balance, and an action column.
   - Every header is a button that toggles ascending and descending sort, with `aria-sort` and a chevron icon. The default sort is Joined, newest first.
   - The action is **Give free pack**. It opens a `Dialog`: "Give {name} a free $20 pack (100 receipts)?" When you confirm, it posts with a `crypto.randomUUID()` request id, shows a toast, and refetches the table.
   - The page uses the `ui.tsx` primitives, sends all text through `t()`, and uses `tabular-nums` for numbers.
5. [apps/web/src/components/layout.tsx](apps/web/src/components/layout.tsx):
   - Widen `main` to `max-w-6xl` on `/admin`, because the default `max-w-3xl` is too narrow for the table.
   - Add an "Admin" item to the profile menu when `me.isAdmin`.
6. [apps/web/src/pages/settings.tsx](apps/web/src/pages/settings.tsx): show `grant` rows in the credit history as "Free credits", so a user who gets a pack understands why their balance went up.

## Tests
- New `apps/api/test/admin.test.ts`. The tests pass `env: { ADMIN_EMAILS }` through `call()`. They check these cases:
  - No session gets 401. A signed-in non-admin gets 404 on both endpoints. If `ADMIN_EMAILS` is unset, nobody is admin.
  - The admin list shows correct aggregates for a user with a purchase, a refund, a receipt charge, an `ai_usage` row and no welcome row yet. Placeholders and deleted users are not in the list.
  - A free pack adds 100 credits. The same `requestId` twice grants only once. An unknown user id gets 404.
  - `GET /api/me` returns `isAdmin` true for the admin and false for other users.
- New `apps/web/src/lib/admin-sort.test.ts`.
- Run `pnpm typecheck` and `pnpm test`.

## Config and docs
- `apps/api/.dev.vars.example`: add a commented `# ADMIN_EMAILS=you@example.com` line.
- Local: if `apps/api/.dev.vars` is gitignored and has no `ADMIN_EMAILS` line, append `ADMIN_EMAILS=dpastusek@gmail.com` to it. Do not read the file's other contents.
- [docs/billing.md](docs/billing.md) and [docs/self-hosting.md](docs/self-hosting.md): describe the admin panel and the setting. For each deployed environment, run:
  - `cd apps/api && pnpm exec wrangler secret put ADMIN_EMAILS --env production`
  - `cd apps/api && pnpm exec wrangler secret put ADMIN_EMAILS --env staging`
  - Enter `dpastusek@gmail.com` at each prompt.

## How you log in to test
Start the `web` dev server from the Dev servers tab and open `http://localhost:5173`. Sign in with Google as dpastusek@gmail.com, or use the dev sign-in with that email. Then open the profile menu and select **Admin**, or go to `/admin`. The account email must be verified. Google sign-in and dev sign-in both mark it as verified.

## Overlap with work in progress
The "Free open-source Splitwise" build (still open, waiting on iOS validation) claims `index.ts`, `env.ts`, `credits.ts`, `router.tsx`, `layout.tsx`, `query.ts` and `types.ts`. All changes here only add to those files. Bridge may queue this plan behind that build when you approve it.

## Todos

- [ ] Add ADMIN_EMAILS to apps/api/src/env.ts; create apps/api/src/lib/admin.ts with adminEmails, isAdmin, requireAdmin (requireUser checks + 404 for non-admins)
- [ ] Add grantFreePack(db, {userId, adminId, requestId}) to apps/api/src/billing/credits.ts (delta PACK_CREDITS, reason grant, source manual, externalId admin:<id>, key grant:admin:<requestId>)
- [ ] Create apps/api/src/routes/admin.ts: GET /customers (grouped ledger + ai_usage aggregates, lazy welcome adjustment, totals) and POST /customers/:userId/free-pack; mount at /admin in apps/api/src/index.ts
- [ ] Return isAdmin from GET /api/me in apps/api/src/routes/sync.ts
- [ ] Write apps/api/test/admin.test.ts covering 401/404 gating, aggregates, idempotent grant, unknown user, me.isAdmin
- [ ] Add Me.isAdmin and AdminCustomer types in apps/web/src/lib/types.ts, useAdminCustomers in query.ts, sortCustomers in apps/web/src/lib/admin-sort.ts with admin-sort.test.ts
- [ ] Build apps/web/src/pages/admin.tsx (totals, search, sortable table with aria-sort, Give free pack confirm dialog + toast); add lazy /admin route in router.tsx
- [ ] layout.tsx: max-w-6xl main on /admin, Admin item in profile menu when me.isAdmin; settings.tsx: show grant rows as Free credits
- [ ] Add commented ADMIN_EMAILS to apps/api/.dev.vars.example; append ADMIN_EMAILS=dpastusek@gmail.com to gitignored apps/api/.dev.vars if absent (without reading it); document in docs/billing.md and docs/self-hosting.md with wrangler secret put commands
- [ ] Run pnpm typecheck and pnpm test; fix failures
