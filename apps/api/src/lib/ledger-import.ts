import { isMoneyError, parseAmount, paymentLines, type ExpenseInput } from '@opensplit/core';
import { inArray } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import * as schema from '../db/schema';
import { areFriends } from './access';
import { runBatch, type Stmt } from './batch';
import type { Db } from './db';
import { compute, ledgerStmts, type PaymentInput } from './expenses';
import { newId } from './ids';
import { addMemberStmts } from './people';
import { activityStmts, changeStmts } from './records';

/**
 * Write a whole ledger in one go: a new group, its people, and many expenses.
 * Used by "restore a backup", "import from Splitwise" and "import a bank
 * statement". Expenses go in a few large D1 batches (a batch counts as one
 * query, and the free plan allows only 50 queries per request).
 */

export type ImportPerson =
  /** The person doing the import. */
  | { key: string; me: true }
  /** An existing friend of the importer. */
  | { key: string; userId: string }
  /** Someone new: matched by email when that email has an account, else a placeholder. */
  | { key: string; name: string; email?: string | null };

export interface ImportEntry {
  date: string;
  description: string;
  category?: string;
  notes?: string | null;
  /** Expense input with person keys in place of user ids, or a payment between two keys. */
  input: ExpenseInput | { kind: 'payment'; from: string; to: string; amount: string; currency: string };
}

export interface ImportResult {
  groupId: string;
  imported: number;
  skipped: { index: number; reason: string }[];
}

const STATEMENTS_PER_BATCH = 400;
export const MAX_IMPORT_ENTRIES = 5000;

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Person keys -> user ids, plus the statements that create placeholders. */
async function resolve(db: Db, actorId: string, actorEmail: string | null, people: ImportPerson[]): Promise<{ ids: Map<string, string>; stmts: Stmt[] }> {
  const ids = new Map<string, string>();
  const stmts: Stmt[] = [];
  const now = Date.now();
  const emails = people
    .map((p) => ('email' in p && p.email ? normalizeEmail(p.email) : null))
    .filter((e): e is string => Boolean(e));
  const known = new Map<string, typeof schema.users.$inferSelect>();
  if (emails.length > 0) {
    for (const user of await db.select().from(schema.users).where(inArray(schema.users.email, [...new Set(emails)].slice(0, 90))).all()) {
      if (user.email) known.set(user.email, user);
    }
  }
  const createdByEmail = new Map<string, string>();
  for (const p of people) {
    if (ids.has(p.key)) continue;
    if ('me' in p) {
      ids.set(p.key, actorId);
    } else if ('userId' in p) {
      if (p.userId !== actorId && !(await areFriends(db, actorId, p.userId))) throw new HTTPException(400, { message: 'not_a_friend' });
      ids.set(p.key, p.userId);
    } else {
      const email = p.email ? normalizeEmail(p.email) : null;
      if (email && actorEmail && email === actorEmail) {
        ids.set(p.key, actorId);
        continue;
      }
      const user = email ? known.get(email) : undefined;
      if (user && !user.deletedAt) {
        ids.set(p.key, user.id);
        continue;
      }
      if (email && createdByEmail.has(email)) {
        ids.set(p.key, createdByEmail.get(email)!);
        continue;
      }
      const id = newId();
      const name = p.name.trim().slice(0, 80) || 'Someone';
      stmts.push(db.insert(schema.users).values({ id, name, email: user ? null : email, isPlaceholder: true, createdAt: now, updatedAt: now }));
      if (email) createdByEmail.set(email, id);
      ids.set(p.key, id);
    }
  }
  return { ids, stmts };
}

function remapInput(input: ExpenseInput, ids: Map<string, string>): ExpenseInput {
  const id = (key: string) => {
    const value = ids.get(key);
    if (!value) throw new HTTPException(400, { message: 'unknown_person' });
    return value;
  };
  const split = input.split;
  let next: ExpenseInput['split'];
  switch (split.kind) {
    case 'equal':
    case 'reimbursement':
      next = { ...split, participants: split.participants.map(id) };
      break;
    case 'itemized':
      next = { ...split, items: split.items.map((item) => ({ ...item, claims: item.claims.map((c) => ({ ...c, user: id(c.user) })) })) };
      break;
    case 'exact':
      next = { ...split, shares: split.shares.map((s) => ({ ...s, user: id(s.user) })) };
      break;
    case 'percent':
      next = { ...split, shares: split.shares.map((s) => ({ ...s, user: id(s.user) })) };
      break;
    case 'shares':
      next = { ...split, shares: split.shares.map((s) => ({ ...s, user: id(s.user) })) };
      break;
    case 'adjustment':
      next = { ...split, shares: split.shares.map((s) => ({ ...s, user: id(s.user) })) };
      break;
  }
  return { ...input, payers: input.payers === 'own_share' ? 'own_share' : input.payers.map((p) => ({ ...p, user: id(p.user) })), split: next };
}

export async function importLedger(
  db: Db,
  actor: { id: string; email: string | null },
  group: { name: string; type?: 'home' | 'trip' | 'couple' | 'other'; defaultCurrency?: string | null; whiteboard?: string | null; simplifyDebts?: boolean },
  people: ImportPerson[],
  entries: ImportEntry[],
): Promise<ImportResult> {
  if (entries.length > MAX_IMPORT_ENTRIES) throw new HTTPException(413, { message: 'import_too_large' });
  const { ids, stmts: personStmts } = await resolve(db, actor.id, actor.email, people);
  const memberIds = [...new Set([actor.id, ...ids.values()])];
  const groupId = newId();
  const now = Date.now();

  // 1. The group and its people (one batch).
  await runBatch(db, [
    ...personStmts,
    db.insert(schema.groups).values({
      id: groupId,
      name: group.name.trim().slice(0, 100) || 'Imported',
      type: group.type ?? 'other',
      simplifyDebts: group.simplifyDebts ?? true,
      defaultCurrency: group.defaultCurrency ?? null,
      whiteboard: group.whiteboard ?? null,
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    }),
    ...(await addMemberStmts(db, groupId, memberIds)),
  ]);

  // 2. The expenses, a few hundred statements per batch.
  const skipped: { index: number; reason: string }[] = [];
  let imported = 0;
  let pending: Stmt[] = [];
  let pendingCount = 0;
  const flush = async () => {
    if (pending.length === 0) return;
    await runBatch(db, pending);
    imported += pendingCount;
    pending = [];
    pendingCount = 0;
  };
  for (const [index, entry] of entries.entries()) {
    try {
      const id = newId();
      const date = /^\d{4}-\d{2}-\d{2}$/.test(entry.date) ? entry.date : null;
      if (!date) throw new HTTPException(400, { message: 'bad_date' });
      const description = entry.description.trim().slice(0, 200) || 'Expense';
      if ('kind' in entry.input && entry.input.kind === 'payment') {
        const p = entry.input;
        const from = ids.get(p.from);
        const to = ids.get(p.to);
        if (!from || !to || from === to) throw new HTTPException(400, { message: 'unknown_person' });
        const amount = parseAmount(p.amount, p.currency);
        const lines = paymentLines(from, to, amount);
        const stored: PaymentInput = { kind: 'payment', from, to, amount: p.amount, currency: p.currency };
        pending.push(
          db.insert(schema.expenses).values({
            id,
            groupId,
            description,
            currency: p.currency,
            total: amount,
            date,
            category: 'payment',
            notes: entry.notes ?? null,
            isPayment: true,
            splitKind: 'payment',
            input: JSON.stringify(stored),
            createdBy: actor.id,
            createdAt: now,
            updatedAt: now,
          }),
          ...ledgerStmts(db, id, lines, null),
        );
      } else {
        const input = remapInput(entry.input as ExpenseInput, ids);
        const result = compute(input);
        pending.push(
          db.insert(schema.expenses).values({
            id,
            groupId,
            description,
            currency: input.currency,
            total: result.total,
            date,
            category: entry.category ?? 'general',
            notes: entry.notes ?? null,
            isPayment: false,
            splitKind: input.split.kind,
            input: JSON.stringify(input),
            createdBy: actor.id,
            createdAt: now,
            updatedAt: now,
          }),
          ...ledgerStmts(db, id, result.lines, input),
        );
      }
      pendingCount += 1;
      if (pending.length >= STATEMENTS_PER_BATCH) await flush();
    } catch (error) {
      if (error instanceof HTTPException) skipped.push({ index, reason: error.message });
      else if (isMoneyError(error)) skipped.push({ index, reason: error.code });
      else throw error;
    }
  }
  await flush();

  // 3. One feed line and one sync change for the whole import.
  await runBatch(db, [
    ...changeStmts(
      db,
      [{ type: 'group', id: groupId }, ...memberIds.map((id) => ({ type: 'user' as const, id }))],
      'group',
      groupId,
    ),
    ...changeStmts(
      db,
      memberIds.map((id) => ({ type: 'user' as const, id })),
      'friends',
      'list',
    ),
    ...activityStmts(db, { kind: 'group_created', actorId: actor.id, groupId, subjectId: groupId, data: { name: group.name, imported }, recipients: memberIds }),
  ]);
  return { groupId, imported, skipped };
}
