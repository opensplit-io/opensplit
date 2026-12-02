import { and, desc, eq, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { AppEnv } from '../app-env';
import { creditBalance, grantFreePack } from '../billing/credits';
import { PACK_CREDITS, PACK_PRICE_CENTS, PACK_PRICE_LABEL, WELCOME_CREDITS } from '../billing/products';
import * as schema from '../db/schema';
import { requireAdmin } from '../lib/admin';
import { currentUserId } from '../lib/session';
import { jsonBody } from '../lib/validate';

/**
 * The operator's admin panel: every customer with their top-ups, spend and
 * credit balance, and free packs for helpful people. Only the emails in
 * ADMIN_EMAILS get in; for everyone else these routes do not exist (404).
 */
export const admin = new Hono<AppEnv>();
admin.use('*', requireAdmin);

const l = schema.creditLedger;
/** Sum of an integer expression over the ledger rows that match `when`. */
const sumWhen = (when: SQL, value: SQL = sql`1`) =>
  sql<number>`coalesce(sum(case when ${when} then ${value} else 0 end), 0)`.mapWith(Number);

admin.get('/customers', async (c) => {
  const db = c.var.db;
  const [users, ledger, usage] = await Promise.all([
    db
      .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email, createdAt: schema.users.createdAt })
      .from(schema.users)
      .where(and(eq(schema.users.isPlaceholder, false), isNull(schema.users.deletedAt)))
      .orderBy(desc(schema.users.createdAt))
      .all(),
    db
      .select({
        userId: l.userId,
        balance: sql<number>`coalesce(sum(${l.delta}), 0)`.mapWith(Number),
        hasWelcome: sumWhen(sql`${l.reason} = 'welcome'`),
        topUps: sumWhen(sql`${l.reason} = 'purchase'`),
        topUpCredits: sumWhen(sql`${l.reason} = 'purchase'`, sql`${l.delta}`),
        refunds: sumWhen(sql`${l.reason} = 'refund'`),
        freePacks: sumWhen(sql`${l.reason} = 'grant' and ${l.externalId} like 'admin:%'`),
        freeCredits: sumWhen(sql`${l.reason} = 'grant'`, sql`${l.delta}`),
        creditsUsed: sumWhen(sql`${l.reason} = 'receipt'`, sql`-${l.delta}`),
        lastTopUpAt: sql<number | null>`max(case when ${l.reason} = 'purchase' then ${l.createdAt} end)`,
      })
      .from(l)
      .groupBy(l.userId)
      .all(),
    db
      .select({
        userId: schema.aiUsage.chargedUserId,
        aiCostMicros: sql<number>`coalesce(sum(${schema.aiUsage.costMicros}), 0)`.mapWith(Number),
        aiCalls: sql<number>`count(*)`.mapWith(Number),
      })
      .from(schema.aiUsage)
      .where(isNotNull(schema.aiUsage.chargedUserId))
      .groupBy(schema.aiUsage.chargedUserId)
      .all(),
  ]);

  const byLedger = new Map(ledger.map((row) => [row.userId, row]));
  const byUsage = new Map(usage.map((row) => [row.userId, row]));
  const customers = users.map((user) => {
    const row = byLedger.get(user.id);
    const ai = byUsage.get(user.id);
    const topUps = row?.topUps ?? 0;
    const refunds = row?.refunds ?? 0;
    // Welcome credits are added the first time someone looks at their balance;
    // count them already, so this matches what the person will see.
    const pendingWelcome = row?.hasWelcome ? 0 : WELCOME_CREDITS;
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      createdAt: user.createdAt,
      topUps,
      refunds,
      paidCents: Math.max(0, topUps - refunds) * PACK_PRICE_CENTS,
      topUpCredits: row?.topUpCredits ?? 0,
      freePacks: row?.freePacks ?? 0,
      freeCredits: row?.freeCredits ?? 0,
      creditsUsed: row?.creditsUsed ?? 0,
      aiCalls: ai?.aiCalls ?? 0,
      aiCostMicros: ai?.aiCostMicros ?? 0,
      balance: (row?.balance ?? 0) + pendingWelcome,
      lastTopUpAt: row?.lastTopUpAt === null || row?.lastTopUpAt === undefined ? null : Number(row.lastTopUpAt),
    };
  });

  return c.json({
    customers,
    totals: {
      customers: customers.length,
      paying: customers.filter((cu) => cu.topUps > cu.refunds).length,
      paidCents: customers.reduce((n, cu) => n + cu.paidCents, 0),
      aiCostMicros: customers.reduce((n, cu) => n + cu.aiCostMicros, 0),
      creditsUsed: customers.reduce((n, cu) => n + cu.creditsUsed, 0),
      outstandingCredits: customers.reduce((n, cu) => n + Math.max(0, cu.balance), 0),
    },
    pack: { credits: PACK_CREDITS, price: PACK_PRICE_LABEL },
  });
});

/** Give one customer a free pack. The browser sends a fresh requestId per click, so retries count once. */
admin.post('/customers/:userId/free-pack', async (c) => {
  const body = await jsonBody(c, z.object({ requestId: z.string().uuid() }));
  const db = c.var.db;
  const userId = c.req.param('userId');
  const user = await db
    .select({ id: schema.users.id, isPlaceholder: schema.users.isPlaceholder, deletedAt: schema.users.deletedAt })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .get();
  if (!user || user.isPlaceholder || user.deletedAt) throw new HTTPException(404, { message: 'not_found' });
  const granted = await grantFreePack(db, { userId, adminId: currentUserId(c), requestId: body.requestId });
  return c.json({ granted, balance: await creditBalance(db, userId) });
});
