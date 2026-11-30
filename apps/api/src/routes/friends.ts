import { formatAmount } from '@opensplit/core';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { AppEnv } from '../app-env';
import { loadUser } from '../auth/users';
import * as schema from '../db/schema';
import { areFriends, friendPair } from '../lib/access';
import { runBatch } from '../lib/batch';
import { listExpenses } from '../lib/expenses';
import { csvResponse, ledgerCsv } from '../lib/export';
import { isSettled, summarize } from '../lib/ledger';
import { inviteEmail, sendLater } from '../lib/mail';
import { friendshipStmts, loadUsers, personRefSchema, publicUser, resolvePeople } from '../lib/people';
import { appOrigin } from '../lib/origin';
import { activityStmts, changeStmts, friendIds, notify } from '../lib/records';
import { currentUserId, requireUser } from '../lib/session';
import { clampInt, jsonBody } from '../lib/validate';

export const friends = new Hono<AppEnv>();
friends.use('*', requireUser);

/** Friends with their balance (positive = they owe me), in every currency. */
friends.get('/', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const ids = await friendIds(db, me);
  const summary = await summarize(db, me);
  // People I share a balance with but who are no longer friends still show up.
  const all = [...new Set([...ids, ...summary.friends.keys()])];
  const users = await loadUsers(db, all);
  const list = all
    .map((id) => users.get(id))
    .filter((u): u is NonNullable<typeof u> => u !== undefined && !u.deletedAt)
    .map((u) => ({
      ...publicUser(u),
      isFriend: ids.includes(u.id),
      balance: summary.friends.get(u.id) ?? [],
      groups: summary.pairs
        .filter((p) => p.friendId === u.id)
        .map((p) => ({ groupId: p.groupId, currency: p.currency, amount: p.amount })),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return c.json({ friends: list });
});

/** Add friends by email (unknown addresses become placeholders and get an invite) or by name. */
friends.post('/', async (c) => {
  const body = await jsonBody(c, z.object({ people: z.array(personRefSchema).min(1).max(50) }));
  const me = currentUserId(c);
  const db = c.var.db;
  const actor = await loadUser(db, me);
  if (body.people.some((p) => 'userId' in p)) throw new HTTPException(400, { message: 'bad_request' });
  const { people, stmts } = await resolvePeople(db, me, body.people);
  if (people.length === 0) return c.json({ friends: [] });
  const ids = people.map((p) => p.userId);
  await runBatch(db, [
    ...stmts,
    ...friendshipStmts(
      db,
      ids.map((id) => [me, id] as [string, string]),
    ),
    ...changeStmts(
      db,
      [me, ...ids].map((id) => ({ type: 'user' as const, id })),
      'friends',
      'list',
    ),
    ...activityStmts(db, {
      kind: 'friend_added',
      actorId: me,
      groupId: null,
      data: { friends: people.map((p) => ({ id: p.userId, name: p.name })) },
      recipients: ids,
    }),
  ]);
  notify(c, [me, ...ids]);
  sendLater(
    c,
    people.filter((p) => p.isPlaceholder && p.email).map((p) => inviteEmail(c, p.email!, actor.name)),
  );
  const users = await loadUsers(db, ids);
  return c.json({ friends: ids.map((id) => publicUser(users.get(id)!)) }, 201);
});

friends.get('/:id', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  const summary = await summarize(db, me);
  const friend = summary.friends.has(id) || (await areFriends(db, me, id));
  if (!friend) throw new HTTPException(404, { message: 'not_found' });
  const user = (await loadUsers(db, [id])).get(id);
  if (!user || user.deletedAt) throw new HTTPException(404, { message: 'not_found' });
  const expenses = await listExpenses(db, me, {
    groupId: null,
    friendId: id,
    deleted: false,
    limit: clampInt(c.req.query('limit'), 50, 1, 200),
    offset: clampInt(c.req.query('offset'), 0, 0, 1_000_000),
  });
  return c.json({
    friend: publicUser(user),
    balance: summary.friends.get(id) ?? [],
    groups: summary.pairs.filter((p) => p.friendId === id).map((p) => ({ groupId: p.groupId, currency: p.currency, amount: p.amount })),
    expenses,
  });
});

/** Every live expense shared with one friend (in groups and outside them) as CSV. */
friends.get('/:id/export.csv', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  const summary = await summarize(db, me);
  if (!summary.friends.has(id) && !(await areFriends(db, me, id))) throw new HTTPException(404, { message: 'not_found' });
  const users = await loadUsers(db, [me, id]);
  if (!users.get(id) || users.get(id)!.deletedAt) throw new HTTPException(404, { message: 'not_found' });
  const expenses = await listExpenses(db, me, { groupId: null, friendId: id, deleted: false, limit: 100_000, offset: 0 });
  const people = [publicUser(users.get(me)!), publicUser(users.get(id)!)];
  return csvResponse(ledgerCsv(people, expenses), `${users.get(id)!.name}-${new Date().toISOString().slice(0, 10)}`);
});

const REMIND_EVERY = 24 * 60 * 60 * 1000;

/** Email a friend a reminder of what they owe you. At most once a day per friend. */
friends.post('/:id/remind', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  const summary = await summarize(db, me);
  const owed = (summary.friends.get(id) ?? []).filter((a) => a.amount > 0);
  if (owed.length === 0) throw new HTTPException(409, { message: 'nothing_owed' });
  const friend = (await loadUsers(db, [id])).get(id);
  if (!friend || friend.deletedAt) throw new HTTPException(404, { message: 'not_found' });
  if (!friend.email) throw new HTTPException(409, { message: 'no_email' });

  const recent = await db
    .select({ id: schema.activities.id })
    .from(schema.activities)
    .where(
      and(
        eq(schema.activities.actorId, me),
        eq(schema.activities.kind, 'reminder_sent'),
        eq(schema.activities.subjectId, id),
        gt(schema.activities.createdAt, Date.now() - REMIND_EVERY),
      ),
    )
    .get();
  if (recent) throw new HTTPException(429, { message: 'reminded_recently' });

  const actor = await loadUser(db, me);
  const text = owed.map((a) => `${formatAmount(a.amount, a.currency)} ${a.currency}`).join(' and ');
  await runBatch(db, [
    ...activityStmts(db, {
      kind: 'reminder_sent',
      actorId: me,
      groupId: null,
      subjectId: id,
      data: { amounts: owed },
      recipients: [id],
    }),
  ]);
  notify(c, [id]);
  sendLater(c, [
    {
      to: friend.email,
      subject: `${actor.name} sent you a reminder on ${c.env.RP_NAME}`,
      text: [
        `Hi ${friend.name},`,
        '',
        `${actor.name} sent you a friendly reminder: you owe them ${text}.`,
        '',
        `See the details and settle up: ${appOrigin(c)}/friends/${me}`,
      ].join('\n'),
    },
  ]);
  return c.json({ ok: true });
});

/** Remove a friend. Only when you are settled up with them everywhere. */
friends.delete('/:id', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  if (!(await areFriends(db, me, id))) throw new HTTPException(404, { message: 'not_found' });
  const summary = await summarize(db, me);
  if (!isSettled(summary.friends.get(id))) throw new HTTPException(409, { message: 'not_settled' });
  const [userA, userB] = friendPair(me, id);
  await runBatch(db, [
    db
      .update(schema.friendships)
      .set({ deletedAt: Date.now() })
      .where(and(eq(schema.friendships.userA, userA), eq(schema.friendships.userB, userB), isNull(schema.friendships.deletedAt))),
    ...changeStmts(
      db,
      [me, id].map((u) => ({ type: 'user' as const, id: u })),
      'friends',
      'list',
    ),
  ]);
  notify(c, [me, id]);
  return c.json({ ok: true });
});
