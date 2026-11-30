import { allocate, allocateInts } from './allocate';
import { MoneyError } from './errors';
import { parseAmount, parseDecimal, percentOf, HUNDRED_PERCENT, type Minor } from './money';

/**
 * User ids are opaque ASCII strings. Lists are always arrays, never objects,
 * so member order (which decides who gets a leftover cent) is the same on
 * every platform.
 */
export type UserId = string;

export interface ItemClaim {
  user: UserId;
  /** Share of the item, decimal string. Default "1" (shared equally). Use units for "3 beers". */
  weight?: string;
}

export interface Item {
  name?: string;
  /** Line price, decimal string in the expense currency. */
  amount: string;
  claims: ItemClaim[];
}

export type ExtraKind = 'tax' | 'tip' | 'service' | 'discount' | 'other';

export interface Extra {
  kind: ExtraKind;
  /** Fixed amount (decimal string). Discounts are given as positive numbers. */
  amount?: string;
  /** Percent of the item subtotal, decimal string ("8.875"). */
  percent?: string;
}

export type SplitSpec =
  | { kind: 'equal'; participants: UserId[] }
  | { kind: 'exact'; shares: { user: UserId; amount: string }[] }
  | { kind: 'percent'; shares: { user: UserId; percent: string }[] }
  | { kind: 'shares'; shares: { user: UserId; shares: string }[] }
  | { kind: 'adjustment'; shares: { user: UserId; adjustment: string }[] }
  | { kind: 'reimbursement'; participants: UserId[] }
  | { kind: 'itemized'; items: Item[]; extras?: Extra[] };

export interface ExpenseInput {
  currency: string;
  /** Decimal string. Optional for itemized splits (then it is the item total). */
  total?: string;
  /** Who paid. "own_share" means each person paid exactly what they owe. */
  payers: { user: UserId; amount: string }[] | 'own_share';
  split: SplitSpec;
}

export interface ExpenseLine {
  user: UserId;
  /** What this person paid, minor units. Negative for a reimbursement receiver. */
  paid: Minor;
  /** What this person's share is, minor units. Negative in a reimbursement. */
  owed: Minor;
  /** paid - owed. Positive: is owed money. Negative: owes money. */
  net: Minor;
}

export interface ExpenseResult {
  currency: string;
  /** Signed total: negative for a reimbursement. */
  total: Minor;
  /** Split order first, then payers not in the split. Lines that are all zero are left out. */
  lines: ExpenseLine[];
}

interface Owed {
  user: UserId;
  owed: Minor;
}

function assertUnique(users: readonly UserId[]): void {
  const seen = new Set<UserId>();
  for (const user of users) {
    if (seen.has(user)) throw new MoneyError('duplicate_user', user);
    seen.add(user);
  }
}

function nonNegative(minor: Minor, what: string): Minor {
  if (minor < 0) throw new MoneyError('negative_amount', what);
  return minor;
}

function equalShares(total: Minor, participants: readonly UserId[]): Owed[] {
  if (participants.length === 0) throw new MoneyError('no_participants');
  assertUnique(participants);
  const parts = allocateInts(total, participants.map(() => 1));
  return participants.map((user, i) => ({ user, owed: parts[i]! }));
}

/** Per-person item subtotal and owed amount for an itemized split. */
export interface ItemizedBreakdown {
  user: UserId;
  items: Minor;
  extras: { kind: ExtraKind; amount: Minor }[];
  total: Minor;
}

export interface ItemizedResult {
  subtotal: Minor;
  total: Minor;
  people: ItemizedBreakdown[];
}

/**
 * Itemized split (receipt split):
 * 1. Each item is split between its claims by weight (largest remainder).
 * 2. Each extra (tax, tip, service, discount) is split in proportion to each
 *    person's item subtotal, one extra at a time, so per-person tax and tip
 *    columns add up exactly.
 * People appear in order of first claim.
 */
export function splitItemized(currency: string, items: readonly Item[], extras: readonly Extra[] = []): ItemizedResult {
  if (items.length === 0) throw new MoneyError('no_participants', 'no items');
  const order: UserId[] = [];
  const itemTotals = new Map<UserId, Minor>();
  let subtotal = 0;

  items.forEach((item, index) => {
    const amount = nonNegative(parseAmount(item.amount, currency), `item ${index}`);
    if (item.claims.length === 0) throw new MoneyError('unassigned_item', item.name ?? `item ${index}`);
    assertUnique(item.claims.map((c) => c.user));
    const weights = item.claims.map((c) => parseDecimal(c.weight ?? '1'));
    const parts = allocate(amount, weights);
    item.claims.forEach((claim, i) => {
      if (!itemTotals.has(claim.user)) {
        itemTotals.set(claim.user, 0);
        order.push(claim.user);
      }
      itemTotals.set(claim.user, itemTotals.get(claim.user)! + parts[i]!);
    });
    subtotal += amount;
  });

  const people: ItemizedBreakdown[] = order.map((user) => ({
    user,
    items: itemTotals.get(user)!,
    extras: [],
    total: itemTotals.get(user)!,
  }));
  let total = subtotal;

  for (const extra of extras) {
    let value: Minor;
    if (extra.amount !== undefined) {
      value = nonNegative(parseAmount(extra.amount, currency), extra.kind);
    } else if (extra.percent !== undefined) {
      value = percentOf(subtotal, extra.percent);
    } else {
      throw new MoneyError('bad_amount', `${extra.kind} needs an amount or a percent`);
    }
    if (extra.kind === 'discount') value = -value;
    const parts = allocate(value, people.map((p) => BigInt(p.items)));
    people.forEach((person, i) => {
      person.extras.push({ kind: extra.kind, amount: parts[i]! });
      person.total += parts[i]!;
    });
    total += value;
  }

  for (const person of people) {
    if (person.total < 0) throw new MoneyError('negative_share', person.user);
  }
  return { subtotal, total, people };
}

function owedFor(input: ExpenseInput, total: Minor | undefined): { total: Minor; owed: Owed[] } {
  const { split, currency } = input;
  const need = (): Minor => {
    if (total === undefined) throw new MoneyError('bad_amount', 'total is required');
    return total;
  };

  switch (split.kind) {
    case 'equal':
    case 'reimbursement': {
      const t = need();
      return { total: t, owed: equalShares(t, split.participants) };
    }
    case 'exact': {
      const t = need();
      if (split.shares.length === 0) throw new MoneyError('no_participants');
      assertUnique(split.shares.map((s) => s.user));
      const owed = split.shares.map((s) => ({
        user: s.user,
        owed: nonNegative(parseAmount(s.amount, currency), s.user),
      }));
      const sum = owed.reduce((acc, o) => acc + o.owed, 0);
      if (sum !== t) throw new MoneyError('sum_mismatch', `shares add up to ${sum}, total is ${t}`);
      return { total: t, owed };
    }
    case 'percent': {
      const t = need();
      if (split.shares.length === 0) throw new MoneyError('no_participants');
      assertUnique(split.shares.map((s) => s.user));
      const weights = split.shares.map((s) => parseDecimal(s.percent));
      const sum = weights.reduce((acc, w) => acc + w, 0n);
      if (sum !== HUNDRED_PERCENT) throw new MoneyError('percent_total', 'percentages must add up to 100');
      const parts = allocate(t, weights);
      return { total: t, owed: split.shares.map((s, i) => ({ user: s.user, owed: parts[i]! })) };
    }
    case 'shares': {
      const t = need();
      if (split.shares.length === 0) throw new MoneyError('no_participants');
      assertUnique(split.shares.map((s) => s.user));
      const parts = allocate(t, split.shares.map((s) => parseDecimal(s.shares)));
      return { total: t, owed: split.shares.map((s, i) => ({ user: s.user, owed: parts[i]! })) };
    }
    case 'adjustment': {
      const t = need();
      if (split.shares.length === 0) throw new MoneyError('no_participants');
      assertUnique(split.shares.map((s) => s.user));
      const adjustments = split.shares.map((s) => nonNegative(parseAmount(s.adjustment, currency), s.user));
      const adjusted = adjustments.reduce((acc, a) => acc + a, 0);
      if (adjusted > t) throw new MoneyError('adjustment_exceeds_total');
      const rest = allocateInts(t - adjusted, split.shares.map(() => 1));
      return {
        total: t,
        owed: split.shares.map((s, i) => ({ user: s.user, owed: adjustments[i]! + rest[i]! })),
      };
    }
    case 'itemized': {
      const result = splitItemized(currency, split.items, split.extras);
      if (total !== undefined && total !== result.total) {
        throw new MoneyError('sum_mismatch', `items add up to ${result.total}, total is ${total}`);
      }
      return { total: result.total, owed: result.people.map((p) => ({ user: p.user, owed: p.total })) };
    }
  }
}

/**
 * Turn an expense form into paid / owed / net lines. Every result satisfies:
 * sum(paid) = sum(owed) = total, and sum(net) = 0.
 */
export function computeExpense(input: ExpenseInput): ExpenseResult {
  const { currency } = input;
  const given = input.total === undefined ? undefined : parseAmount(input.total, currency);
  if (given !== undefined && given <= 0) throw new MoneyError('bad_amount', 'total must be above zero');

  const { total, owed } = owedFor(input, given);
  if (total <= 0) throw new MoneyError('bad_amount', 'total must be above zero');

  let paid: { user: UserId; paid: Minor }[];
  if (input.payers === 'own_share') {
    paid = owed.map((o) => ({ user: o.user, paid: o.owed }));
  } else {
    if (input.payers.length === 0) throw new MoneyError('paid_mismatch', 'no payer');
    assertUnique(input.payers.map((p) => p.user));
    paid = input.payers.map((p) => ({
      user: p.user,
      paid: nonNegative(parseAmount(p.amount, currency), p.user),
    }));
    const sum = paid.reduce((acc, p) => acc + p.paid, 0);
    if (sum !== total) throw new MoneyError('paid_mismatch', `payers add up to ${sum}, total is ${total}`);
  }

  const sign = input.split.kind === 'reimbursement' ? -1 : 1;
  const lines = new Map<UserId, { paid: Minor; owed: Minor }>();
  for (const o of owed) lines.set(o.user, { paid: 0, owed: o.owed * sign });
  for (const p of paid) {
    const line = lines.get(p.user) ?? { paid: 0, owed: 0 };
    line.paid = p.paid * sign;
    lines.set(p.user, line);
  }

  const result: ExpenseLine[] = [];
  for (const [user, line] of lines) {
    if (line.paid === 0 && line.owed === 0) continue;
    // `|| 0` turns -0 into 0, so lines compare cleanly.
    result.push({ user, paid: line.paid || 0, owed: line.owed || 0, net: line.paid - line.owed || 0 });
  }
  return { currency, total: total * sign, lines: result };
}

/** A recorded payment ("A paid B $X") as expense lines. */
export function paymentLines(from: UserId, to: UserId, amount: Minor): ExpenseLine[] {
  if (from === to) throw new MoneyError('duplicate_user', from);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new MoneyError('bad_amount', 'payment must be above zero');
  return [
    { user: from, paid: amount, owed: 0, net: amount },
    { user: to, paid: 0, owed: amount, net: -amount },
  ];
}
