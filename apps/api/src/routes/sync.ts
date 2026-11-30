import { convertAmount } from '@opensplit/core';
import { and, desc, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { deleteCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { AppEnv } from '../app-env';
import { cleanName, loadUser, publicMe } from '../auth/users';
import { cancelSubscriptions } from '../billing/stripe';
import * as schema from '../db/schema';
import { requireGroupMember } from '../lib/access';
import { chunks } from '../lib/batch';
import type { Db } from '../lib/db';
import { ensureRates, getRate } from '../lib/fx';
import { loadExpense, withDetails, type ExpensePayload } from '../lib/expenses';
import { groupPayload, loadGroup } from '../lib/groups';
import { newId } from '../lib/ids';
import { summarize } from '../lib/ledger';
import { appOrigin } from '../lib/origin';
import { loadUsers, publicUser } from '../lib/people';
import { NOTIFICATION_EVENTS, prefsOf } from '../lib/prefs';
import { currentUserId, requireUser, SESSION_COOKIE } from '../lib/session';
import { clampInt, currencySchema, jsonBody } from '../lib/validate';

// ------------------------------------------------------------ me and the dashboard

export const me = new Hono<AppEnv>();
me.use('*', requireUser);

me.get('/', async (c) => c.json(publicMe(await loadUser(c.var.db, currentUserId(c)))));

/**
 * Delete my account (the App Store requires this in every app that makes
 * accounts). Balances must be settled first, so friends are not left with
 * debts nobody can settle. Shared expenses stay in friends' history under
 * "Deleted user"; everything that identifies or signs in the person goes.
 */
me.delete('/', async (c) => {
  await jsonBody(c, z.object({ confirm: z.literal(true) }));
  const id = currentUserId(c);
  const db = c.var.db;
  const summary = await summarize(db, id);
  if (summary.totals.some((t) => t.owe !== 0 || t.owed !== 0)) throw new HTTPException(409, { message: 'not_settled' });

  // Web subscriptions are cancelled here. App Store and Google Play ones can only
  // be cancelled by the person in their store account; the apps say so.
  const account = await db.select().from(schema.billingAccounts).where(eq(schema.billingAccounts.userId, id)).get();
  if (account?.stripeCustomerId && c.env.STRIPE_SECRET_KEY) {
    await cancelSubscriptions(c.env, account.stripeCustomerId).catch((error: unknown) => {
      console.error('stripe_cancel_failed', error instanceof Error ? error.message : 'unknown');
    });
  }
  const now = Date.now();
  await db.batch([
    db.delete(schema.sessions).where(eq(schema.sessions.userId, id)),
    db.delete(schema.passkeys).where(eq(schema.passkeys.userId, id)),
    db.delete(schema.identities).where(eq(schema.identities.userId, id)),
    db.delete(schema.pushTokens).where(eq(schema.pushTokens.userId, id)),
    db.delete(schema.userAiKeys).where(eq(schema.userAiKeys.userId, id)),
    db.delete(schema.groupSponsors).where(eq(schema.groupSponsors.userId, id)),
    db.delete(schema.notificationPrefs).where(eq(schema.notificationPrefs.userId, id)),
    db.update(schema.entitlements).set({ status: 'revoked', updatedAt: now }).where(eq(schema.entitlements.userId, id)),
    db.update(schema.groupMembers).set({ leftAt: now }).where(and(eq(schema.groupMembers.userId, id), isNull(schema.groupMembers.leftAt))),
    db.update(schema.friendships).set({ deletedAt: now }).where(or(eq(schema.friendships.userA, id), eq(schema.friendships.userB, id))),
    db
      .update(schema.users)
      .set({ name: 'Deleted user', email: null, emailVerified: false, avatarKey: null, paymentHandles: null, deletedAt: now, updatedAt: now })
      .where(eq(schema.users.id, id)),
  ]);
  if (c.var.authKind === 'cookie') deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true });
});

me.patch('/', async (c) => {
  const body = await jsonBody(
    c,
    z.object({
      name: z.string().max(80).optional(),
      defaultCurrency: currencySchema.optional(),
      timeZone: z.string().max(64).optional(),
      locale: z.string().max(16).optional(),
      paymentHandles: z
        .object({
          venmo: z.string().max(60),
          paypal: z.string().max(60),
          cashapp: z.string().max(60),
          revolut: z.string().max(60),
          upi: z.string().max(100),
          monzo: z.string().max(60),
        })
        .partial()
        .optional(),
    }),
  );
  const handles = body.paymentHandles
    ? Object.fromEntries(
        Object.entries(body.paymentHandles)
          .map(([key, value]): [string, string] => [key, (value ?? '').trim().replace(/^[@$]/, '')])
          .filter(([, value]) => value !== '' && /^[A-Za-z0-9._@-]+$/.test(value)),
      )
    : undefined;
  const id = currentUserId(c);
  const name = body.name === undefined ? undefined : cleanName(body.name);
  if (body.name !== undefined && !name) throw new HTTPException(400, { message: 'bad_request' });
  if (body.timeZone !== undefined) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: body.timeZone });
    } catch {
      throw new HTTPException(400, { message: 'bad_time_zone' });
    }
  }
  await c.var.db
    .update(schema.users)
    .set({
      ...(name ? { name } : {}),
      ...(body.defaultCurrency ? { defaultCurrency: body.defaultCurrency } : {}),
      ...(body.timeZone ? { timeZone: body.timeZone } : {}),
      ...(body.locale ? { locale: body.locale } : {}),
      ...(handles ? { paymentHandles: JSON.stringify(handles) } : {}),
      updatedAt: Date.now(),
    })
    .where(eq(schema.users.id, id))
    .run();
  return c.json(publicMe(await loadUser(c.var.db, id)));
});

me.get('/notifications', async (c) => c.json({ prefs: await prefsOf(c.var.db, currentUserId(c)) }));

/**
 * A device's push token (APNs now, FCM later). Saving a token that another
 * account had moves it to this account: a phone belongs to whoever is signed in.
 */
me.put('/push-token', async (c) => {
  const body = await jsonBody(
    c,
    z.object({
      platform: z.enum(['apns', 'fcm']),
      token: z.string().regex(/^[A-Za-z0-9_:\-.]{20,4096}$/),
      environment: z.enum(['sandbox', 'production']).optional(),
    }),
  );
  const now = Date.now();
  await c.var.db
    .insert(schema.pushTokens)
    .values({ id: newId(), userId: currentUserId(c), platform: body.platform, environment: body.environment ?? null, token: body.token, createdAt: now, lastSeenAt: now })
    .onConflictDoUpdate({
      target: schema.pushTokens.token,
      set: { userId: currentUserId(c), platform: body.platform, environment: body.environment ?? null, lastSeenAt: now },
    })
    .run();
  return c.json({ ok: true });
});

me.delete('/push-token', async (c) => {
  const body = await jsonBody(c, z.object({ token: z.string().max(4096) }));
  await c.var.db
    .delete(schema.pushTokens)
    .where(and(eq(schema.pushTokens.token, body.token), eq(schema.pushTokens.userId, currentUserId(c))))
    .run();
  return c.json({ ok: true });
});

me.put('/notifications', async (c) => {
  const body = await jsonBody(
    c,
    z.object({
      prefs: z.array(z.object({ event: z.enum(NOTIFICATION_EVENTS), email: z.boolean(), push: z.boolean() })).max(20),
    }),
  );
  const userId = currentUserId(c);
  const db = c.var.db;
  for (const pref of body.prefs) {
    await db
      .insert(schema.notificationPrefs)
      .values({ userId, event: pref.event, email: pref.email, push: pref.push })
      .onConflictDoUpdate({
        target: [schema.notificationPrefs.userId, schema.notificationPrefs.event],
        set: { email: pref.email, push: pref.push },
      })
      .run();
  }
  return c.json({ ok: true });
});

/** Dashboard: totals per currency, every friend balance, every group balance. */
export const balances = new Hono<AppEnv>();
balances.use('*', requireUser);

balances.get('/', async (c) => {
  const userId = currentUserId(c);
  const summary = await summarize(c.var.db, userId);
  const users = await loadUsers(c.var.db, [...summary.friends.keys()]);
  const me = await loadUser(c.var.db, userId);
  return c.json({
    totals: summary.totals,
    // Everything in the user's default currency at today's rates, when more
    // than one currency is involved. Display only: balances stay per currency.
    converted: summary.totals.length > 1 ? await convertTotals(c.var.db, summary.totals, me.defaultCurrency) : null,
    friends: [...summary.friends.entries()]
      .filter(([, amounts]) => amounts.length > 0)
      .map(([id, amounts]) => ({ user: users.has(id) ? publicUser(users.get(id)!) : { id }, balance: amounts })),
    groups: [...summary.groups.entries()]
      .filter(([, amounts]) => amounts.length > 0)
      .map(([groupId, amounts]) => ({ groupId, balance: amounts })),
  });
});

async function convertTotals(
  db: Db,
  totals: { currency: string; owe: number; owed: number; net: number }[],
  target: string,
): Promise<{ currency: string; owe: number; owed: number; net: number; rateDate: string } | null> {
  await ensureRates(db).catch(() => undefined);
  let owe = 0;
  let owed = 0;
  let rateDate = '9999-12-31';
  for (const t of totals) {
    const rate = await getRate(db, t.currency, target);
    if (!rate) return null;
    owe += convertAmount(t.owe, t.currency, target, rate.rate);
    owed += convertAmount(t.owed, t.currency, target, rate.rate);
    if (rate.date < rateDate) rateDate = rate.date;
  }
  return { currency: target, owe, owed, net: owed - owe, rateDate };
}

// ------------------------------------------------------------ activity feed

export const activity = new Hono<AppEnv>();
activity.use('*', requireUser);

/** Newest first. Page with ?before=<createdAt of the last item>. */
activity.get('/', async (c) => {
  const userId = currentUserId(c);
  const db = c.var.db;
  const limit = clampInt(c.req.query('limit'), 30, 1, 100);
  const before = clampInt(c.req.query('before'), 0, 0, Number.MAX_SAFE_INTEGER);
  const groupId = c.req.query('groupId') || null;
  if (groupId) await requireGroupMember(db, groupId, userId);

  const rows = await db
    .select({ activity: schema.activities, readAt: schema.activityRecipients.readAt })
    .from(schema.activityRecipients)
    .innerJoin(schema.activities, eq(schema.activities.id, schema.activityRecipients.activityId))
    .where(
      and(
        eq(schema.activityRecipients.userId, userId),
        before > 0 ? lt(schema.activities.createdAt, before) : undefined,
        groupId ? eq(schema.activities.groupId, groupId) : undefined,
      ),
    )
    .orderBy(desc(schema.activities.createdAt), desc(schema.activities.id))
    .limit(limit)
    .all();
  const unread = await db
    .select({ n: sql<number>`count(*)` })
    .from(schema.activityRecipients)
    .where(and(eq(schema.activityRecipients.userId, userId), isNull(schema.activityRecipients.readAt)))
    .get();
  const actors = await loadUsers(db, rows.map((r) => r.activity.actorId));
  return c.json({
    unread: unread?.n ?? 0,
    items: rows.map(({ activity: a, readAt }) => ({
      id: a.id,
      kind: a.kind,
      groupId: a.groupId,
      subjectId: a.subjectId,
      actor: actors.has(a.actorId) ? publicUser(actors.get(a.actorId)!) : null,
      data: a.data ? (JSON.parse(a.data) as unknown) : null,
      createdAt: a.createdAt,
      read: readAt !== null,
    })),
  });
});

/** Mark the feed read: everything, or a list of ids. */
activity.post('/read', async (c) => {
  const body = await jsonBody(c, z.object({ ids: z.array(z.string().max(64)).max(200).optional() }));
  const userId = currentUserId(c);
  const db = c.var.db;
  const now = Date.now();
  if (body.ids) {
    for (const part of chunks(body.ids)) {
      await db
        .update(schema.activityRecipients)
        .set({ readAt: now })
        .where(
          and(
            eq(schema.activityRecipients.userId, userId),
            inArray(schema.activityRecipients.activityId, part),
            isNull(schema.activityRecipients.readAt),
          ),
        )
        .run();
    }
  } else {
    await db
      .update(schema.activityRecipients)
      .set({ readAt: now })
      .where(and(eq(schema.activityRecipients.userId, userId), isNull(schema.activityRecipients.readAt)))
      .run();
  }
  return c.json({ ok: true });
});

// ------------------------------------------------------------ sync feed

const SYNC_PAGE = 500;

/**
 * Pull everything that changed after `since` (a cursor from the last pull).
 * The client stores the returned cursor and calls again while `more` is true.
 *
 * Scopes a user can read: their own user scope, and every group they are a
 * current member of (including a group that was just deleted, so the deletion
 * reaches them). Records come back already loaded, so one call brings a client
 * up to date.
 */
export const sync = new Hono<AppEnv>();
sync.use('*', requireUser);

sync.get('/', async (c) => {
  const userId = currentUserId(c);
  const db = c.var.db;
  const since = clampInt(c.req.query('since'), 0, 0, Number.MAX_SAFE_INTEGER);

  const memberships = await db
    .select({ id: schema.groupMembers.groupId })
    .from(schema.groupMembers)
    .where(and(eq(schema.groupMembers.userId, userId), isNull(schema.groupMembers.leftAt)))
    .all();
  const groupIds = memberships.map((m) => m.id);

  const scopeFilter = or(
    and(eq(schema.changes.scopeType, 'user'), eq(schema.changes.scopeId, userId)),
    groupIds.length > 0 ? and(eq(schema.changes.scopeType, 'group'), inArray(schema.changes.scopeId, groupIds)) : undefined,
  );
  const rows = await db
    .select()
    .from(schema.changes)
    .where(and(gt(schema.changes.seq, since), scopeFilter))
    .orderBy(schema.changes.seq)
    .limit(SYNC_PAGE + 1)
    .all();
  const more = rows.length > SYNC_PAGE;
  const page = more ? rows.slice(0, SYNC_PAGE) : rows;
  const cursor = page.length > 0 ? page[page.length - 1]!.seq : since;

  // Keep only the newest change per record.
  const latest = new Map<string, (typeof page)[number]>();
  for (const row of page) latest.set(`${row.entity}:${row.entityId}`, row);

  const expenseIds: string[] = [];
  const groupChanges: string[] = [];
  const comments: string[] = [];
  let friendsChanged = false;
  for (const row of latest.values()) {
    if (row.entity === 'expense') expenseIds.push(row.entityId);
    else if (row.entity === 'group') groupChanges.push(row.entityId);
    else if (row.entity === 'comments') comments.push(row.entityId);
    else if (row.entity === 'friends') friendsChanged = true;
  }

  // Expenses: send the current row (deleted ones too, with deletedAt), but only
  // ones this user may still see.
  const expenses: ExpensePayload[] = [];
  const removedExpenses: string[] = [];
  const visibleGroups = new Set(groupIds);
  for (const part of chunks(expenseIds)) {
    const found = await db.select().from(schema.expenses).where(inArray(schema.expenses.id, part)).all();
    const withShares = await withDetails(db, found);
    const byId = new Map(withShares.map((e) => [e.id, e]));
    for (const id of part) {
      const expense = byId.get(id);
      const visible =
        expense &&
        (expense.groupId ? visibleGroups.has(expense.groupId) : expense.shares.some((s) => s.userId === userId));
      if (visible) expenses.push(expense);
      else removedExpenses.push(id);
    }
  }

  // Groups: the full group (members, balances, debts), or "removed" when the
  // user is no longer in it or it was deleted.
  const groups: Awaited<ReturnType<typeof groupPayload>>[] = [];
  const removedGroups: string[] = [];
  for (const id of groupChanges) {
    const group = await loadGroup(db, id);
    if (group && !group.deletedAt && visibleGroups.has(id)) groups.push(await groupPayload(db, group));
    else removedGroups.push(id);
  }

  return c.json({ cursor, more, expenses, removedExpenses, groups, removedGroups, comments, friendsChanged });
});

// ------------------------------------------------------------ live updates

/**
 * Open a WebSocket for "something changed" pings. The browser sends the
 * session cookie with the upgrade; the apps send their bearer token.
 */
export const live = new Hono<AppEnv>();
live.get('/', requireUser, async (c) => {
  if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') throw new HTTPException(426, { message: 'expected_websocket' });
  // A cross-site page must not open a socket with this user's cookie.
  if (c.var.authKind === 'cookie' && c.req.header('Origin') !== appOrigin(c)) {
    throw new HTTPException(403, { message: 'bad_origin' });
  }
  const stub = c.env.LIVE.getByName(`user:${currentUserId(c)}`);
  return stub.fetch(c.req.raw);
});

export { loadExpense };
