import type { LiveRoom } from './live/room';

/** Bindings and settings the Worker gets from wrangler.jsonc and secrets. */
export interface Env {
  DB: D1Database;
  /** Live update rooms (one Durable Object per user). */
  LIVE: DurableObjectNamespace<LiveRoom>;

  /** The web app origin, e.g. https://opensplit.io. Also the WebAuthn origin. */
  APP_ORIGIN: string;
  /** WebAuthn relying party id: the bare domain, e.g. opensplit.io. */
  RP_ID: string;
  RP_NAME: string;

  /** "resend" in staging and production, "console" in dev and tests. */
  EMAIL_TRANSPORT: 'resend' | 'console';
  EMAIL_FROM: string;
  RESEND_API_KEY?: string;

  APPLE_TEAM_ID: string;
  APPLE_SERVICES_ID: string;
  APPLE_BUNDLE_ID: string;
  APPLE_KEY_ID: string;
  APPLE_PRIVATE_KEY?: string;

  GOOGLE_CLIENT_ID: string;
  GOOGLE_IOS_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET?: string;

  /**
   * SHA-256 fingerprints of the Android app's signing certificates, as
   * "AB:CD:…" (32 bytes), comma-separated: the Play app signing key, and the
   * upload or debug key for test builds. They go into
   * /.well-known/assetlinks.json and make passkeys from the app valid. Not secret.
   */
  ANDROID_CERT_SHA256?: string;

  TURNSTILE_SECRET?: string;

  /**
   * The App Review login (src/auth/review.ts): one long random address and a
   * 6-digit code that sign in to a demo account without a passkey, for store
   * reviewers. Secrets. Unset means there is no review login.
   */
  REVIEW_EMAIL?: string;
  REVIEW_CODE?: string;

  /** Local dev only: follow the request's origin (tunnels, tailnet names). See lib/origin.ts. */
  DEV_TRUST_REQUEST_ORIGIN?: string;
  /** Local dev only: demo sign-in and sample data. Needs EMAIL_TRANSPORT=console as well. */
  DEV_TOOLS?: string;

  /** Receipt photos. */
  RECEIPTS: R2Bucket;

  /**
   * The operator's AI key (receipt scanning paid with receipt credits).
   * AI_PROVIDER is "anthropic" (default) or "openai" (any
   * OpenAI-compatible endpoint, with AI_BASE_URL).
   */
  AI_PROVIDER?: 'anthropic' | 'openai';
  AI_API_KEY?: string;
  AI_BASE_URL?: string;
  AI_MODEL?: string;
  AI_RETRY_MODEL?: string;
  /** Self-hosting: "true" lets everyone on this server scan with the server key, no credits needed. */
  AI_OPEN_TO_ALL?: string;
  /** Secret used to encrypt people's own AI keys (AES-GCM). Required to store own keys in production. */
  AI_KEY_SECRET?: string;
  /** Local dev only: a Bridge project key, used as an OpenAI-compatible operator key when AI_API_KEY is not set. */
  BRIDGE_API_KEY?: string;
  BRIDGE_BASE_URL?: string;

  // ---------------------------------------------------------------- billing (receipt credits)
  /** Stripe secret key (sk_live_… or sk_test_…). Without it, web checkout is off. */
  STRIPE_SECRET_KEY?: string;
  /** Stripe webhook signing secret (whsec_…). */
  STRIPE_WEBHOOK_SECRET?: string;
  /** The Stripe price id for the receipt pack: one-time, $20 (price_…). Not a secret. */
  STRIPE_PRICE_ID?: string;
  /** Google Play service account JSON (client_email, private_key). */
  GOOGLE_PLAY_SERVICE_ACCOUNT?: string;
  /** Shared token in the Pub/Sub push URL (?token=…) for Play notifications. */
  GOOGLE_PLAY_RTDN_TOKEN?: string;
  /** Local dev and tests only: one extra trusted root for App Store JWS (Xcode StoreKit testing). */
  APPLE_EXTRA_ROOT_CA_B64?: string;

  // ---------------------------------------------------------------- admin
  /**
   * Comma-separated emails of the operators who may open the admin panel
   * (/admin: every customer's credits, and free packs). A secret, so it is
   * not in the public repo: `wrangler secret put ADMIN_EMAILS`, and locally
   * apps/api/.dev.vars. Unset means nobody is an admin.
   */
  ADMIN_EMAILS?: string;
}
