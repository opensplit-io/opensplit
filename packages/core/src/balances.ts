import { MoneyError } from './errors';
import type { Minor } from './money';
import type { ExpenseLine, UserId } from './splits';

/** One currency's net balance per user. Positive: is owed. Negative: owes. */
export interface Balance {
  user: UserId;
  currency: string;
  net: Minor;
}

/** A suggested or recorded transfer: `from` pays `to`. */
export interface Transfer {
  from: UserId;
  to: UserId;
  currency: string;
  amount: Minor;
}

export interface LedgerEntry {
  currency: string;
  lines: readonly ExpenseLine[];
}

/**
 * Sum expense and payment lines into net balances per (user, currency).
 * Output is sorted by currency, then by user id, so it is the same on every
 * platform. Users whose net is zero are left out.
 */
export function netBalances(entries: readonly LedgerEntry[]): Balance[] {
  const totals = new Map<string, Map<UserId, number>>();
  for (const entry of entries) {
    let byUser = totals.get(entry.currency);
    if (!byUser) {
      byUser = new Map();
      totals.set(entry.currency, byUser);
    }
    for (const line of entry.lines) {
      byUser.set(line.user, (byUser.get(line.user) ?? 0) + line.net);
    }
  }

  const result: Balance[] = [];
  for (const currency of [...totals.keys()].sort()) {
    const byUser = totals.get(currency)!;
    let check = 0;
    for (const user of [...byUser.keys()].sort()) {
      const net = byUser.get(user)!;
      check += net;
      if (!Number.isSafeInteger(net)) throw new MoneyError('unsafe_integer', `${user} ${currency}`);
      if (net !== 0) result.push({ user, currency, net });
    }
    if (check !== 0) throw new MoneyError('unbalanced', `${currency} nets to ${check}`);
  }
  return result;
}

/**
 * Pairwise debts without simplifying: for each expense, every person who owes
 * money owes it to the payers, in proportion to what each payer is owed.
 * This is what a group shows when "simplify debts" is OFF.
 *
 * Output: one transfer per (from, to, currency) with the net amount, sorted.
 */
export function pairwiseDebts(entries: readonly LedgerEntry[]): Transfer[] {
  // key: currency \u0000 a \u0000 b with a < b. Value: what a owes b (negative: b owes a).
  const pairs = new Map<string, number>();

  for (const entry of entries) {
    const creditors = entry.lines.filter((l) => l.net > 0);
    const debtors = entry.lines.filter((l) => l.net < 0);
    const credit = creditors.reduce((acc, l) => acc + l.net, 0);
    if (credit === 0) continue;

    for (const debtor of debtors) {
      const owe = -debtor.net;
      // Split this debtor's debt across creditors by their share of the credit.
      const parts = splitByWeights(owe, creditors.map((c) => c.net));
      creditors.forEach((creditor, i) => {
        addPair(pairs, entry.currency, debtor.user, creditor.user, parts[i]!);
      });
    }
  }

  const result: Transfer[] = [];
  for (const [key, amount] of pairs) {
    if (amount === 0) continue;
    const [currency, a, b] = key.split('\u0000') as [string, string, string];
    if (amount > 0) result.push({ from: a, to: b, currency, amount });
    else result.push({ from: b, to: a, currency, amount: -amount });
  }
  return sortTransfers(result);
}

function addPair(pairs: Map<string, number>, currency: string, from: UserId, to: UserId, amount: number): void {
  if (amount === 0 || from === to) return;
  const [a, b, sign] = from < to ? [from, to, 1] : [to, from, -1];
  const key = `${currency}\u0000${a}\u0000${b}`;
  pairs.set(key, (pairs.get(key) ?? 0) + sign * amount);
}

/** Largest-remainder split of a non-negative integer by integer weights. */
function splitByWeights(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((acc, w) => acc + w, 0);
  const big = BigInt(total);
  const bigSum = BigInt(sum);
  const parts: number[] = [];
  const rem: bigint[] = [];
  let given = 0;
  for (const w of weights) {
    const product = big * BigInt(w);
    const part = Number(product / bigSum);
    parts.push(part);
    rem.push(product % bigSum);
    given += part;
  }
  const order = weights
    .map((_, i) => i)
    .sort((i, j) => (rem[i]! === rem[j]! ? i - j : rem[i]! > rem[j]! ? -1 : 1));
  for (let k = 0; k < total - given; k++) parts[order[k]!]! += 1;
  return parts;
}

/**
 * Simplify debts (the "simplify debts" switch), one currency at a time.
 *
 * Greedy, deterministic: repeatedly pair the person who owes the most with the
 * person who is owed the most, and transfer the smaller of the two amounts.
 * Ties break by user id. Each step settles at least one person, so there are
 * at most n - 1 transfers per currency. Nobody's net balance changes.
 */
export function simplifyDebts(balances: readonly Balance[]): Transfer[] {
  const byCurrency = new Map<string, Balance[]>();
  for (const b of balances) {
    if (b.net === 0) continue;
    const list = byCurrency.get(b.currency) ?? [];
    list.push({ ...b });
    byCurrency.set(b.currency, list);
  }

  const transfers: Transfer[] = [];
  for (const currency of [...byCurrency.keys()].sort()) {
    const list = byCurrency.get(currency)!;
    const sum = list.reduce((acc, b) => acc + b.net, 0);
    if (sum !== 0) throw new MoneyError('unbalanced', `${currency} nets to ${sum}`);

    const debtors = list.filter((b) => b.net < 0).map((b) => ({ user: b.user, left: -b.net }));
    const creditors = list.filter((b) => b.net > 0).map((b) => ({ user: b.user, left: b.net }));
    const pick = (people: { user: UserId; left: number }[]) =>
      people.reduce<{ user: UserId; left: number } | undefined>((best, p) => {
        if (p.left === 0) return best;
        if (!best || p.left > best.left || (p.left === best.left && p.user < best.user)) return p;
        return best;
      }, undefined);

    for (;;) {
      const debtor = pick(debtors);
      const creditor = pick(creditors);
      if (!debtor || !creditor) break;
      const amount = Math.min(debtor.left, creditor.left);
      transfers.push({ from: debtor.user, to: creditor.user, currency, amount });
      debtor.left -= amount;
      creditor.left -= amount;
    }
  }
  return transfers;
}

function sortTransfers(transfers: Transfer[]): Transfer[] {
  return transfers.sort((x, y) => {
    if (x.currency !== y.currency) return x.currency < y.currency ? -1 : 1;
    if (x.from !== y.from) return x.from < y.from ? -1 : 1;
    if (x.to !== y.to) return x.to < y.to ? -1 : 1;
    return 0;
  });
}
