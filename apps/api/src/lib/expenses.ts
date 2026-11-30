import {
  computeExpense,
  parseAmount,
  parseDate,
  type ExpenseInput,
  type ExpenseLine,
  type ExpenseResult,
} from '@opensplit/core';
import { and, desc, eq, inArray, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import * as schema from '../db/schema';
import { areFriends } from './access';
import { chunks, insertRows, type Stmt } from './batch';
import type { Db } from './db';
import { newId } from './ids';

// ------------------------------------------------------------ input schemas

const id = z.string().min(1).max(64);
const decimal = z.string().min(1).max(32);
const people = z.array(id).min(1).max(200);

const splitSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('equal'), participants: people }),
  z.object({ kind: z.literal('reimbursement'), participants: people }),
  z.object({ kind: z.literal('exact'), shares: z.array(z.object({ user: id, amount: decimal })).min(1).max(200) }),
  z.object({ kind: z.literal('percent'), shares: z.array(z.object({ user: id, percent: decimal })).min(1).max(200) }),
  z.object({ kind: z.literal('shares'), shares: z.array(z.object({ user: id, shares: decimal })).min(1).max(200) }),
  z.object({
    kind: z.literal('adjustment'),
    shares: z.array(z.object({ user: id, adjustment: decimal })).min(1).max(200),
  }),
  z.object({
    kind: z.literal('itemized'),
    items: z
      .array(
        z.object({
          name: z.string().max(200).optional(),
          amount: decimal,
          claims: z.array(z.object({ user: id, weight: decimal.optional() })).max(100),
        }),
      )
      .min(1)
      .max(500),
    extras: z
      .array(
        z.object({
          kind: z.enum(['tax', 'tip', 'service', 'discount', 'other']),
          amount: decimal.optional(),
          percent: decimal.optional(),
        }),
      )
      .max(20)
      .optional(),
  }),
]);

export const expenseInputSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3,4}$/),
  total: decimal.optional(),
  payers: z.union([z.literal('own_share'), z.array(z.object({ user: id, amount: decimal })).min(1).max(200)]),
  split: splitSchema,
});

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const repeatSchema = z.enum(['once', 'weekly', 'fortnightly', 'monthly', 'yearly']);

export const createExpenseSchema = z.object({
  /** Optional client-made id, so an offline outbox can retry without creating a copy. */
  id: z.string().regex(/^[0-9a-z]{16,40}$/).optional(),
  groupId: id.nullable().optional(),
  description: z.string().trim().min(1).max(200),
  date: dateSchema,
  category: z.string().max(40).optional(),
  notes: z.string().max(5000).nullable().optional(),
  repeat: repeatSchema.optional(),
  input: expenseInputSchema,
});

const currencyCode = z.string().regex(/^[A-Z]{3,4}$/);

export const updateExpenseSchema = z.object({
  version: z.number().int().positive(),
  /** Move the expense to another group (or to null: a non-group expense). */
  groupId: id.nullable().optional(),
  description: z.string().trim().min(1).max(200).optional(),
  date: dateSchema.optional(),
  category: z.string().max(40).optional(),
  notes: z.string().max(5000).nullable().optional(),
  repeat: repeatSchema.optional(),
  input: expenseInputSchema.optional(),
  /** For a payment only. */
  payment: z.object({ from: id, to: id, amount: decimal, currency: currencyCode }).partial().optional(),
});

/** A settle-up payment: `from` paid `to`. */
export const createPaymentSchema = z.object({
  id: z.string().regex(/^[0-9a-z]{16,40}$/).optional(),
  groupId: id.nullable().optional(),
  from: id,
  to: id,
  amount: decimal,
  currency: currencyCode,
  date: dateSchema,
  notes: z.string().max(5000).nullable().optional(),
});

/** How a payment is stored in `expenses.input`. */
export interface PaymentInput {
  kind: 'payment';
  from: string;
  to: string;
  amount: string;
  currency: string;
}

export function checkDate(date: string): string {
  parseDate(date); // throws MoneyError('bad_date')
  return date;
}

// ------------------------------------------------------------ rows and payloads

export type ExpenseRow = typeof schema.expenses.$inferSelect;
type ShareRow = typeof schema.expenseShares.$inferSelect;
type ItemRow = typeof schema.expenseItems.$inferSelect;

export interface ExpensePayload {
  id: string;
  groupId: string | null;
  description: string;
  currency: string;
  total: number;
  date: string;
  category: string;
  notes: string | null;
  isPayment: boolean;
  splitKind: ExpenseRow['splitKind'];
  input: unknown;
  repeat: ExpenseRow['repeat'];
  receiptKey: string | null;
  createdBy: string;
  updatedBy: string | null;
  version: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  shares: { userId: string; paid: number; owed: number; net: number }[];
  items: { name: string; amount: number; claims: unknown }[];
}

function payload(row: ExpenseRow, shares: ShareRow[], items: ItemRow[]): ExpensePayload {
  return {
    id: row.id,
    groupId: row.groupId,
    description: row.description,
    currency: row.currency,
    total: row.total,
    date: row.date,
    category: row.category,
    notes: row.notes,
    isPayment: row.isPayment,
    splitKind: row.splitKind,
    input: JSON.parse(row.input) as unknown,
    repeat: row.repeat,
    receiptKey: row.receiptKey,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
    shares: shares
      .sort((a, b) => a.position - b.position)
      .map((s) => ({ userId: s.userId, paid: s.paid, owed: s.owed, net: s.net })),
    items: items
      .sort((a, b) => a.position - b.position)
      .map((i) => ({ name: i.name, amount: i.amount, claims: JSON.parse(i.claims) as unknown })),
  };
}

/** Attach shares and items to expense rows (keeps the row order). */
export async function withDetails(db: Db, rows: ExpenseRow[]): Promise<ExpensePayload[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const shares = new Map<string, ShareRow[]>();
  const items = new Map<string, ItemRow[]>();
  for (const part of chunks(ids)) {
    for (const s of await db.select().from(schema.expenseShares).where(inArray(schema.expenseShares.expenseId, part)).all()) {
      const list = shares.get(s.expenseId) ?? [];
      list.push(s);
      shares.set(s.expenseId, list);
    }
    for (const i of await db.select().from(schema.expenseItems).where(inArray(schema.expenseItems.expenseId, part)).all()) {
      const list = items.get(i.expenseId) ?? [];
      list.push(i);
      items.set(i.expenseId, list);
    }
  }
  return rows.map((r) => payload(r, shares.get(r.id) ?? [], items.get(r.id) ?? []));
}

export async function loadExpense(db: Db, expenseId: string): Promise<ExpensePayload | null> {
  const row = await db.select().from(schema.expenses).where(eq(schema.expenses.id, expenseId)).get();
  if (!row) return null;
  return (await withDetails(db, [row]))[0]!;
}

export interface ListOptions {
  groupId: string | null;
  /** Only expenses that include both the viewer and this person. */
  friendId: string | null;
  /** List deleted expenses (for the "restore" list) in place of live ones. */
  deleted: boolean;
  limit: number;
  offset: number;
  /**
   * Text to find in the description, the notes or a comment. Plain LIKE, not
   * FTS5: D1 cannot re-import a database with virtual tables, which would
   * break backups for self-hosters. Fine at the size of one person's ledger.
   */
  search?: string | undefined;
}

/**
 * Expenses the viewer may see, newest first. The caller has already checked
 * group membership when `groupId` is set. Without a group: every expense in
 * the viewer's current groups, plus non-group expenses the viewer is part of.
 */
export async function listExpenses(db: Db, viewerId: string, options: ListOptions): Promise<ExpensePayload[]> {
  const sharesOf = (userId: string) =>
    db.select({ id: schema.expenseShares.expenseId }).from(schema.expenseShares).where(eq(schema.expenseShares.userId, userId));
  const conditions: SQL[] = [options.deleted ? isNotNull(schema.expenses.deletedAt) : isNull(schema.expenses.deletedAt)];
  if (options.groupId) {
    conditions.push(eq(schema.expenses.groupId, options.groupId));
  } else {
    const myGroups = db
      .select({ id: schema.groupMembers.groupId })
      .from(schema.groupMembers)
      .where(and(eq(schema.groupMembers.userId, viewerId), isNull(schema.groupMembers.leftAt)));
    conditions.push(
      sql`(${inArray(schema.expenses.groupId, myGroups)} OR (${schema.expenses.groupId} IS NULL AND ${inArray(
        schema.expenses.id,
        sharesOf(viewerId),
      )}))`,
    );
  }
  if (options.friendId) {
    conditions.push(inArray(schema.expenses.id, sharesOf(options.friendId)));
    conditions.push(inArray(schema.expenses.id, sharesOf(viewerId)));
  }
  if (options.search) {
    const pattern = `%${options.search.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    const inComments = db
      .select({ id: schema.comments.expenseId })
      .from(schema.comments)
      .where(and(isNull(schema.comments.deletedAt), sql`${schema.comments.body} LIKE ${pattern} ESCAPE '\\'`));
    conditions.push(
      sql`(${schema.expenses.description} LIKE ${pattern} ESCAPE '\\' OR ${schema.expenses.notes} LIKE ${pattern} ESCAPE '\\' OR ${inArray(schema.expenses.id, inComments)})`,
    );
  }
  const rows = await db
    .select()
    .from(schema.expenses)
    .where(and(...conditions))
    .orderBy(desc(schema.expenses.date), desc(schema.expenses.createdAt))
    .limit(options.limit)
    .offset(options.offset)
    .all();
  return withDetails(db, rows);
}

// ------------------------------------------------------------ computing and writing

/** Run the money core. A MoneyError becomes a 400 with its code (see the app error handler). */
export function compute(input: ExpenseInput): ExpenseResult {
  return computeExpense(input);
}

export function lineUsers(lines: readonly ExpenseLine[]): string[] {
  return lines.map((l) => l.user);
}

/** Every user id the input names, including people whose line nets to zero. */
export function inputUsers(input: ExpenseInput): string[] {
  const users = new Set<string>();
  if (input.payers !== 'own_share') for (const p of input.payers) users.add(p.user);
  const split = input.split;
  switch (split.kind) {
    case 'equal':
    case 'reimbursement':
      split.participants.forEach((u) => users.add(u));
      break;
    case 'itemized':
      split.items.forEach((item) => item.claims.forEach((claim) => users.add(claim.user)));
      break;
    default:
      split.shares.forEach((s) => users.add(s.user));
  }
  return [...users];
}

/**
 * Who may be in an expense:
 * - group expense: current group members (people already in the expense may
 *   stay when it is edited, even if they left the group since);
 * - non-group expense: the actor and the actor's friends, and the actor must
 *   be in it (otherwise they would lose access to what they just wrote).
 */
export async function checkParticipants(
  db: Db,
  actorId: string,
  groupId: string | null,
  users: readonly string[],
  alreadyIn: ReadonlySet<string> = new Set(),
): Promise<void> {
  const unique = [...new Set(users)];
  if (groupId) {
    const rows = await db
      .select({ userId: schema.groupMembers.userId })
      .from(schema.groupMembers)
      .where(and(eq(schema.groupMembers.groupId, groupId), isNull(schema.groupMembers.leftAt)))
      .all();
    const members = new Set(rows.map((r) => r.userId));
    for (const user of unique) {
      if (!members.has(user) && !alreadyIn.has(user)) throw new HTTPException(400, { message: 'not_a_member' });
    }
    return;
  }
  if (!unique.includes(actorId)) throw new HTTPException(400, { message: 'actor_not_in_expense' });
  for (const user of unique) {
    if (user === actorId || alreadyIn.has(user)) continue;
    if (!(await areFriends(db, actorId, user))) throw new HTTPException(400, { message: 'not_a_friend' });
  }
}

/** Replace an expense's shares and items. `input` is null for a payment (no items). */
export function ledgerStmts(db: Db, expenseId: string, lines: readonly ExpenseLine[], input: ExpenseInput | null): Stmt[] {
  const stmts: Stmt[] = [
    db.delete(schema.expenseShares).where(eq(schema.expenseShares.expenseId, expenseId)),
    db.delete(schema.expenseItems).where(eq(schema.expenseItems.expenseId, expenseId)),
    ...insertRows(
      db,
      schema.expenseShares,
      lines.map((line, position) => ({
        expenseId,
        userId: line.user,
        position,
        paid: line.paid,
        owed: line.owed,
        net: line.net,
      })),
    ),
  ];
  if (input?.split.kind === 'itemized') {
    const currency = input.currency;
    stmts.push(
      ...insertRows(
        db,
        schema.expenseItems,
        input.split.items.map((item, position) => ({
          id: newId(),
          expenseId,
          position,
          name: item.name?.trim() || `Item ${position + 1}`,
          // Already validated by the money core, which parsed every amount.
          amount: minorOf(item.amount, currency),
          claims: JSON.stringify(item.claims),
        })),
      ),
    );
  }
  return stmts;
}

function minorOf(amount: string, currency: string): number {
  return parseAmount(amount, currency);
}

/** The activity line data: what the feed shows ("You get back $6.66"). */
export function activityData(row: { description: string; currency: string; total: number; isPayment: boolean }, lines: readonly ExpenseLine[]) {
  return {
    description: row.description,
    currency: row.currency,
    total: row.total,
    isPayment: row.isPayment,
    nets: Object.fromEntries(lines.map((l) => [l.user, l.net])),
  };
}

export function snapshot(expense: ExpensePayload): string {
  return JSON.stringify(expense);
}
