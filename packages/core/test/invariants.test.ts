import { describe, expect, it } from 'vitest';
import {
  allocate,
  computeExpense,
  formatAmount,
  netBalances,
  parseAmount,
  simplifyDebts,
  CURRENCIES,
  type ExpenseInput,
  type LedgerEntry,
} from '../src/index';

/**
 * Property checks on random inputs. The shared vectors pin exact answers;
 * these check that the rules hold for inputs nobody wrote down.
 * A fixed seed keeps every run the same.
 */
function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const RUNS = 500;
const USERS = ['u0', 'u1', 'u2', 'u3', 'u4', 'u5', 'u6'];

describe('allocate invariants', () => {
  it('parts add up to the total and differ from the exact share by less than one unit', () => {
    const random = rng(1);
    for (let run = 0; run < RUNS; run++) {
      const total = Math.floor(random() * 2_000_000) - 1_000_000;
      const count = 1 + Math.floor(random() * 8);
      const weights: bigint[] = Array.from({ length: count }, () => BigInt(Math.floor(random() * 1000)));
      if (!weights.some((w) => w > 0n)) weights[0] = 1n;
      const parts = allocate(total, weights);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
      const sum = weights.reduce((a, b) => a + b, 0n);
      parts.forEach((part, i) => {
        const exact = (total * Number(weights[i])) / Number(sum);
        expect(Math.abs(part - exact)).toBeLessThan(1);
      });
    }
  });
});

describe('parse and format round trip', () => {
  it('formatAmount(parseAmount(x)) keeps the value for every currency', () => {
    const random = rng(2);
    for (const currency of CURRENCIES) {
      const minor = Math.floor(random() * 10_000_000) - 5_000_000;
      expect(parseAmount(formatAmount(minor, currency.code), currency.code)).toBe(minor);
    }
  });
});

function randomExpense(random: () => number): ExpenseInput {
  const people = USERS.slice(0, 2 + Math.floor(random() * (USERS.length - 1)));
  const total = 1 + Math.floor(random() * 100_000);
  const totalText = formatAmount(total, 'USD');
  const payer = people[Math.floor(random() * people.length)]!;
  const kind = Math.floor(random() * 4);
  const split: ExpenseInput['split'] =
    kind === 0
      ? { kind: 'equal', participants: people }
      : kind === 1
        ? { kind: 'shares', shares: people.map((user) => ({ user, shares: String(1 + Math.floor(random() * 5)) })) }
        : kind === 2
          ? { kind: 'reimbursement', participants: people }
          : {
              kind: 'itemized',
              items: people.map((user) => ({ amount: formatAmount(Math.floor(random() * 5000), 'USD'), claims: [{ user }] })),
              extras: [{ kind: 'tax', percent: '8.875' }, { kind: 'tip', percent: '18' }],
            };
  if (split.kind === 'itemized') {
    // Every item may be zero, which would leave nothing to split.
    split.items[0]!.amount = formatAmount(100 + Math.floor(random() * 5000), 'USD');
    const items = split.items.reduce((acc, item) => acc + parseAmount(item.amount, 'USD'), 0);
    const tax = Math.round((items * 8.875) / 100);
    const tip = Math.round((items * 18) / 100);
    const grand = items + tax + tip;
    return { currency: 'USD', payers: [{ user: payer, amount: formatAmount(grand, 'USD') }], split };
  }
  return { currency: 'USD', total: totalText, payers: [{ user: payer, amount: totalText }], split };
}

describe('expense invariants', () => {
  it('paid and owed both add up to the total, and nets add up to zero', () => {
    const random = rng(3);
    for (let run = 0; run < RUNS; run++) {
      const result = computeExpense(randomExpense(random));
      const paid = result.lines.reduce((a, l) => a + l.paid, 0);
      const owed = result.lines.reduce((a, l) => a + l.owed, 0);
      const net = result.lines.reduce((a, l) => a + l.net, 0);
      expect(paid).toBe(result.total);
      expect(owed).toBe(result.total);
      expect(net).toBe(0);
    }
  });
});

describe('simplify invariants', () => {
  it('transfers keep every balance, use at most n - 1 payments, and are all positive', () => {
    const random = rng(4);
    for (let run = 0; run < 100; run++) {
      const entries: LedgerEntry[] = [];
      const count = 1 + Math.floor(random() * 12);
      for (let i = 0; i < count; i++) entries.push({ currency: 'USD', lines: computeExpense(randomExpense(random)).lines });
      const balances = netBalances(entries);
      const transfers = simplifyDebts(balances);

      expect(transfers.length).toBeLessThanOrEqual(Math.max(0, balances.length - 1));
      const after = new Map(balances.map((b) => [b.user, b.net]));
      for (const t of transfers) {
        expect(t.amount).toBeGreaterThan(0);
        after.set(t.from, after.get(t.from)! + t.amount);
        after.set(t.to, after.get(t.to)! - t.amount);
      }
      for (const value of after.values()) expect(value).toBe(0);
    }
  });
});
