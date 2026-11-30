import {
  netBalances,
  pairwiseDebts,
  simplifyDebts,
  type Balance,
  type ExpenseLine,
  type LedgerEntry,
  type Transfer,
} from '@opensplit/core';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Db } from './db';

/**
 * Balances are never stored. They are computed from the expense_shares ledger
 * with the same money core every client uses, so the server and the apps
 * always agree to the cent.
 */

export interface Entry extends LedgerEntry {
  expenseId: string;
  groupId: string | null;
  lines: ExpenseLine[];
}

/** Amount per currency. For a person: positive = they are owed, negative = they owe. */
export type Amounts = { currency: string; amount: number }[];

type Row = {
  expenseId: string;
  groupId: string | null;
  currency: string;
  userId: string;
  paid: number;
  owed: number;
  net: number;
};

function toEntries(rows: Row[]): Entry[] {
  const out: Entry[] = [];
  let current: Entry | undefined;
  for (const row of rows) {
    if (!current || current.expenseId !== row.expenseId) {
      current = { expenseId: row.expenseId, groupId: row.groupId, currency: row.currency, lines: [] };
      out.push(current);
    }
    current.lines.push({ user: row.userId, paid: row.paid, owed: row.owed, net: row.net });
  }
  return out;
}

const shareColumns = {
  expenseId: schema.expenseShares.expenseId,
  groupId: schema.expenses.groupId,
  currency: schema.expenses.currency,
  userId: schema.expenseShares.userId,
  paid: schema.expenseShares.paid,
  owed: schema.expenseShares.owed,
  net: schema.expenseShares.net,
};

/** Every live (not deleted) expense in one group. */
export async function groupEntries(db: Db, groupId: string): Promise<Entry[]> {
  const rows = await db
    .select(shareColumns)
    .from(schema.expenseShares)
    .innerJoin(schema.expenses, eq(schema.expenses.id, schema.expenseShares.expenseId))
    .where(and(eq(schema.expenses.groupId, groupId), isNull(schema.expenses.deletedAt)))
    .orderBy(asc(schema.expenses.id), asc(schema.expenseShares.position))
    .all();
  return toEntries(rows);
}

/**
 * Everything that affects a user's balances: every expense in the user's
 * current groups, and every non-group expense the user is part of.
 */
export async function userEntries(db: Db, userId: string): Promise<Entry[]> {
  const myGroups = db
    .select({ id: schema.groupMembers.groupId })
    .from(schema.groupMembers)
    .innerJoin(schema.groups, eq(schema.groups.id, schema.groupMembers.groupId))
    .where(and(eq(schema.groupMembers.userId, userId), isNull(schema.groupMembers.leftAt), isNull(schema.groups.deletedAt)));
  const myNonGroup = db
    .select({ id: schema.expenseShares.expenseId })
    .from(schema.expenseShares)
    .where(eq(schema.expenseShares.userId, userId));

  const rows = await db
    .select(shareColumns)
    .from(schema.expenseShares)
    .innerJoin(schema.expenses, eq(schema.expenses.id, schema.expenseShares.expenseId))
    .where(
      and(
        isNull(schema.expenses.deletedAt),
        sql`(${inArray(schema.expenses.groupId, myGroups)} OR (${schema.expenses.groupId} IS NULL AND ${inArray(
          schema.expenses.id,
          myNonGroup,
        )}))`,
      ),
    )
    .orderBy(asc(schema.expenses.id), asc(schema.expenseShares.position))
    .all();
  return toEntries(rows);
}

/** Who pays whom in a group: simplified, or expense by expense. */
export function groupDebts(entries: readonly Entry[], simplify: boolean): Transfer[] {
  return simplify ? simplifyDebts(netBalances(entries)) : pairwiseDebts(entries);
}

export function amountsFor(balances: readonly Balance[], userId: string): Amounts {
  return balances.filter((b) => b.user === userId).map((b) => ({ currency: b.currency, amount: b.net }));
}

function add(map: Map<string, Map<string, number>>, key: string, currency: string, amount: number): void {
  let inner = map.get(key);
  if (!inner) {
    inner = new Map();
    map.set(key, inner);
  }
  inner.set(currency, (inner.get(currency) ?? 0) + amount);
}

function toAmounts(inner: Map<string, number> | undefined): Amounts {
  if (!inner) return [];
  return [...inner.entries()]
    .filter(([, amount]) => amount !== 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([currency, amount]) => ({ currency, amount }));
}

export interface Summary {
  /** Per currency: what I owe in total, what I am owed in total, and the net. */
  totals: { currency: string; owe: number; owed: number; net: number }[];
  /** Per friend: positive = the friend owes me. */
  friends: Map<string, Amounts>;
  /** Per group: my net (positive = I am owed). */
  groups: Map<string, Amounts>;
  /** Every debt between me and one other person, by group (null = non-group). Positive = they owe me. */
  pairs: { friendId: string; groupId: string | null; currency: string; amount: number }[];
}

/**
 * The dashboard numbers. A friend's balance is the sum of the debts between
 * the two of us: in each group (after that group's simplify setting), plus the
 * non-group expenses we share.
 */
export async function summarize(db: Db, userId: string): Promise<Summary> {
  const entries = await userEntries(db, userId);
  const groupIds = [...new Set(entries.map((e) => e.groupId).filter((g): g is string => g !== null))];
  const simplify = new Map<string, boolean>();
  if (groupIds.length > 0) {
    const rows = await db
      .select({ id: schema.groups.id, simplify: schema.groups.simplifyDebts })
      .from(schema.groups)
      .where(inArray(schema.groups.id, groupIds))
      .all();
    for (const row of rows) simplify.set(row.id, row.simplify);
  }

  const byGroup = new Map<string | null, Entry[]>();
  for (const entry of entries) {
    const list = byGroup.get(entry.groupId) ?? [];
    list.push(entry);
    byGroup.set(entry.groupId, list);
  }

  const friendMap = new Map<string, Map<string, number>>();
  const groupMap = new Map<string, Map<string, number>>();
  const pairs: Summary['pairs'] = [];
  for (const [groupId, list] of byGroup) {
    const transfers = groupId === null ? pairwiseDebts(list) : groupDebts(list, simplify.get(groupId) ?? true);
    for (const t of transfers) {
      if (t.from === userId) {
        add(friendMap, t.to, t.currency, -t.amount);
        pairs.push({ friendId: t.to, groupId, currency: t.currency, amount: -t.amount });
      } else if (t.to === userId) {
        add(friendMap, t.from, t.currency, t.amount);
        pairs.push({ friendId: t.from, groupId, currency: t.currency, amount: t.amount });
      }
    }
    if (groupId !== null) {
      for (const balance of netBalances(list)) {
        if (balance.user === userId) add(groupMap, groupId, balance.currency, balance.net);
      }
    }
  }

  const totals = new Map<string, { owe: number; owed: number }>();
  for (const inner of friendMap.values()) {
    for (const [currency, amount] of inner) {
      const t = totals.get(currency) ?? { owe: 0, owed: 0 };
      if (amount > 0) t.owed += amount;
      else t.owe += -amount;
      totals.set(currency, t);
    }
  }

  return {
    totals: [...totals.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([currency, t]) => ({ currency, owe: t.owe, owed: t.owed, net: t.owed - t.owe }))
      .filter((t) => t.owe !== 0 || t.owed !== 0),
    friends: new Map([...friendMap.entries()].map(([id, inner]) => [id, toAmounts(inner)])),
    groups: new Map([...groupMap.entries()].map(([id, inner]) => [id, toAmounts(inner)])),
    pairs,
  };
}

export function isSettled(amounts: Amounts | undefined): boolean {
  return !amounts || amounts.every((a) => a.amount === 0);
}
