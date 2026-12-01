/**
 * OpenSplit D1 schema (SQLite).
 *
 * Conventions:
 * - Ids are random text ids (`newId()`), except `changes.seq`.
 * - Money is an integer in the currency's minor unit (see @opensplit/core).
 * - Times are integer milliseconds since the epoch. Calendar days are "YYYY-MM-DD".
 * - Rows that users can delete have `deleted_at` (soft delete, so restore works).
 * - Rows that sync to clients have `version`, raised on every write.
 *
 * There is deliberately NO password column anywhere. OpenSplit signs people in
 * with Apple, Google and passkeys only. `test/schema.test.ts` fails if a column
 * name containing "password" is ever added.
 */
import { sql } from 'drizzle-orm';
import {
  blob,
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

const now = () => Date.now();
const createdAt = () => integer('created_at').notNull().$defaultFn(now);
const updatedAt = () => integer('updated_at').notNull().$defaultFn(now).$onUpdateFn(now);

// ---------------------------------------------------------------- accounts

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  /** Lowercased. Null for a placeholder person added by name only. */
  email: text('email').unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  name: text('name').notNull(),
  avatarKey: text('avatar_key'),
  defaultCurrency: text('default_currency').notNull().default('USD'),
  timeZone: text('time_zone').notNull().default('UTC'),
  locale: text('locale').notNull().default('en'),
  /** A person added by name or email who has not signed in yet. */
  isPlaceholder: integer('is_placeholder', { mode: 'boolean' }).notNull().default(false),
  /**
   * Where friends can pay this user (JSON: { venmo, paypal, cashapp, revolut,
   * upi, monzo }). Settle up turns these into payment app links.
   */
  paymentHandles: text('payment_handles'),
  /** "Recovery only with Apple or Google": turns off email-code passkey recovery. */
  emailRecoveryDisabled: integer('email_recovery_disabled', { mode: 'boolean' }).notNull().default(false),
  /** When the daily activity digest email last went out (so nothing is sent twice). */
  digestSentAt: integer('digest_sent_at'),
  /** The month ("YYYY-MM") the last monthly summary covered. */
  summarySentFor: text('summary_sent_for'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: integer('deleted_at'),
});

/** A Sign in with Apple or Google account linked to a user. */
export const identities = sqliteTable(
  'identities',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id),
    provider: text('provider', { enum: ['apple', 'google'] }).notNull(),
    /** The provider's stable `sub` claim. */
    subject: text('subject').notNull(),
    email: text('email'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('identities_provider_subject').on(t.provider, t.subject), index('identities_user').on(t.userId)],
);

/** A WebAuthn passkey. The id is the credential id (base64url). */
export const passkeys = sqliteTable(
  'passkeys',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id),
    publicKey: blob('public_key', { mode: 'buffer' }).notNull(),
    counter: integer('counter').notNull().default(0),
    /** JSON array of AuthenticatorTransport values. */
    transports: text('transports'),
    deviceType: text('device_type', { enum: ['singleDevice', 'multiDevice'] }),
    backedUp: integer('backed_up', { mode: 'boolean' }).notNull().default(false),
    /** A label the user can edit ("iPhone", "1Password"). */
    name: text('name'),
    createdAt: createdAt(),
    lastUsedAt: integer('last_used_at'),
  },
  (t) => [index('passkeys_user').on(t.userId)],
);

/** One WebAuthn ceremony in progress. Short-lived and single use (deleted when used). */
export const authChallenges = sqliteTable('auth_challenges', {
  id: text('id').primaryKey(),
  challenge: text('challenge').notNull(),
  purpose: text('purpose', { enum: ['register', 'authenticate'] }).notNull(),
  /**
   * How a registration was allowed: `email` (a confirmed email code: a new
   * account, a placeholder claim or a recovery) or `session` (a signed-in user
   * adding a passkey).
   */
  source: text('source', { enum: ['email', 'session'] }),
  /** An existing user the new passkey belongs to (recovery, placeholder, or signed in). */
  userId: text('user_id').references(() => users.id),
  /** The id a brand-new account will get. Also the WebAuthn user handle. */
  pendingUserId: text('pending_user_id'),
  /** The name a brand-new account (or a claimed placeholder) will get. */
  pendingName: text('pending_name'),
  /** The confirmed email for an email-sourced registration. */
  email: text('email'),
  expiresAt: integer('expires_at').notNull(),
  createdAt: createdAt(),
});

/** A web sign-in with Google or Apple in progress. The browser holds `id` in a cookie. */
export const oauthStates = sqliteTable('oauth_states', {
  id: text('id').primaryKey(),
  provider: text('provider', { enum: ['apple', 'google'] }).notNull(),
  nonce: text('nonce').notNull(),
  /** PKCE verifier (Google). */
  codeVerifier: text('code_verifier'),
  /**
   * The user who was signed in when the flow started: the flow links the
   * provider account to this user ("link Google" in settings). Null for sign-in.
   */
  linkUserId: text('link_user_id').references(() => users.id),
  /**
   * Apple only: the verified identity (JSON) from Apple's cross-site form POST.
   * Nothing is linked or signed in until the finish step, a top-level GET that
   * carries the browser's state cookie, so a flow cannot be finished in a
   * different browser from the one that started it.
   */
  result: text('result'),
  /** App path to return to after sign-in. */
  redirectTo: text('redirect_to').notNull().default('/'),
  expiresAt: integer('expires_at').notNull(),
  createdAt: createdAt(),
});

/**
 * A session. The id is the SHA-256 hash of the token, so a database leak does
 * not leak live sessions. Web uses a cookie; the apps send a bearer token.
 */
export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id),
    kind: text('kind', { enum: ['cookie', 'bearer'] }).notNull(),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
    lastSeenAt: integer('last_seen_at').notNull().$defaultFn(now),
    expiresAt: integer('expires_at').notNull(),
  },
  (t) => [index('sessions_user').on(t.userId)],
);

/**
 * A 6-digit email code. Used ONLY to confirm creating a passkey or to recover
 * one; a code alone never starts a session. Stored as a hash.
 */
export const emailCodes = sqliteTable(
  'email_codes',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    codeHash: text('code_hash').notNull(),
    purpose: text('purpose', { enum: ['passkey_register', 'passkey_recovery'] }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    ip: text('ip'),
    createdAt: createdAt(),
    expiresAt: integer('expires_at').notNull(),
    consumedAt: integer('consumed_at'),
  },
  (t) => [index('email_codes_email').on(t.email, t.createdAt), index('email_codes_ip').on(t.ip, t.createdAt)],
);

// ---------------------------------------------------------------- people

/** A friendship, stored once per pair with user_a < user_b. */
export const friendships = sqliteTable(
  'friendships',
  {
    userA: text('user_a').notNull().references(() => users.id),
    userB: text('user_b').notNull().references(() => users.id),
    createdAt: createdAt(),
    deletedAt: integer('deleted_at'),
  },
  (t) => [
    primaryKey({ columns: [t.userA, t.userB] }),
    index('friendships_b').on(t.userB),
    check('friendships_order', sql`${t.userA} < ${t.userB}`),
  ],
);

export const groups = sqliteTable('groups', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  type: text('type', { enum: ['home', 'trip', 'couple', 'other'] }).notNull().default('other'),
  simplifyDebts: integer('simplify_debts', { mode: 'boolean' }).notNull().default(true),
  whiteboard: text('whiteboard'),
  coverKey: text('cover_key'),
  defaultCurrency: text('default_currency'),
  /** Default split for new expenses (a SplitSpec template, JSON). */
  defaultSplit: text('default_split'),
  tripStart: text('trip_start'),
  tripEnd: text('trip_end'),
  createdBy: text('created_by').notNull().references(() => users.id),
  version: integer('version').notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: integer('deleted_at'),
});

export const groupMembers = sqliteTable(
  'group_members',
  {
    groupId: text('group_id').notNull().references(() => groups.id),
    userId: text('user_id').notNull().references(() => users.id),
    joinedAt: integer('joined_at').notNull().$defaultFn(now),
    /** Set when the member left or was removed. Past expenses keep them. */
    leftAt: integer('left_at'),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.userId] }), index('group_members_user').on(t.userId)],
);

export const invites = sqliteTable(
  'invites',
  {
    id: text('id').primaryKey(),
    /** SHA-256 of the invite token in the link. */
    tokenHash: text('token_hash').notNull().unique(),
    inviterId: text('inviter_id').notNull().references(() => users.id),
    groupId: text('group_id').references(() => groups.id),
    email: text('email'),
    /** The placeholder this invite lets someone claim. */
    placeholderUserId: text('placeholder_user_id').references(() => users.id),
    createdAt: createdAt(),
    expiresAt: integer('expires_at'),
    acceptedBy: text('accepted_by').references(() => users.id),
    acceptedAt: integer('accepted_at'),
    revokedAt: integer('revoked_at'),
  },
  (t) => [index('invites_group').on(t.groupId)],
);

// ---------------------------------------------------------------- money

export const expenses = sqliteTable(
  'expenses',
  {
    id: text('id').primaryKey(),
    /** Null for a non-group (friends-only) expense. */
    groupId: text('group_id').references(() => groups.id),
    description: text('description').notNull(),
    currency: text('currency').notNull(),
    /** Signed total in minor units (negative for a reimbursement). */
    total: integer('total').notNull(),
    date: text('date').notNull(),
    category: text('category').notNull().default('general'),
    notes: text('notes'),
    /** A settle-up payment ("A paid B"), not a shared cost. */
    isPayment: integer('is_payment', { mode: 'boolean' }).notNull().default(false),
    splitKind: text('split_kind', {
      enum: ['equal', 'exact', 'percent', 'shares', 'adjustment', 'reimbursement', 'itemized', 'payment'],
    }).notNull(),
    /** The ExpenseInput as entered (JSON), so the form can be edited later. */
    input: text('input').notNull(),
    repeat: text('repeat', { enum: ['once', 'weekly', 'fortnightly', 'monthly', 'yearly'] }).notNull().default('once'),
    /** For a repeating expense: the last date a copy was created for. */
    repeatLastDate: text('repeat_last_date'),
    /** For a copy made by the repeat job: the expense it was copied from. */
    repeatSourceId: text('repeat_source_id'),
    receiptKey: text('receipt_key'),
    createdBy: text('created_by').notNull().references(() => users.id),
    updatedBy: text('updated_by').references(() => users.id),
    version: integer('version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: integer('deleted_at'),
  },
  (t) => [index('expenses_group_date').on(t.groupId, t.date), index('expenses_repeat').on(t.repeat)],
);

/** paid / owed / net per person per expense. The ledger every balance is built from. */
export const expenseShares = sqliteTable(
  'expense_shares',
  {
    expenseId: text('expense_id').notNull().references(() => expenses.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id),
    /** Line order from the money core. It decides who gets a leftover cent in pairwise debts. */
    position: integer('position').notNull().default(0),
    paid: integer('paid').notNull(),
    owed: integer('owed').notNull(),
    net: integer('net').notNull(),
  },
  (t) => [primaryKey({ columns: [t.expenseId, t.userId] }), index('expense_shares_user').on(t.userId)],
);

/** Items of an itemized expense, kept for display and search. */
export const expenseItems = sqliteTable(
  'expense_items',
  {
    id: text('id').primaryKey(),
    expenseId: text('expense_id').notNull().references(() => expenses.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    name: text('name').notNull(),
    amount: integer('amount').notNull(),
    /** JSON array of { user, weight }. */
    claims: text('claims').notNull(),
  },
  (t) => [index('expense_items_expense').on(t.expenseId)],
);

/**
 * Edit history: a snapshot of an expense before each change. The unique
 * (expense, version) index is also the write guard: two edits made from the
 * same version both try to save that version's snapshot, and the second one
 * fails, so its whole batch rolls back (409 version_conflict).
 */
export const expenseRevisions = sqliteTable(
  'expense_revisions',
  {
    id: text('id').primaryKey(),
    expenseId: text('expense_id').notNull().references(() => expenses.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    action: text('action', { enum: ['updated', 'deleted', 'restored'] }).notNull(),
    /** JSON of the expense row and its shares at that version. */
    snapshot: text('snapshot').notNull(),
    changedBy: text('changed_by').notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('expense_revisions_expense_version').on(t.expenseId, t.version)],
);

export const comments = sqliteTable(
  'comments',
  {
    id: text('id').primaryKey(),
    expenseId: text('expense_id').notNull().references(() => expenses.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id),
    body: text('body').notNull(),
    createdAt: createdAt(),
    deletedAt: integer('deleted_at'),
  },
  (t) => [index('comments_expense').on(t.expenseId, t.createdAt)],
);

export const fxRates = sqliteTable(
  'fx_rates',
  {
    date: text('date').notNull(),
    base: text('base').notNull(),
    quote: text('quote').notNull(),
    /** Decimal string, so no float rounding sneaks in. */
    rate: text('rate').notNull(),
  },
  (t) => [primaryKey({ columns: [t.date, t.base, t.quote] })],
);

export const importBatches = sqliteTable('import_batches', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  groupId: text('group_id').references(() => groups.id),
  source: text('source', { enum: ['csv', 'ofx', 'qfx', 'json_backup'] }).notNull(),
  filename: text('filename'),
  status: text('status', { enum: ['review', 'imported', 'discarded'] }).notNull().default('review'),
  rowCount: integer('row_count').notNull().default(0),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------- activity and sync

export const activities = sqliteTable(
  'activities',
  {
    id: text('id').primaryKey(),
    groupId: text('group_id').references(() => groups.id),
    actorId: text('actor_id').notNull().references(() => users.id),
    /** e.g. expense_added, expense_updated, expense_deleted, payment_added, member_added. */
    kind: text('kind').notNull(),
    subjectId: text('subject_id'),
    /** JSON with what the feed line needs (description, amounts per recipient). */
    data: text('data'),
    createdAt: createdAt(),
  },
  (t) => [index('activities_group').on(t.groupId, t.createdAt)],
);

/** Who sees an activity, and whether they have read it. */
export const activityRecipients = sqliteTable(
  'activity_recipients',
  {
    activityId: text('activity_id').notNull().references(() => activities.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id),
    readAt: integer('read_at'),
  },
  (t) => [primaryKey({ columns: [t.activityId, t.userId] }), index('activity_recipients_user').on(t.userId, t.readAt)],
);

/**
 * The sync feed. Every write appends rows here; a client asks for
 * "everything after seq N" for each scope it can see.
 */
export const changes = sqliteTable(
  'changes',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    scopeType: text('scope_type', { enum: ['group', 'user'] }).notNull(),
    scopeId: text('scope_id').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    op: text('op', { enum: ['upsert', 'delete'] }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('changes_scope').on(t.scopeType, t.scopeId, t.seq)],
);

export const pushTokens = sqliteTable(
  'push_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id),
    platform: text('platform', { enum: ['apns', 'fcm', 'web'] }).notNull(),
    environment: text('environment', { enum: ['sandbox', 'production'] }),
    token: text('token').notNull().unique(),
    createdAt: createdAt(),
    lastSeenAt: integer('last_seen_at').notNull().$defaultFn(now),
  },
  (t) => [index('push_tokens_user').on(t.userId)],
);

export const notificationPrefs = sqliteTable(
  'notification_prefs',
  {
    userId: text('user_id').notNull().references(() => users.id),
    event: text('event').notNull(),
    email: integer('email', { mode: 'boolean' }).notNull().default(true),
    push: integer('push', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.userId, t.event] })],
);

// ---------------------------------------------------------------- receipts and Pro

export const receipts = sqliteTable(
  'receipts',
  {
    id: text('id').primaryKey(),
    groupId: text('group_id').references(() => groups.id),
    expenseId: text('expense_id').references(() => expenses.id),
    createdBy: text('created_by').notNull().references(() => users.id),
    imageKey: text('image_key'),
    status: text('status', { enum: ['draft', 'reading', 'claiming', 'saved', 'failed'] }).notNull().default('draft'),
    /** The validated AI result (items, tax, tip, total), JSON. */
    parsed: text('parsed'),
    currency: text('currency'),
    total: integer('total'),
    /** Who can claim items: user ids, JSON array. */
    people: text('people').notNull().default('[]'),
    /** Tax, tip, service and discount rows (core Extra[]), JSON array. */
    extras: text('extras').notNull().default('[]'),
    merchant: text('merchant'),
    /** The day on the receipt ("YYYY-MM-DD"), when known. */
    receiptDate: text('receipt_date'),
    /** True when the items, extras and total add up. */
    reconciled: integer('reconciled', { mode: 'boolean' }),
    /** Hash of the share-link token for claiming without an account. */
    shareTokenHash: text('share_token_hash').unique(),
    version: integer('version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('receipts_group').on(t.groupId)],
);

export const receiptItems = sqliteTable(
  'receipt_items',
  {
    id: text('id').primaryKey(),
    receiptId: text('receipt_id').notNull().references(() => receipts.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    name: text('name').notNull(),
    amount: integer('amount').notNull(),
    quantity: integer('quantity').notNull().default(1),
  },
  (t) => [index('receipt_items_receipt').on(t.receiptId)],
);

export const receiptClaims = sqliteTable(
  'receipt_claims',
  {
    itemId: text('item_id').notNull().references(() => receiptItems.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id),
    /** Decimal string; units of the item for "3 beers". */
    weight: text('weight').notNull().default('1'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.userId] })],
);

/**
 * Per-user billing ids. `appAccountToken` is the UUID the apps pass to the
 * store, so purchases and refund notifications can be matched to the account
 * that bought. `stripeCustomerId` reuses one Stripe customer for web purchases.
 */
export const billingAccounts = sqliteTable('billing_accounts', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id),
  appAccountToken: text('app_account_token').notNull().unique(),
  stripeCustomerId: text('stripe_customer_id').unique(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * Receipt credits: every change to someone's balance is one row, and the
 * balance is the sum of `delta`. Welcome credits, store purchases, refunds,
 * dev grants and the one credit each receipt costs all land here. `key` makes
 * each event happen once: "welcome:<user>", "purchase:<source>:<id>",
 * "refund:<source>:<id>", "receipt:<receiptId>".
 */
export const creditLedger = sqliteTable(
  'credit_ledger',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().references(() => users.id),
    delta: integer('delta').notNull(),
    reason: text('reason', { enum: ['welcome', 'purchase', 'refund', 'receipt', 'grant'] }).notNull(),
    key: text('key').notNull().unique(),
    /** Purchases and refunds: where the money moved. */
    source: text('source', { enum: ['app_store', 'play', 'stripe', 'manual'] }),
    /** Store transaction id, Play purchase token or Stripe payment intent. */
    externalId: text('external_id'),
    /** Store purchases: "sandbox" (TestFlight, App Review, test cards) or "production". */
    environment: text('environment', { enum: ['sandbox', 'production'] }),
    /** Receipt charges: the receipt, and who scanned it (may be a group member using shared credits). */
    receiptId: text('receipt_id').references(() => receipts.id),
    scannerUserId: text('scanner_user_id').references(() => users.id),
    groupId: text('group_id').references(() => groups.id),
    createdAt: createdAt(),
  },
  (t) => [index('credit_ledger_user').on(t.userId, t.createdAt)],
);

/** Someone sharing their receipt credits with a group (off unless they turn it on). */
export const groupSponsors = sqliteTable(
  'group_sponsors',
  {
    groupId: text('group_id').notNull().references(() => groups.id),
    userId: text('user_id').notNull().references(() => users.id),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    /** Receipts per month other members may charge to this person here; null means no limit. */
    monthlyCap: integer('monthly_cap'),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.userId] })],
);

/** One AI call, charged to the sponsor or the scanner. */
export const aiUsage = sqliteTable(
  'ai_usage',
  {
    id: text('id').primaryKey(),
    chargedUserId: text('charged_user_id').references(() => users.id),
    scannerUserId: text('scanner_user_id').notNull().references(() => users.id),
    groupId: text('group_id').references(() => groups.id),
    receiptId: text('receipt_id').references(() => receipts.id),
    kind: text('kind', { enum: ['scan', 'assign'] }).notNull(),
    keySource: text('key_source', { enum: ['operator', 'own', 'server'] }).notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    /** Cost in millionths of a US dollar. */
    costMicros: integer('cost_micros').notNull().default(0),
    /** A retry after a failed reconcile; it does not count against the quota. */
    isRetry: integer('is_retry', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index('ai_usage_charged').on(t.chargedUserId, t.createdAt), index('ai_usage_group').on(t.groupId, t.createdAt)],
);

/** A user's own AI key, encrypted with AES-GCM. Never logged, never returned. */
export const userAiKeys = sqliteTable(
  'user_ai_keys',
  {
    userId: text('user_id').notNull().references(() => users.id),
    provider: text('provider', { enum: ['anthropic', 'openai'] }).notNull(),
    ciphertext: blob('ciphertext', { mode: 'buffer' }).notNull(),
    iv: blob('iv', { mode: 'buffer' }).notNull(),
    /** Last four characters, to show "sk-...abcd" in settings. */
    hint: text('hint').notNull(),
    /** The model to use with this key; null means the provider default. */
    model: text('model'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.provider] })],
);
