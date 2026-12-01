import { and, desc, eq, gte, sum } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { aiAvailability, groupSponsors } from '../ai/access';
import { encryptSecret, keyHint } from '../ai/keys';
import { askJson, AiError, DEFAULT_MODELS, type AiConfig } from '../ai/provider';
import type { AppEnv } from '../app-env';
import { creditBalance } from '../billing/credits';
import { PACK_CREDITS, PACK_PRICE_LABEL } from '../billing/products';
import * as schema from '../db/schema';
import { requireGroupMember } from '../lib/access';
import { currentUserId, requireUser } from '../lib/session';
import { jsonBody } from '../lib/validate';

/**
 * AI settings: receipt credits, your own key, and sharing your credits with a
 * group. The key itself never leaves the server after it is saved.
 */
export const ai = new Hono<AppEnv>();
ai.use('*', requireUser);

function monthStart(): number {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

/** Receipt credits, own keys (hints only), and whether AI works in a group (or outside groups). */
ai.get('/status', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const groupId = c.req.query('groupId') || null;
  if (groupId) await requireGroupMember(db, groupId, me);
  const keys = await db
    .select({ provider: schema.userAiKeys.provider, hint: schema.userAiKeys.hint, model: schema.userAiKeys.model, createdAt: schema.userAiKeys.createdAt })
    .from(schema.userAiKeys)
    .where(eq(schema.userAiKeys.userId, me))
    .all();
  const spent = await db
    .select({ micros: sum(schema.aiUsage.costMicros) })
    .from(schema.aiUsage)
    .where(and(eq(schema.aiUsage.chargedUserId, me), gte(schema.aiUsage.createdAt, monthStart())))
    .get();
  return c.json({
    /** Receipts left: one credit reads one receipt. */
    credits: await creditBalance(db, me),
    pack: { credits: PACK_CREDITS, price: PACK_PRICE_LABEL },
    spentMicros: Number(spent?.micros ?? 0),
    keys,
    availability: await aiAvailability(db, c.env, me, groupId),
    /** In a group: whether I let the other members use my credits here (off unless turned on). */
    sharing: groupId ? (await groupSponsors(db, groupId)).some((s) => s.userId === me) : null,
  });
});

const keySchema = z.object({
  provider: z.enum(['anthropic', 'openai']),
  apiKey: z.string().trim().min(20).max(400),
  model: z.string().trim().min(2).max(100).optional(),
});

/** A cheap call that proves the key works before it is stored. */
async function checkKey(config: AiConfig): Promise<void> {
  try {
    await askJson(config, {
      system: 'Answer with JSON only.',
      text: 'Return {"ok": true}.',
      schema: { type: 'object', additionalProperties: false, required: ['ok'], properties: { ok: { type: 'boolean' } } },
      schemaName: 'ping',
      maxTokens: 200,
    });
  } catch (error) {
    if (error instanceof AiError) throw new HTTPException(400, { message: error.code === 'ai_bad_key' ? 'ai_bad_key' : 'ai_key_check_failed' });
    throw error;
  }
}

ai.put('/key', async (c) => {
  const body = await jsonBody(c, keySchema);
  const me = currentUserId(c);
  const model = body.model ?? DEFAULT_MODELS[body.provider].scan;
  if (c.req.query('check') !== '0') await checkKey({ provider: body.provider, apiKey: body.apiKey, model });
  const sealed = await encryptSecret(c.env, body.apiKey);
  await c.var.db
    .insert(schema.userAiKeys)
    .values({ userId: me, provider: body.provider, ...sealed, hint: keyHint(body.apiKey), model: body.model ?? null, createdAt: Date.now() })
    .onConflictDoUpdate({
      target: [schema.userAiKeys.userId, schema.userAiKeys.provider],
      set: { ...sealed, hint: keyHint(body.apiKey), model: body.model ?? null, createdAt: Date.now() },
    })
    .run();
  return c.json({ ok: true, provider: body.provider, hint: keyHint(body.apiKey) });
});

ai.delete('/key/:provider', async (c) => {
  const provider = c.req.param('provider');
  if (provider !== 'anthropic' && provider !== 'openai') throw new HTTPException(404, { message: 'not_found' });
  await c.var.db
    .delete(schema.userAiKeys)
    .where(and(eq(schema.userAiKeys.userId, currentUserId(c)), eq(schema.userAiKeys.provider, provider)))
    .run();
  return c.json({ ok: true });
});

/** Let the group's other members use your receipt credits here (or stop), with an optional monthly cap. */
ai.put('/sponsor/:groupId', async (c) => {
  const body = await jsonBody(c, z.object({ enabled: z.boolean(), monthlyCap: z.number().int().min(0).max(10_000).nullable().optional() }));
  const me = currentUserId(c);
  const db = c.var.db;
  const groupId = c.req.param('groupId');
  await requireGroupMember(db, groupId, me);
  await db
    .insert(schema.groupSponsors)
    .values({ groupId, userId: me, enabled: body.enabled, monthlyCap: body.monthlyCap ?? null, updatedAt: Date.now() })
    .onConflictDoUpdate({
      target: [schema.groupSponsors.groupId, schema.groupSponsors.userId],
      set: { enabled: body.enabled, monthlyCap: body.monthlyCap ?? null, updatedAt: Date.now() },
    })
    .run();
  return c.json({ ok: true, sponsors: (await groupSponsors(db, groupId)).map((s) => s.userId) });
});

/** Your recent AI calls (for "what did I use"). */
ai.get('/usage', async (c) => {
  const rows = await c.var.db
    .select({
      kind: schema.aiUsage.kind,
      model: schema.aiUsage.model,
      keySource: schema.aiUsage.keySource,
      isRetry: schema.aiUsage.isRetry,
      costMicros: schema.aiUsage.costMicros,
      groupId: schema.aiUsage.groupId,
      createdAt: schema.aiUsage.createdAt,
    })
    .from(schema.aiUsage)
    .where(eq(schema.aiUsage.chargedUserId, currentUserId(c)))
    .orderBy(desc(schema.aiUsage.createdAt))
    .limit(100)
    .all();
  return c.json({ usage: rows });
});
