import { netBalances } from '@opensplit/core';
import { and, eq, gt, inArray, isNotNull, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { AppEnv } from '../app-env';
import { loadUser } from '../auth/users';
import * as schema from '../db/schema';
import { requireGroupMember } from '../lib/access';
import { chunks, runBatch, type Stmt } from '../lib/batch';
import { listExpenses } from '../lib/expenses';
import { defaultSplitSchema, groupPayload, loadGroup } from '../lib/groups';
import { newId, newToken, sha256 } from '../lib/ids';
import { appOrigin } from '../lib/origin';
import { groupEntries, summarize } from '../lib/ledger';
import { inviteEmail, sendLater } from '../lib/mail';
import { csvResponse, ledgerCsv } from '../lib/export';
import {
  addMemberStmts,
  loadUsers,
  myGroupIds,
  personRefSchema,
  publicUser,
  resolvePeople,
  type ResolvedPerson,
} from '../lib/people';
import { activityStmts, changeStmts, groupMemberIds, notify, type Scope } from '../lib/records';
import { currentUserId, requireUser } from '../lib/session';
import { clampInt, currencySchema, jsonBody } from '../lib/validate';

const INVITE_TTL = 30 * 24 * 60 * 60 * 1000;
const groupType = z.enum(['home', 'trip', 'couple', 'other']);
const userScopes = (ids: readonly string[]): Scope[] => ids.map((id) => ({ type: 'user', id }));

export const groups = new Hono<AppEnv>();
groups.use('*', requireUser);

/** Invite emails for people who have not signed up yet. */
function invitesFor(c: Parameters<typeof sendLater>[0], people: ResolvedPerson[], inviter: string, groupName: string) {
  return people
    .filter((p) => p.isPlaceholder && p.email)
    .map((p) => inviteEmail(c, p.email!, inviter, { groupName }));
}

groups.get('/', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const ids = await myGroupIds(db, me);
  const summary = await summarize(db, me);
  const rows: (typeof schema.groups.$inferSelect)[] = [];
  for (const part of chunks(ids)) rows.push(...(await db.select().from(schema.groups).where(inArray(schema.groups.id, part)).all()));
  rows.sort((a, b) => b.updatedAt - a.updatedAt);
  return c.json({
    groups: rows.map((g) => ({
      id: g.id,
      name: g.name,
      type: g.type,
      simplifyDebts: g.simplifyDebts,
      coverKey: g.coverKey,
      defaultCurrency: g.defaultCurrency,
      version: g.version,
      updatedAt: g.updatedAt,
      balance: summary.groups.get(g.id) ?? [],
    })),
  });
});

groups.post('/', async (c) => {
  const body = await jsonBody(
    c,
    z.object({
      name: z.string().trim().min(1).max(100),
      type: groupType.default('other'),
      simplifyDebts: z.boolean().default(true),
      defaultCurrency: currencySchema.nullable().optional(),
      members: z.array(personRefSchema).max(100).default([]),
    }),
  );
  const me = currentUserId(c);
  const db = c.var.db;
  const actor = await loadUser(db, me);
  const { people, stmts: personStmts } = await resolvePeople(db, me, body.members);
  const id = newId();
  const now = Date.now();
  const memberIds = [me, ...people.map((p) => p.userId)];

  const stmts: Stmt[] = [
    ...personStmts,
    db.insert(schema.groups).values({
      id,
      name: body.name,
      type: body.type,
      simplifyDebts: body.simplifyDebts,
      defaultCurrency: body.defaultCurrency ?? null,
      createdBy: me,
      createdAt: now,
      updatedAt: now,
    }),
    ...(await addMemberStmts(db, id, memberIds)),
    ...changeStmts(db, [{ type: 'group', id }, ...userScopes(memberIds)], 'group', id),
    ...changeStmts(db, userScopes(memberIds), 'friends', 'list'),
    ...activityStmts(db, {
      kind: 'group_created',
      actorId: me,
      groupId: id,
      subjectId: id,
      data: { name: body.name },
      recipients: memberIds,
    }),
  ];
  await runBatch(db, stmts);
  notify(c, memberIds);
  sendLater(c, invitesFor(c, people, actor.name, body.name));
  return c.json(await groupPayload(db, (await loadGroup(db, id))!), 201);
});

groups.get('/:id', async (c) => {
  const id = c.req.param('id');
  await requireGroupMember(c.var.db, id, currentUserId(c));
  return c.json(await groupPayload(c.var.db, (await loadGroup(c.var.db, id))!));
});

groups.patch('/:id', async (c) => {
  const body = await jsonBody(
    c,
    z.object({
      name: z.string().trim().min(1).max(100).optional(),
      type: groupType.optional(),
      simplifyDebts: z.boolean().optional(),
      whiteboard: z.string().max(10_000).nullable().optional(),
      defaultCurrency: currencySchema.nullable().optional(),
      defaultSplit: defaultSplitSchema.nullable().optional(),
    }),
  );
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  await requireGroupMember(db, id, me);
  const group = (await loadGroup(db, id))!;
  const { defaultSplit, ...rest } = body;
  const fields: Record<string, unknown> = { ...rest };
  if (defaultSplit !== undefined) fields.defaultSplit = defaultSplit ? JSON.stringify(defaultSplit) : null;
  const changed = Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== undefined && group[key as keyof typeof group] !== value));
  if (Object.keys(changed).length === 0) return c.json(await groupPayload(db, group));

  const members = await groupMemberIds(db, id);
  await runBatch(db, [
    db
      .update(schema.groups)
      .set({ ...changed, version: group.version + 1, updatedAt: Date.now() })
      .where(eq(schema.groups.id, id)),
    ...changeStmts(db, [{ type: 'group', id }], 'group', id),
    ...activityStmts(db, {
      kind: 'group_updated',
      actorId: me,
      groupId: id,
      subjectId: id,
      // The whiteboard text stays out of the feed; only the fact that it changed.
      data: { fields: Object.keys(changed), ...('simplifyDebts' in changed ? { simplifyDebts: changed.simplifyDebts } : {}), ...('name' in changed ? { name: changed.name } : {}) },
      recipients: members,
    }),
  ]);
  notify(c, members);
  return c.json(await groupPayload(db, (await loadGroup(db, id))!));
});

groups.post('/:id/members', async (c) => {
  const body = await jsonBody(c, z.object({ people: z.array(personRefSchema).min(1).max(100) }));
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  await requireGroupMember(db, id, me);
  const group = (await loadGroup(db, id))!;
  const actor = await loadUser(db, me);
  const current = new Set(await groupMemberIds(db, id));
  const { people, stmts: personStmts } = await resolvePeople(db, me, body.people);
  const added = people.filter((p) => !current.has(p.userId));
  if (added.length === 0) return c.json(await groupPayload(db, group));
  const addedIds = added.map((p) => p.userId);
  const everyone = [...current, ...addedIds];

  await runBatch(db, [
    ...personStmts,
    ...(await addMemberStmts(db, id, addedIds)),
    db.update(schema.groups).set({ version: group.version + 1, updatedAt: Date.now() }).where(eq(schema.groups.id, id)),
    ...changeStmts(db, [{ type: 'group', id }, ...userScopes(addedIds)], 'group', id),
    ...changeStmts(db, userScopes(everyone), 'friends', 'list'),
    ...activityStmts(db, {
      kind: 'member_added',
      actorId: me,
      groupId: id,
      subjectId: id,
      data: { name: group.name, members: added.map((p) => ({ id: p.userId, name: p.name })) },
      recipients: everyone,
    }),
  ]);
  notify(c, everyone);
  sendLater(c, invitesFor(c, added, actor.name, group.name));
  return c.json(await groupPayload(db, (await loadGroup(db, id))!));
});

/** Remove a member, or leave (the member is yourself). Only when that person is settled up in this group. */
groups.delete('/:id/members/:userId', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  const target = c.req.param('userId');
  await requireGroupMember(db, id, me);
  const members = await groupMemberIds(db, id);
  if (!members.includes(target)) throw new HTTPException(404, { message: 'not_found' });
  const balances = netBalances(await groupEntries(db, id));
  if (balances.some((b) => b.user === target && b.net !== 0)) throw new HTTPException(409, { message: 'not_settled' });
  const group = (await loadGroup(db, id))!;
  const now = Date.now();

  await runBatch(db, [
    db
      .update(schema.groupMembers)
      .set({ leftAt: now })
      .where(and(eq(schema.groupMembers.groupId, id), eq(schema.groupMembers.userId, target))),
    db.update(schema.groups).set({ version: group.version + 1, updatedAt: now }).where(eq(schema.groups.id, id)),
    ...changeStmts(db, [{ type: 'group', id }], 'group', id),
    ...changeStmts(db, userScopes([target]), 'group', id, 'delete'),
    ...activityStmts(db, {
      kind: target === me ? 'member_left' : 'member_removed',
      actorId: me,
      groupId: id,
      subjectId: target,
      data: { name: group.name },
      recipients: members,
    }),
  ]);
  notify(c, members);
  return c.json({ ok: true });
});

/** Delete a group (soft: any member can restore it). */
groups.delete('/:id', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  await requireGroupMember(db, id, me);
  const group = (await loadGroup(db, id))!;
  const members = await groupMemberIds(db, id);
  const now = Date.now();
  await runBatch(db, [
    db.update(schema.groups).set({ deletedAt: now, version: group.version + 1, updatedAt: now }).where(eq(schema.groups.id, id)),
    ...changeStmts(db, [{ type: 'group', id }], 'group', id, 'delete'),
    ...activityStmts(db, { kind: 'group_deleted', actorId: me, groupId: id, subjectId: id, data: { name: group.name }, recipients: members }),
  ]);
  notify(c, members);
  return c.json({ ok: true });
});

groups.post('/:id/restore', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  const membership = await db
    .select({ userId: schema.groupMembers.userId })
    .from(schema.groupMembers)
    .innerJoin(schema.groups, eq(schema.groups.id, schema.groupMembers.groupId))
    .where(
      and(
        eq(schema.groupMembers.groupId, id),
        eq(schema.groupMembers.userId, me),
        isNull(schema.groupMembers.leftAt),
        isNotNull(schema.groups.deletedAt),
      ),
    )
    .get();
  if (!membership) throw new HTTPException(404, { message: 'not_found' });
  const group = (await loadGroup(db, id))!;
  const members = await groupMemberIds(db, id);
  const now = Date.now();
  await runBatch(db, [
    db.update(schema.groups).set({ deletedAt: null, version: group.version + 1, updatedAt: now }).where(eq(schema.groups.id, id)),
    ...changeStmts(db, [{ type: 'group', id }, ...userScopes(members)], 'group', id),
    ...activityStmts(db, { kind: 'group_restored', actorId: me, groupId: id, subjectId: id, data: { name: group.name }, recipients: members }),
  ]);
  notify(c, members);
  return c.json(await groupPayload(db, (await loadGroup(db, id))!));
});

groups.get('/:id/expenses', async (c) => {
  const me = currentUserId(c);
  const id = c.req.param('id');
  await requireGroupMember(c.var.db, id, me);
  const expenses = await listExpenses(c.var.db, me, {
    groupId: id,
    friendId: null,
    deleted: c.req.query('deleted') === '1',
    limit: clampInt(c.req.query('limit'), 50, 1, 200),
    offset: clampInt(c.req.query('offset'), 0, 0, 1_000_000),
  });
  return c.json({ expenses });
});

/** Every live expense and payment in the group as a CSV file. */
groups.get('/:id/export.csv', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  await requireGroupMember(db, id, me);
  const group = (await loadGroup(db, id))!;
  const payload = await groupPayload(db, group);
  const expenses = await listExpenses(db, me, { groupId: id, friendId: null, deleted: false, limit: 100_000, offset: 0 });
  const inExpenses = new Set(expenses.flatMap((e) => e.shares.map((s) => s.userId)));
  const known = [...payload.members, ...payload.formerMembers];
  const missing = [...inExpenses].filter((uid) => !known.some((p) => p.id === uid));
  const extra = [...(await loadUsers(db, missing)).values()].map(publicUser);
  return csvResponse(ledgerCsv([...known, ...extra], expenses), `${group.name}-${new Date().toISOString().slice(0, 10)}`);
});

// ------------------------------------------------------------ invite links

/** Make a new invite link. Older links for the group stop working ("reset link"). */
groups.post('/:id/invite', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  await requireGroupMember(db, id, me);
  const token = newToken();
  const now = Date.now();
  await runBatch(db, [
    db
      .update(schema.invites)
      .set({ revokedAt: now })
      .where(and(eq(schema.invites.groupId, id), isNull(schema.invites.revokedAt), isNull(schema.invites.email))),
    db.insert(schema.invites).values({
      id: newId(),
      tokenHash: await sha256(token),
      inviterId: me,
      groupId: id,
      createdAt: now,
      expiresAt: now + INVITE_TTL,
    }),
  ]);
  return c.json({ token, url: `${appOrigin(c)}/invite/${token}`, expiresAt: now + INVITE_TTL }, 201);
});

groups.delete('/:id/invite', async (c) => {
  const id = c.req.param('id');
  await requireGroupMember(c.var.db, id, currentUserId(c));
  await c.var.db
    .update(schema.invites)
    .set({ revokedAt: Date.now() })
    .where(and(eq(schema.invites.groupId, id), isNull(schema.invites.revokedAt)))
    .run();
  return c.json({ ok: true });
});

export const invites = new Hono<AppEnv>();

async function liveInvite(c: Parameters<typeof currentUserId>[0], token: string) {
  const row = await c.var.db
    .select({ invite: schema.invites, group: schema.groups, inviter: schema.users })
    .from(schema.invites)
    .innerJoin(schema.groups, eq(schema.groups.id, schema.invites.groupId))
    .innerJoin(schema.users, eq(schema.users.id, schema.invites.inviterId))
    .where(
      and(
        eq(schema.invites.tokenHash, await sha256(token)),
        isNull(schema.invites.revokedAt),
        gt(schema.invites.expiresAt, Date.now()),
        isNull(schema.groups.deletedAt),
      ),
    )
    .get();
  if (!row) throw new HTTPException(404, { message: 'not_found' });
  return row;
}

/** Public preview for the invite page: only the group's name and who invited you. */
invites.get('/:token', async (c) => {
  const row = await liveInvite(c, c.req.param('token'));
  const members = await groupMemberIds(c.var.db, row.group.id);
  return c.json({
    group: { id: row.group.id, name: row.group.name, type: row.group.type, memberCount: members.length },
    inviter: { name: row.inviter.name },
  });
});

invites.post('/:token/accept', requireUser, async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const row = await liveInvite(c, c.req.param('token'));
  const id = row.group.id;
  const current = await groupMemberIds(db, id);
  if (!current.includes(me)) {
    const everyone = [...current, me];
    await runBatch(db, [
      ...(await addMemberStmts(db, id, [me])),
      db.update(schema.groups).set({ version: row.group.version + 1, updatedAt: Date.now() }).where(eq(schema.groups.id, id)),
      ...changeStmts(db, [{ type: 'group', id }, { type: 'user', id: me }], 'group', id),
      ...changeStmts(db, userScopes(everyone), 'friends', 'list'),
      ...activityStmts(db, {
        kind: 'member_joined',
        actorId: me,
        groupId: id,
        subjectId: me,
        data: { name: row.group.name, via: 'link' },
        recipients: everyone,
      }),
    ]);
    notify(c, everyone);
  }
  return c.json(await groupPayload(db, (await loadGroup(db, id))!));
});
