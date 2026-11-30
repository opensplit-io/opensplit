import { and, asc, count, eq, gte, inArray, isNull, ne, or, gt } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import * as schema from '../db/schema';
import type { Env } from '../env';
import type { Db } from '../lib/db';
import { newId } from '../lib/ids';
import { devToolsEnabled } from '../lib/origin';
import { decryptSecret } from './keys';
import { costMicros, DEFAULT_MODELS, type AiConfig, type JsonResponse, type ProviderKind } from './provider';

/**
 * Who pays for an AI call (receipt scan or "assign in words"). In order:
 * 1. The person's own key: no quota, nothing charged.
 * 2. A self-hosted server that opens its key to everyone (AI_OPEN_TO_ALL).
 * 3. The person is Pro: charged to their monthly quota.
 * 4. A Pro member of the group sponsors it: charged to the sponsor, within
 *    the group's share of the sponsor's quota.
 * Otherwise: 402 pro_required (or needs_key when the server has no key).
 * Manual itemized splits never come here: they are free.
 */

export type KeySource = 'operator' | 'own' | 'server';

export interface AiAccess {
  config: AiConfig;
  retryModel: string;
  keySource: KeySource;
  /** Whose quota this uses; null for an own key or an open server. */
  chargedUserId: string | null;
}

const DEFAULT_QUOTA = 150;

export function monthlyQuota(env: Env): number {
  const n = Number(env.PRO_MONTHLY_SCANS);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_QUOTA;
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
      config: {
        provider: 'openai',
        apiKey: env.BRIDGE_API_KEY,
        baseUrl: env.BRIDGE_BASE_URL ?? 'https://router.bridgedesktop.com/v1',
        model: env.AI_MODEL ?? 'anthropic/claude-sonnet-5.5',
      },
      retryModel: env.AI_RETRY_MODEL ?? 'anthropic/claude-opus-5.5',
    };
  }
  return null;
}

export async function isPro(db: Db, userId: string, now = Date.now()): Promise<boolean> {
  const row = await db
    .select({ id: schema.entitlements.id })
    .from(schema.entitlements)
    .where(
      and(
        eq(schema.entitlements.userId, userId),
        inArray(schema.entitlements.status, ['active', 'grace']),
        or(isNull(schema.entitlements.expiresAt), gt(schema.entitlements.expiresAt, now)),
      ),
    )
    .get();
  return Boolean(row);
}

/** Non-retry AI calls charged to this person this month. */
export async function usedThisMonth(db: Db, userId: string, now = Date.now()): Promise<number> {
  const row = await db
    .select({ n: count() })
    .from(schema.aiUsage)
    .where(and(eq(schema.aiUsage.chargedUserId, userId), eq(schema.aiUsage.isRetry, false), gte(schema.aiUsage.createdAt, monthStart(now))))
    .get();
  return row?.n ?? 0;
}

/** Calls other people in one group charged to a sponsor this month. */
async function groupUseThisMonth(db: Db, groupId: string, sponsorId: string, now: number): Promise<number> {
  const row = await db
    .select({ n: count() })
    .from(schema.aiUsage)
    .where(
      and(
        eq(schema.aiUsage.groupId, groupId),
        eq(schema.aiUsage.chargedUserId, sponsorId),
        ne(schema.aiUsage.scannerUserId, sponsorId),
        eq(schema.aiUsage.isRetry, false),
        gte(schema.aiUsage.createdAt, monthStart(now)),
      ),
    )
    .get();
  return row?.n ?? 0;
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

/** Pro members of a group who share AI with it (Pro members share by default; they can turn it off). */
export async function groupSponsors(db: Db, groupId: string, now = Date.now()): Promise<{ userId: string; monthlyCap: number | null }[]> {
  const members = await db
    .select({ userId: schema.groupMembers.userId })
    .from(schema.groupMembers)
    .where(and(eq(schema.groupMembers.groupId, groupId), isNull(schema.groupMembers.leftAt)))
    .orderBy(asc(schema.groupMembers.joinedAt))
    .all();
  const settings = new Map(
    (await db.select().from(schema.groupSponsors).where(eq(schema.groupSponsors.groupId, groupId)).all()).map((s) => [s.userId, s]),
  );
  const out: { userId: string; monthlyCap: number | null }[] = [];
  for (const m of members) {
    const setting = settings.get(m.userId);
    if (setting && !setting.enabled) continue;
    if (await isPro(db, m.userId, now)) out.push({ userId: m.userId, monthlyCap: setting?.monthlyCap ?? null });
  }
  return out;
}

export async function resolveAi(db: Db, env: Env, userId: string, groupId: string | null, now = Date.now()): Promise<AiAccess> {
  const own = await ownKey(db, env, userId);
  if (own) return { ...own, keySource: 'own', chargedUserId: null };

  const operator = operatorConfig(env);
  if (!operator) throw new HTTPException(402, { message: 'needs_key' });
  if (env.AI_OPEN_TO_ALL === 'true') return { ...operator, keySource: 'server', chargedUserId: null };

  const quota = monthlyQuota(env);
  let exhausted = false;
  if (await isPro(db, userId, now)) {
    if ((await usedThisMonth(db, userId, now)) < quota) return { ...operator, keySource: 'operator', chargedUserId: userId };
    exhausted = true;
  }
  if (groupId) {
    for (const sponsor of await groupSponsors(db, groupId, now)) {
      if (sponsor.userId === userId) continue;
      const cap = sponsor.monthlyCap ?? Math.floor(quota / 2);
      if ((await usedThisMonth(db, sponsor.userId, now)) >= quota || (await groupUseThisMonth(db, groupId, sponsor.userId, now)) >= cap) {
        exhausted = true;
        continue;
      }
      return { ...operator, keySource: 'operator', chargedUserId: sponsor.userId };
    }
  }
  throw new HTTPException(exhausted ? 429 : 402, { message: exhausted ? 'scan_quota' : 'pro_required' });
}

/** Can this person use AI here, without calling anything? For the apps to show or hide the button. */
export async function aiAvailability(db: Db, env: Env, userId: string, groupId: string | null): Promise<{ available: boolean; reason: string | null; via: KeySource | 'sponsor' | null }> {
  try {
    const access = await resolveAi(db, env, userId, groupId);
    const via = access.keySource === 'operator' && access.chargedUserId !== userId ? 'sponsor' : access.keySource;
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
