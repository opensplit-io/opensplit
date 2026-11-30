import { parseAmount, paymentLines, type ExpenseInput, type ExpenseLine } from '@opensplit/core';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { AppEnv } from '../app-env';
import * as schema from '../db/schema';
import { requireExpenseAccess, requireGroupMember, areFriends } from '../lib/access';
import { isUniqueViolation, runBatch, type Stmt } from '../lib/batch';
import {
  activityData,
  checkDate,
  checkParticipants,
  compute,
  createExpenseSchema,
  createPaymentSchema,
  inputUsers,
  ledgerStmts,
  lineUsers,
  listExpenses,
  loadExpense,
  snapshot,
  updateExpenseSchema,
  type ExpensePayload,
  type ExpenseRow,
  type PaymentInput,
} from '../lib/expenses';
import { newId } from '../lib/ids';
import { loadUsers, publicUser } from '../lib/people';
import { activityStmts, changeStmts, groupMemberIds, notify, type Scope } from '../lib/records';
import { currentUserId, requireUser } from '../lib/session';
import { clampInt, jsonBody } from '../lib/validate';

type Ctx = Context<AppEnv>;

/**
 * Who hears about a change to an expense: the group (scope) and its members,
 * or, for a non-group expense, each person in it.
 */
async function audience(c: Ctx, groupId: string | null, people: readonly string[]): Promise<{ scopes: Scope[]; users: string[] }> {
  if (groupId) {
    const members = await groupMemberIds(c.var.db, groupId);
    return { scopes: [{ type: 'group', id: groupId }], users: [...new Set([...members, ...people])] };
  }
  const users = [...new Set(people)];
  return { scopes: users.map((id) => ({ type: 'user' as const, id })), users };
}

function merge(a: { scopes: Scope[]; users: string[] }, b: { scopes: Scope[]; users: string[] }) {
  return { scopes: [...a.scopes, ...b.scopes], users: [...new Set([...a.users, ...b.users])] };
}

async function respond(c: Ctx, id: string, status: 200 | 201 = 200) {
  return c.json((await loadExpense(c.var.db, id))!, status);
}

/** Run a write batch; a lost race on the revision index (two edits from one version) is a 409. */
async function commit(c: Ctx, stmts: Stmt[]): Promise<void> {
  try {
    await runBatch(c.var.db, stmts);
  } catch (error) {
    if (isUniqueViolation(error)) throw new HTTPException(409, { message: 'version_conflict' });
    throw error;
  }
}

/** A client-made id that already exists: the same request again (offline retry) returns the saved row. */
async function existingForRetry(c: Ctx, id: string | undefined): Promise<ExpenseRow | null> {
  if (!id) return null;
  const row = await c.var.db.select().from(schema.expenses).where(eq(schema.expenses.id, id)).get();
  if (!row) return null;
  if (row.createdBy !== currentUserId(c)) throw new HTTPException(409, { message: 'id_taken' });
  return row;
}

async function insertWithRetry(c: Ctx, id: string, stmts: Stmt[]): Promise<boolean> {
  try {
    await runBatch(c.var.db, stmts);
    return true;
  } catch (error) {
    // Two copies of the same offline write raced: the other one won.
    if (isUniqueViolation(error) && (await existingForRetry(c, id))) return false;
    throw error;
  }
}

// ------------------------------------------------------------ expenses

export const expenses = new Hono<AppEnv>();
expenses.use('*', requireUser);

/** Every expense the user can see, or one group's, or the ones shared with one friend. */
expenses.get('/', async (c) => {
  const me = currentUserId(c);
  const groupId = c.req.query('groupId') || null;
  if (groupId) await requireGroupMember(c.var.db, groupId, me);
  const list = await listExpenses(c.var.db, me, {
    groupId,
    friendId: c.req.query('friendId') || null,
    deleted: c.req.query('deleted') === '1',
    limit: clampInt(c.req.query('limit'), 50, 1, 200),
    offset: clampInt(c.req.query('offset'), 0, 0, 1_000_000),
    search: c.req.query('q')?.trim().slice(0, 100) || undefined,
  });
  return c.json({ expenses: list });
});

expenses.post('/', async (c) => {
  const body = await jsonBody(c, createExpenseSchema);
  const { id, created } = await createExpense(c, body);
  return respond(c, id, created ? 201 : 200);
});

/**
 * Create an expense (also used by "save a receipt"). Returns the id and
 * whether it is new; a retry of an offline write returns the saved one.
 */
export async function createExpense(
  c: Ctx,
  body: z.infer<typeof createExpenseSchema>,
  extra: { receiptKey?: string | null } = {},
): Promise<{ id: string; created: boolean }> {
  const me = currentUserId(c);
  const db = c.var.db;

  const retry = await existingForRetry(c, body.id);
  if (retry) return { id: retry.id, created: false };

  const groupId = body.groupId ?? null;
  if (groupId) await requireGroupMember(db, groupId, me);
  const input = body.input as ExpenseInput;
  const result = compute(input);
  await checkParticipants(db, me, groupId, inputUsers(input));
  const date = checkDate(body.date);

  const id = body.id ?? newId();
  const now = Date.now();
  const row = {
    id,
    groupId,
    description: body.description,
    currency: input.currency,
    total: result.total,
    date,
    category: body.category ?? 'general',
    notes: body.notes ?? null,
    isPayment: false,
    splitKind: input.split.kind,
    input: JSON.stringify(input),
    repeat: body.repeat ?? 'once',
    receiptKey: extra.receiptKey ?? null,
    createdBy: me,
    createdAt: now,
    updatedAt: now,
  } as const;
  const who = await audience(c, groupId, lineUsers(result.lines));
  const created = await insertWithRetry(c, id, [
    db.insert(schema.expenses).values(row),
    ...ledgerStmts(db, id, result.lines, input),
    ...changeStmts(db, who.scopes, 'expense', id),
    ...activityStmts(db, {
      kind: 'expense_added',
      actorId: me,
      groupId,
      subjectId: id,
      data: activityData(row, result.lines),
      recipients: who.users,
    }),
  ]);
  if (created) notify(c, who.users);
  return { id, created };
}

expenses.get('/:id', async (c) => {
  const me = currentUserId(c);
  await requireExpenseAccess(c.var.db, c.req.param('id'), me);
  return respond(c, c.req.param('id'));
});

expenses.patch('/:id', async (c) => {
  const body = await jsonBody(c, updateExpenseSchema);
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  const current = await requireExpenseAccess(db, id, me);
  if (current.deletedAt) throw new HTTPException(409, { message: 'deleted' });
  if (current.version !== body.version) throw new HTTPException(409, { message: 'version_conflict' });
  if (current.isPayment ? body.input !== undefined : body.payment !== undefined) {
    throw new HTTPException(400, { message: 'bad_request' });
  }
  const before = (await loadExpense(db, id))!;
  const oldPeople = before.shares.map((s) => s.userId);

  const groupId = body.groupId === undefined ? current.groupId : body.groupId;
  if (groupId && groupId !== current.groupId) await requireGroupMember(db, groupId, me);

  // Work out the new ledger.
  let lines: ExpenseLine[];
  let stored: ExpenseInput | PaymentInput;
  let total: number;
  let currency: string;
  if (current.isPayment) {
    const old = JSON.parse(current.input) as PaymentInput;
    const next: PaymentInput = { ...old, ...body.payment, kind: 'payment' };
    lines = paymentLines(next.from, next.to, parseAmount(next.amount, next.currency));
    await checkPaymentPeople(c, groupId, next.from, next.to, new Set(oldPeople));
    stored = next;
    total = lines[0]!.paid;
    currency = next.currency;
  } else {
    const input = (body.input ?? JSON.parse(current.input)) as ExpenseInput;
    const result = compute(input);
    // People already in the expense may stay even if they have left the group since.
    await checkParticipants(db, me, groupId, inputUsers(input), groupId === current.groupId ? new Set(oldPeople) : new Set());
    lines = result.lines;
    stored = input;
    total = result.total;
    currency = input.currency;
  }
  const date = body.date === undefined ? current.date : checkDate(body.date);

  const now = Date.now();
  const update = {
    groupId,
    description: body.description ?? current.description,
    currency,
    total,
    date,
    category: body.category ?? current.category,
    notes: body.notes === undefined ? current.notes : body.notes,
    splitKind: current.isPayment ? ('payment' as const) : (stored as ExpenseInput).split.kind,
    input: JSON.stringify(stored),
    repeat: body.repeat ?? current.repeat,
    updatedBy: me,
    version: current.version + 1,
    updatedAt: now,
  };
  const who = merge(await audience(c, current.groupId, oldPeople), await audience(c, groupId, lineUsers(lines)));
  await commit(c, [
    db.insert(schema.expenseRevisions).values({
      id: newId(),
      expenseId: id,
      version: current.version,
      action: 'updated',
      snapshot: snapshot(before),
      changedBy: me,
      createdAt: now,
    }),
    db
      .update(schema.expenses)
      .set(update)
      .where(and(eq(schema.expenses.id, id), eq(schema.expenses.version, current.version))),
    ...ledgerStmts(db, id, lines, current.isPayment ? null : (stored as ExpenseInput)),
    ...changeStmts(db, who.scopes, 'expense', id),
    ...activityStmts(db, {
      kind: current.isPayment ? 'payment_updated' : 'expense_updated',
      actorId: me,
      groupId,
      subjectId: id,
      data: { ...activityData({ ...update, isPayment: current.isPayment }, lines), changed: changedFields(before, update) },
      recipients: who.users,
    }),
  ]);
  notify(c, who.users);
  return respond(c, id);
});

function changedFields(before: ExpensePayload, after: Record<string, unknown>): string[] {
  const keys = ['groupId', 'description', 'total', 'currency', 'date', 'category', 'notes', 'repeat', 'input'] as const;
  return keys.filter((key) => {
    const old = key === 'input' ? JSON.stringify(before.input) : before[key];
    return old !== after[key];
  });
}

expenses.delete('/:id', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  const current = await requireExpenseAccess(db, id, me);
  if (current.deletedAt) return c.json({ ok: true });
  const before = (await loadExpense(db, id))!;
  const people = before.shares.map((s) => s.userId);
  const who = await audience(c, current.groupId, people);
  const now = Date.now();
  await commit(c, [
    db.insert(schema.expenseRevisions).values({
      id: newId(),
      expenseId: id,
      version: current.version,
      action: 'deleted',
      snapshot: snapshot(before),
      changedBy: me,
      createdAt: now,
    }),
    db
      .update(schema.expenses)
      .set({ deletedAt: now, updatedBy: me, version: current.version + 1, updatedAt: now })
      .where(and(eq(schema.expenses.id, id), eq(schema.expenses.version, current.version))),
    ...changeStmts(db, who.scopes, 'expense', id, 'delete'),
    ...activityStmts(db, {
      kind: current.isPayment ? 'payment_deleted' : 'expense_deleted',
      actorId: me,
      groupId: current.groupId,
      subjectId: id,
      data: activityData(current, before.shares.map((s) => ({ user: s.userId, paid: s.paid, owed: s.owed, net: s.net }))),
      recipients: who.users,
    }),
  ]);
  notify(c, who.users);
  return c.json({ ok: true });
});

expenses.post('/:id/restore', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  const current = await requireExpenseAccess(db, id, me);
  if (!current.deletedAt) return respond(c, id);
  const before = (await loadExpense(db, id))!;
  const people = before.shares.map((s) => s.userId);
  const who = await audience(c, current.groupId, people);
  const now = Date.now();
  await commit(c, [
    db.insert(schema.expenseRevisions).values({
      id: newId(),
      expenseId: id,
      version: current.version,
      action: 'restored',
      snapshot: snapshot(before),
      changedBy: me,
      createdAt: now,
    }),
    db
      .update(schema.expenses)
      .set({ deletedAt: null, updatedBy: me, version: current.version + 1, updatedAt: now })
      .where(and(eq(schema.expenses.id, id), eq(schema.expenses.version, current.version))),
    ...changeStmts(db, who.scopes, 'expense', id),
    ...activityStmts(db, {
      kind: current.isPayment ? 'payment_restored' : 'expense_restored',
      actorId: me,
      groupId: current.groupId,
      subjectId: id,
      data: activityData(current, before.shares.map((s) => ({ user: s.userId, paid: s.paid, owed: s.owed, net: s.net }))),
      recipients: who.users,
    }),
  ]);
  notify(c, who.users);
  return respond(c, id);
});

/** Edit history: each saved version before a change, newest first. */
expenses.get('/:id/history', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  await requireExpenseAccess(db, id, me);
  const rows = await db
    .select()
    .from(schema.expenseRevisions)
    .where(eq(schema.expenseRevisions.expenseId, id))
    .orderBy(desc(schema.expenseRevisions.version))
    .all();
  const users = await loadUsers(db, rows.map((r) => r.changedBy));
  return c.json({
    history: rows.map((r) => ({
      version: r.version,
      action: r.action,
      changedBy: users.has(r.changedBy) ? publicUser(users.get(r.changedBy)!) : null,
      createdAt: r.createdAt,
      before: JSON.parse(r.snapshot) as unknown,
    })),
  });
});

// ------------------------------------------------------------ comments

expenses.get('/:id/comments', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  await requireExpenseAccess(db, id, me);
  const rows = await db
    .select()
    .from(schema.comments)
    .where(and(eq(schema.comments.expenseId, id), isNull(schema.comments.deletedAt)))
    .orderBy(asc(schema.comments.createdAt))
    .all();
  const users = await loadUsers(db, rows.map((r) => r.userId));
  return c.json({
    comments: rows.map((r) => ({
      id: r.id,
      body: r.body,
      createdAt: r.createdAt,
      user: users.has(r.userId) ? publicUser(users.get(r.userId)!) : null,
    })),
  });
});

expenses.post('/:id/comments', async (c) => {
  const body = await jsonBody(c, z.object({ body: z.string().trim().min(1).max(2000) }));
  const me = currentUserId(c);
  const db = c.var.db;
  const id = c.req.param('id');
  const expense = await requireExpenseAccess(db, id, me);
  const payload = (await loadExpense(db, id))!;
  const who = await audience(c, expense.groupId, payload.shares.map((s) => s.userId));
  const commentId = newId();
  const now = Date.now();
  await runBatch(db, [
    db.insert(schema.comments).values({ id: commentId, expenseId: id, userId: me, body: body.body, createdAt: now }),
    ...changeStmts(db, who.scopes, 'comments', id),
    ...activityStmts(db, {
      kind: 'comment_added',
      actorId: me,
      groupId: expense.groupId,
      subjectId: id,
      data: { description: expense.description, comment: body.body.slice(0, 200) },
      // Only the people in the expense hear about a comment, not the whole group.
      recipients: [...new Set([...payload.shares.map((s) => s.userId), expense.createdBy])],
    }),
  ]);
  notify(c, who.users);
  return c.json({ id: commentId, body: body.body, createdAt: now }, 201);
});

export const comments = new Hono<AppEnv>();
comments.use('*', requireUser);

/** Delete your own comment. */
comments.delete('/:id', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const row = await db.select().from(schema.comments).where(eq(schema.comments.id, c.req.param('id'))).get();
  if (!row || row.deletedAt) throw new HTTPException(404, { message: 'not_found' });
  const expense = await requireExpenseAccess(db, row.expenseId, me);
  if (row.userId !== me) throw new HTTPException(403, { message: 'forbidden' });
  const payload = (await loadExpense(db, row.expenseId))!;
  const who = await audience(c, expense.groupId, payload.shares.map((s) => s.userId));
  await runBatch(db, [
    db.update(schema.comments).set({ deletedAt: Date.now() }).where(eq(schema.comments.id, row.id)),
    ...changeStmts(db, who.scopes, 'comments', row.expenseId),
  ]);
  notify(c, who.users);
  return c.json({ ok: true });
});

// ------------------------------------------------------------ payments (settle up)

/**
 * Who may be in a payment. Group: both people are current members (people
 * already in it may stay on edit). Non-group: the actor is one of the two and
 * the other is a friend.
 */
async function checkPaymentPeople(c: Ctx, groupId: string | null, from: string, to: string, alreadyIn: ReadonlySet<string> = new Set()) {
  const me = currentUserId(c);
  if (from === to) throw new HTTPException(400, { message: 'duplicate_user' });
  if (groupId) {
    const members = new Set(await groupMemberIds(c.var.db, groupId));
    for (const user of [from, to]) {
      if (!members.has(user) && !alreadyIn.has(user)) throw new HTTPException(400, { message: 'not_a_member' });
    }
    return;
  }
  if (from !== me && to !== me) throw new HTTPException(400, { message: 'actor_not_in_expense' });
  const other = from === me ? to : from;
  if (!alreadyIn.has(other) && !(await areFriends(c.var.db, me, other))) throw new HTTPException(400, { message: 'not_a_friend' });
}

export const payments = new Hono<AppEnv>();
payments.use('*', requireUser);

payments.post('/', async (c) => {
  const body = await jsonBody(c, createPaymentSchema);
  const me = currentUserId(c);
  const db = c.var.db;
  const retry = await existingForRetry(c, body.id);
  if (retry) return respond(c, retry.id);

  const groupId = body.groupId ?? null;
  if (groupId) await requireGroupMember(db, groupId, me);
  const amount = parseAmount(body.amount, body.currency);
  const lines = paymentLines(body.from, body.to, amount);
  await checkPaymentPeople(c, groupId, body.from, body.to);
  const date = checkDate(body.date);
  const stored: PaymentInput = { kind: 'payment', from: body.from, to: body.to, amount: body.amount, currency: body.currency };

  const users = await loadUsers(db, [body.from, body.to]);
  const id = body.id ?? newId();
  const now = Date.now();
  const row = {
    id,
    groupId,
    description: `${users.get(body.from)?.name ?? 'Someone'} paid ${users.get(body.to)?.name ?? 'someone'}`,
    currency: body.currency,
    total: amount,
    date,
    category: 'payment',
    notes: body.notes ?? null,
    isPayment: true,
    splitKind: 'payment',
    input: JSON.stringify(stored),
    createdBy: me,
    createdAt: now,
    updatedAt: now,
  } as const;
  const who = await audience(c, groupId, [body.from, body.to]);
  const created = await insertWithRetry(c, id, [
    db.insert(schema.expenses).values(row),
    ...ledgerStmts(db, id, lines, null),
    ...changeStmts(db, who.scopes, 'expense', id),
    ...activityStmts(db, {
      kind: 'payment_added',
      actorId: me,
      groupId,
      subjectId: id,
      data: { ...activityData(row, lines), from: body.from, to: body.to },
      recipients: who.users,
    }),
  ]);
  if (created) notify(c, who.users);
  return respond(c, id, created ? 201 : 200);
});
