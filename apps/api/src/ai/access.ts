import { and, count, eq, gte, isNull, ne } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { chargeReceipt, creditBalance, receiptPayer } from '../billing/credits';
import * as schema from '../db/schema';
import type { Env } from '../env';
import type { Db } from '../lib/db';
import { newId } from '../lib/ids';
import { devToolsEnabled } from '../lib/origin';
import { decryptSecret } from './keys';
import { costMicros, DEFAULT_MODELS, type AiConfig, type JsonResponse, type ProviderKind } from './provider';

/**
 * Who pays for the AI on a receipt (scanning it, reading it again, and
 * "assign in words"). In order:
 * 1. The person's own key: nothing is charged.
 * 2. A self-hosted server that opens its key to everyone (AI_OPEN_TO_ALL).
 * 3. The receipt was already paid for: more AI on it is free.
 * 4. The person has receipt credits: one credit for this receipt.
 * 5. A group member who shares their credits with this group: one of theirs.
 * Otherwise: 402 credits_required (or needs_key when the server has no key).
 * Typing items and splitting by hand never come here: they are free.
 */

export type KeySource = 'operator' | 'own' | 'server';

export interface AiAccess {
  config: AiConfig;
  retryModel: string;
  keySource: KeySource;
  /** Whose credit pays for this receipt; null for an own key or an open server. */
  chargedUserId: string | null;
  /** True when a credit still has to be spent once the AI call succeeds. */
  needsCharge: boolean;
}

function monthStart(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

/** The operator's key (production: AI_API_KEY; local dev: a Bridge project key as a fallback). */
export function operatorConfig(env: Env): { config: AiConfig; retryModel: string } | null {
  if (env.AI_API_KEY) {
    const provider: ProviderKind = env.AI_PROVIDER ?? 'anthropic';
    return {
      config: { provider, apiKey: env.AI_API_KEY, model: env.AI_MODEL ?? DEFAULT_MODELS[provider].scan, baseUrl: env.AI_BASE_URL },
      retryModel: env.AI_RETRY_MODEL ?? DEFAULT_MODELS[provider].retry,
    };
  }
  if (devToolsEnabled(env) && env.BRIDGE_API_KEY) {
    return {
      // The router's Anthropic Messages endpoint: it honours the JSON schema
      // (its OpenAI-style endpoint does not, for Claude models).
      config: {
        provider: 'anthropic',
        apiKey: env.BRIDGE_API_KEY,
        baseUrl: env.BRIDGE_BASE_URL ?? 'https://router.bridgedesktop.com/v1',
        model: env.AI_MODEL ?? 'anthropic/claude-sonnet-5.5',
      },
      retryModel: env.AI_RETRY_MODEL ?? 'anthropic/claude-opus-5.5',
    };
  }
  return null;
}

export async function ownKey(db: Db, env: Env, userId: string): Promise<{ config: AiConfig; retryModel: string } | null> {
  const rows = await db.select().from(schema.userAiKeys).where(eq(schema.userAiKeys.userId, userId)).all();
  const row = rows.find((r) => r.provider === 'anthropic') ?? rows[0];
  if (!row) return null;
  const apiKey = await decryptSecret(env, row.ciphertext, row.iv);
  const provider = row.provider as ProviderKind;
  const model = row.model ?? DEFAULT_MODELS[provider].scan;
  return { config: { provider, apiKey, model }, retryModel: row.model ?? DEFAULT_MODELS[provider].retry };
}

/** Members who turned on sharing their credits with this group (off unless they turn it on). */
export async function groupSponsors(db: Db, groupId: string): Promise<{ userId: string; monthlyCap: number | null }[]> {
  const rows = await db
    .select({ userId: schema.groupSponsors.userId, monthlyCap: schema.groupSponsors.monthlyCap })
    .from(schema.groupSponsors)
    .innerJoin(
      schema.groupMembers,
      and(eq(schema.groupMembers.groupId, schema.groupSponsors.groupId), eq(schema.groupMembers.userId, schema.groupSponsors.userId), isNull(schema.groupMembers.leftAt)),
    )
    .where(and(eq(schema.groupSponsors.groupId, groupId), eq(schema.groupSponsors.enabled, true)))
    .orderBy(schema.groupSponsors.updatedAt)
    .all();
  return rows;
}

/** Receipts other members charged to a sponsor in one group this month. */
async function sharedUseThisMonth(db: Db, groupId: string, sponsorId: string, now: number): Promise<number> {
  const row = await db
    .select({ n: count() })
    .from(schema.creditLedger)
    .where(
      and(
        eq(schema.creditLedger.userId, sponsorId),
        eq(schema.creditLedger.groupId, groupId),
        eq(schema.creditLedger.reason, 'receipt'),
        ne(schema.creditLedger.scannerUserId, sponsorId),
        gte(schema.creditLedger.createdAt, monthStart(now)),
      ),
    )
    .get();
  return row?.n ?? 0;
}

export async function resolveAi(
  db: Db,
  env: Env,
  userId: string,
  groupId: string | null,
  receiptId: string | null,
  now = Date.now(),
): Promise<AiAccess> {
  const own = await ownKey(db, env, userId);
  if (own) return { ...own, keySource: 'own', chargedUserId: null, needsCharge: false };

  const operator = operatorConfig(env);
  if (!operator) throw new HTTPException(402, { message: 'needs_key' });
  if (env.AI_OPEN_TO_ALL === 'true') return { ...operator, keySource: 'server', chargedUserId: null, needsCharge: false };

  if (receiptId) {
    const payer = await receiptPayer(db, receiptId);
    if (payer) return { ...operator, keySource: 'operator', chargedUserId: payer, needsCharge: false };
  }
  if ((await creditBalance(db, userId)) > 0) return { ...operator, keySource: 'operator', chargedUserId: userId, needsCharge: true };
  if (groupId) {
    for (const sponsor of await groupSponsors(db, groupId)) {
      if (sponsor.userId === userId) continue;
      if (sponsor.monthlyCap !== null && (await sharedUseThisMonth(db, groupId, sponsor.userId, now)) >= sponsor.monthlyCap) continue;
      if ((await creditBalance(db, sponsor.userId)) <= 0) continue;
      return { ...operator, keySource: 'operator', chargedUserId: sponsor.userId, needsCharge: true };
    }
  }
  throw new HTTPException(402, { message: 'credits_required' });
}

/** Spend the credit for this receipt, once its AI call has worked. */
export async function chargeAccess(db: Db, access: AiAccess, input: { receiptId: string; scannerUserId: string; groupId: string | null }): Promise<void> {
  if (!access.needsCharge || !access.chargedUserId) return;
  await chargeReceipt(db, access.chargedUserId, input);
}

/** Can this person use AI here, without calling anything? For the apps to show or hide the button. */
export async function aiAvailability(
  db: Db,
  env: Env,
  userId: string,
  groupId: string | null,
): Promise<{ available: boolean; reason: string | null; via: KeySource | 'shared' | null }> {
  try {
    const access = await resolveAi(db, env, userId, groupId, null);
    const via = access.keySource === 'operator' && access.chargedUserId !== userId ? 'shared' : access.keySource;
    return { available: true, reason: null, via };
  } catch (error) {
    if (error instanceof HTTPException) return { available: false, reason: error.message, via: null };
    // A stored own key that no longer decrypts (the secret changed).
    return { available: false, reason: 'keys_unavailable', via: null };
  }
}

export async function recordUsage(
  db: Db,
  access: AiAccess,
  info: { scannerUserId: string; groupId: string | null; receiptId: string | null; kind: 'scan' | 'assign'; isRetry: boolean; response: JsonResponse },
): Promise<void> {
  await db
    .insert(schema.aiUsage)
    .values({
      id: newId(),
      chargedUserId: access.chargedUserId,
      scannerUserId: info.scannerUserId,
      groupId: info.groupId,
      receiptId: info.receiptId,
      kind: info.kind,
      keySource: access.keySource,
      provider: access.config.provider,
      model: info.response.model,
      inputTokens: info.response.inputTokens,
      outputTokens: info.response.outputTokens,
      costMicros: costMicros(info.response.model, info.response.inputTokens, info.response.outputTokens),
      isRetry: info.isRetry,
      createdAt: Date.now(),
    })
    .run();
}
