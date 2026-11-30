import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  allocate,
  computeExpense,
  csvField,
  exportCsv,
  formatAmount,
  isMoneyError,
  netBalances,
  occurrence,
  occurrencesBetween,
  pairwiseDebts,
  parseAmount,
  percentOf,
  simplifyDebts,
  splitItemized,
  type Balance,
  type ExpenseInput,
  type Extra,
  type ExportRow,
  type Item,
  type LedgerEntry,
  type Repeat,
} from '../src/index';

/** Read a shared vector file from packages/test-vectors/vectors. */
function vectors<T>(file: string): T {
  const url = new URL(`../../test-vectors/vectors/${file}`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8')) as T;
}

interface Case<I, E> {
  name?: string;
  expect?: E;
  error?: string;
  input?: I;
}

/** Run `fn` and check it returns `expect`, or throws a MoneyError with code `error`. */
function check<E>(c: { expect?: E; error?: string }, fn: () => E): void {
  if (c.error !== undefined) {
    let thrown: unknown;
    try {
      fn();
    } catch (error) {
      thrown = error;
    }
    expect(thrown, `expected error ${c.error}`).toBeDefined();
    expect(isMoneyError(thrown), String(thrown)).toBe(true);
    expect((thrown as { code: string }).code).toBe(c.error);
    return;
  }
  expect(fn()).toEqual(c.expect);
}

const label = (c: { name?: string }, i: number) => c.name ?? `case ${i}`;

describe('money.json', () => {
  const file = vectors<{
    parse: { name: string; text: string; currency: string; expect?: number; error?: string }[];
    format: { minor: number; currency: string; expect: string }[];
    percentOf: { name: string; amount: number; percent: string; expect: number }[];
  }>('money.json');

  it.each(file.parse.map((c, i) => [label(c, i), c] as const))('parse: %s', (_, c) => {
    check(c, () => parseAmount(c.text, c.currency));
  });

  it.each(file.format.map((c) => [`${c.minor} ${c.currency}`, c] as const))('format: %s', (_, c) => {
    expect(formatAmount(c.minor, c.currency)).toBe(c.expect);
  });

  it.each(file.percentOf.map((c) => [c.name, c] as const))('percentOf: %s', (_, c) => {
    expect(percentOf(c.amount, c.percent)).toBe(c.expect);
  });
});

describe('allocate.json', () => {
  const file = vectors<{ cases: { name: string; total: number; weights: number[]; expect?: number[]; error?: string }[] }>(
    'allocate.json',
  );
  it.each(file.cases.map((c) => [c.name, c] as const))('%s', (_, c) => {
    check(c, () => allocate(c.total, c.weights.map(BigInt)));
  });
});

describe('expenses.json', () => {
  const file = vectors<{ cases: Case<ExpenseInput, { total: number; lines: unknown[] }>[] }>('expenses.json');
  it.each(file.cases.map((c, i) => [label(c, i), c] as const))('%s', (_, c) => {
    check(c, () => {
      const result = computeExpense(c.input!);
      return { total: result.total, lines: result.lines };
    });
  });
});

describe('itemized.json', () => {
  const file = vectors<{
    cases: { name: string; currency: string; items: Item[]; extras: Extra[]; expect?: unknown; error?: string }[];
  }>('itemized.json');
  it.each(file.cases.map((c) => [c.name, c] as const))('%s', (_, c) => {
    check(c, () => splitItemized(c.currency, c.items, c.extras));
  });
});

describe('balances.json', () => {
  const file = vectors<{
    net: { name: string; entries: LedgerEntry[]; expect?: Balance[]; error?: string }[];
    pairwise: { name: string; entries: LedgerEntry[]; expect: unknown[] }[];
    simplify: { name: string; balances: Balance[]; expect?: unknown[]; error?: string }[];
  }>('balances.json');

  it.each(file.net.map((c) => [c.name, c] as const))('net: %s', (_, c) => {
    check(c, () => netBalances(c.entries));
  });
  it.each(file.pairwise.map((c) => [c.name, c] as const))('pairwise: %s', (_, c) => {
    expect(pairwiseDebts(c.entries)).toEqual(c.expect);
  });
  it.each(file.simplify.map((c) => [c.name, c] as const))('simplify: %s', (_, c) => {
    check(c, () => simplifyDebts(c.balances));
  });
});

describe('recurrence.json', () => {
  const file = vectors<{
    occurrence: { name: string; start: string; repeat: Repeat; n: number; expect?: string; error?: string }[];
    between: { name: string; start: string; repeat: Repeat; after: string; until: string; expect: string[] }[];
  }>('recurrence.json');

  it.each(file.occurrence.map((c) => [c.name, c] as const))('occurrence: %s', (_, c) => {
    check(c, () => occurrence(c.start, c.repeat, c.n));
  });
  it.each(file.between.map((c) => [c.name, c] as const))('between: %s', (_, c) => {
    expect(occurrencesBetween(c.start, c.repeat, c.after, c.until)).toEqual(c.expect);
  });
});

describe('csv.json', () => {
  const file = vectors<{
    field: { name: string; value: string; raw?: boolean; expect: string }[];
    export: { name: string; people: string[]; rows: ExportRow[]; expect: string }[];
  }>('csv.json');

  it.each(file.field.map((c) => [c.name, c] as const))('field: %s', (_, c) => {
    expect(csvField(c.value, c.raw ?? false)).toBe(c.expect);
  });
  it.each(file.export.map((c) => [c.name, c] as const))('export: %s', (_, c) => {
    expect(exportCsv(c.people, c.rows)).toBe(c.expect);
  });
});
