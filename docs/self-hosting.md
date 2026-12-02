# Self-hosting OpenSplit

OpenSplit runs as one Cloudflare Worker: the API, the web app (static assets), a
D1 database, an R2 bucket for receipt photos, and a Durable Object for live
updates. The free Workers plan is enough for a household or a group of friends.

Nothing here is required for local development. `pnpm install && pnpm dev`
runs everything on your machine, with emails printed to the console.

## What you need

- A Cloudflare account, with your domain on Cloudflare DNS.
- Node 22 or later and pnpm 11.
- A [Resend](https://resend.com) account with your domain verified (sign-up
  codes and digest emails). The free plan sends 100 emails a day.
- Optional: an Anthropic or OpenAI API key, if you want AI receipt reading
  for everyone on your server.
- Optional: Google and Apple sign-in clients. Without them, people sign in
  with a passkey.

## 1. Create the resources

Run these once, from `apps/api`. They print an id or confirm a name.

```sh
pnpm exec wrangler login
pnpm exec wrangler d1 create opensplit-production
pnpm exec wrangler r2 bucket create opensplit-receipts
```

Copy the `database_id` that `d1 create` prints into
`env.production.d1_databases[0].database_id` in `apps/api/wrangler.jsonc`.

For a staging copy, repeat with `opensplit-staging` and
`opensplit-receipts-staging` and fill in `env.staging`.

## 2. Change the names to yours

In `apps/api/wrangler.jsonc`, in `env.production`:

| Key | Set it to |
| --- | --- |
| `routes[0].pattern` | your domain, for example `split.example.com` |
| `vars.APP_ORIGIN` | `https://split.example.com` |
| `vars.RP_ID` | `split.example.com` (passkeys are tied to this) |
| `vars.EMAIL_FROM` | a sender on your Resend domain |
| `vars.GOOGLE_*`, `vars.APPLE_*` | your own clients, or leave them; sign-in buttons only show when the secrets exist |

Change `RP_ID` before anyone signs up. Passkeys made for one domain do not work
on another.

## 3. Set the secrets

Secrets never go in a file in the repository. Set each one with Wrangler; it
asks for the value.

```sh
pnpm exec wrangler secret put RESEND_API_KEY --env production
pnpm exec wrangler secret put AI_KEY_SECRET --env production
pnpm exec wrangler secret put TURNSTILE_SECRET --env production
pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET --env production
pnpm exec wrangler secret put APPLE_PRIVATE_KEY --env production
pnpm exec wrangler secret put ADMIN_EMAILS --env production
```

| Secret | What it is |
| --- | --- |
| `RESEND_API_KEY` | Resend API key with sending access to your domain. Required. |
| `AI_KEY_SECRET` | Any long random string (`openssl rand -base64 32`). Encrypts the AI keys people save. Required to let people add their own key. Do not change it later, or saved keys stop working. |
| `TURNSTILE_SECRET` | Cloudflare Turnstile secret for the email-code form. Recommended against abuse. |
| `GOOGLE_CLIENT_SECRET` | Google OAuth web client secret. Optional. |
| `APPLE_PRIVATE_KEY` | The `.p8` Sign in with Apple key, as text. Optional. |
| `AI_API_KEY` | Your Anthropic (or OpenAI-compatible) key for receipt reading. Optional. |
| `ADMIN_EMAILS` | Comma-separated emails of the people who may open the admin panel (`/admin`: every customer's credits, and free packs). Their accounts need a verified email. Optional; empty means nobody. See [billing.md](billing.md#admin-panel). |

`wrangler.jsonc` lists the required ones under `secrets.required`, so a deploy
without them stops with a clear message.

### AI receipt reading on your server

Typing receipt items and splitting them is always free and needs no key. For
AI reading:

- **Everyone on your server, on your key:** set `AI_API_KEY` and add
  `"AI_OPEN_TO_ALL": "true"` to `vars`. Every scan is then billed to your key.
- **Receipt credits only:** set `AI_API_KEY` and leave `AI_OPEN_TO_ALL` out. The
  hosted opensplit.io works this way.
- **Nobody on your key:** leave `AI_API_KEY` empty. People can still add their
  own key in Settings.

For an OpenAI-compatible endpoint, also set `"AI_PROVIDER": "openai"`,
`AI_BASE_URL` and `AI_MODEL`.

## 4. Deploy

From the repository root:

```sh
pnpm install
cd apps/api && pnpm exec wrangler d1 migrations apply DB --remote --env production
cd ../web && CLOUDFLARE_ENV=production pnpm build && pnpm exec wrangler deploy
```

The build writes a ready-to-deploy Wrangler config for the chosen environment,
so `wrangler deploy` in `apps/web` deploys the API and the web app together.

The daily job (exchange rates, repeating expenses, digest emails) runs at
06:17 UTC from the cron trigger in `wrangler.jsonc`.

### Deploy from GitHub instead

`.github/workflows/ci.yml` has a manual **Deploy** job. Add the repository
secrets `CLOUDFLARE_API_TOKEN` (Workers Scripts, D1 and R2 edit, and DNS edit
for your zone) and `CLOUDFLARE_ACCOUNT_ID`, then run the workflow from the
Actions tab and pick `staging` or `production`. It runs the tests first.

## Backups

- **People:** Settings, *Your data*, *Download a backup* gives each person a
  JSON file of everything they can see. *Restore a backup* brings a group
  back as a new group.
- **The whole server:** `wrangler d1 export opensplit-production --remote
  --output backup.sql`. D1 also keeps 30 days of point-in-time history
  (`wrangler d1 time-travel`).

OpenSplit uses no SQLite virtual tables (search is plain `LIKE`), so a D1
export always imports again.

## Updating

Pull the new version, then repeat step 4. Migrations only add things; an
update never needs you to move data by hand.
