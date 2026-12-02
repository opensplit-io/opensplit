import {
  computeExpense,
  currencyExponent,
  formatAmount,
  isCurrency,
  isMoneyError,
  parseAmount,
  parseDecimal,
  type ExpenseInput,
  type ExpenseResult,
  type Extra,
  type SplitSpec,
} from '@opensplit/core';

/**
 * The add/edit expense form as plain data, and the pure functions that turn it
 * into an ExpenseInput for the money core. Kept free of React so it can be
 * unit tested and reused by the receipt split screen.
 */

export type SplitKind = 'equal' | 'exact' | 'percent' | 'shares' | 'adjustment' | 'reimbursement' | 'itemized';
export type PayerMode = 'single' | 'multiple' | 'own_share';

export interface FormItem {
  key: string;
  name: string;
  amount: string;
  /** userId -> weight. Missing or '' or '0' means not claimed. */
  claims: Record<string, string>;
}

export interface SplitForm {
  currency: string;
  /** The total as typed. Not used for itemized (the items give the total). */
  amount: string;
  /** Everyone in the expense, in display order. */
  people: string[];
  payerMode: PayerMode;
  payer: string;
  payerAmounts: Record<string, string>;
  kind: SplitKind;
  /** equal / reimbursement: who is in. Missing means in. */
  included: Record<string, boolean>;
  /** exact amounts, percents, shares or adjustments, per person. */
  values: Record<string, string>;
  items: FormItem[];
  taxPercent: string;
  tip: string;
  tipMode: 'percent' | 'amount';
  /** Extras the form has no field for (service charge, discounts), kept as they are. */
  otherExtras: Extra[];
}

export class FormError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'FormError';
  }
}

/** The part of the expense form an error belongs to, so it can be shown there. */
export type FormField = 'description' | 'amount' | 'people' | 'payer' | 'split';

const FIELD_FOR: Record<string, FormField> = {
  no_description: 'description',
  no_amount: 'amount',
  bad_amount: 'amount',
  too_many_decimals: 'amount',
  negative_amount: 'amount',
  unsafe_integer: 'amount',
  unknown_currency: 'amount',
  no_participants: 'people',
  not_a_member: 'people',
  not_a_friend: 'people',
  actor_not_in_expense: 'people',
  no_payer: 'payer',
  paid_mismatch: 'payer',
  sum_mismatch: 'split',
  percent_total: 'split',
  zero_weights: 'split',
  adjustment_exceeds_total: 'split',
  negative_share: 'split',
  unassigned_item: 'split',
  no_items: 'split',
};

/** Which field an error code belongs to, or null for errors about the whole form. */
export function fieldFor(code: string | null | undefined): FormField | null {
  return (code && FIELD_FOR[code]) || null;
}

/** Every code buildInput can throw as a FormError. */
export const FORM_ERROR_CODES = ['no_participants', 'no_items', 'no_amount', 'no_payer'] as const;

let itemCounter = 0;
export function newItem(name = '', amount = ''): FormItem {
  itemCounter += 1;
  return { key: `item-${itemCounter}`, name, amount, claims: {} };
}

export function emptyForm(currency: string, people: string[], payer: string): SplitForm {
  return {
    currency,
    amount: '',
    people,
    payerMode: 'single',
    payer,
    payerAmounts: {},
    kind: 'equal',
    included: {},
    values: {},
    items: [newItem()],
    taxPercent: '',
    tip: '',
    tipMode: 'percent',
    otherExtras: [],
  };
}

/**
 * Turn what a person typed into a plain decimal: "1,234.50" and "1.234,50"
 * become "1234.50", "12,5" becomes "12.5", currency signs and spaces go.
 */
export function normalizeAmount(text: string): string {
  let t = text.trim().replace(/[\s'’_]/g, '').replace(/[^\d.,-]/g, '');
  const negative = t.startsWith('-');
  t = t.replace(/-/g, '');
  const dot = t.lastIndexOf('.');
  const comma = t.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) {
    const decimal = dot > comma ? '.' : ',';
    const other = decimal === '.' ? ',' : '.';
    t = t.split(other).join('');
    t = t.replace(decimal, '.');
  } else if (comma >= 0) {
    const parts = t.split(',');
    // One comma followed by exactly three digits reads as a thousands separator ("1,000").
    t = parts.length === 2 && parts[1]!.length === 3 ? parts.join('') : parts.length === 2 ? `${parts[0]}.${parts[1]}` : parts.join('');
  } else if (t.split('.').length > 2) {
    t = t.split('.').join('');
  }
  if (t.endsWith('.')) t = t.slice(0, -1);
  if (t.startsWith('.')) t = `0${t}`;
  return negative && t ? `-${t}` : t;
}

/** Drop decimals the currency does not use when they are only zeros ("1000.00" JPY -> "1000"). */
function fitDecimals(text: string, currency: string): string {
  if (!isCurrency(currency)) return text;
  const exponent = currencyExponent(currency);
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length <= exponent) return text;
  const extra = fraction.slice(exponent);
  if (/^0+$/.test(extra)) {
    const kept = fraction.slice(0, exponent);
    return kept ? `${whole}.${kept}` : whole!;
  }
  return text;
}

export function cleanAmount(text: string, currency: string): string {
  const value = fitDecimals(normalizeAmount(text), currency);
  return value === '' ? '0' : value;
}

function cleanDecimal(text: string): string {
  const value = normalizeAmount(text);
  return value === '' ? '0' : value;
}

/** Minor units for a typed amount, or null when it is not a valid amount yet. */
export function minorOf(text: string, currency: string): number | null {
  if (!text.trim()) return null;
  try {
    return parseAmount(cleanAmount(text, currency), currency);
  } catch {
    return null;
  }
}

function splitSpec(f: SplitForm): SplitSpec {
  const cur = f.currency;
  const value = (user: string, fallback: string) => f.values[user] ?? fallback;
  switch (f.kind) {
    case 'equal':
    case 'reimbursement':
      return { kind: f.kind, participants: f.people.filter((p) => f.included[p] !== false) };
    case 'exact':
      return { kind: 'exact', shares: f.people.map((user) => ({ user, amount: cleanAmount(value(user, ''), cur) })) };
    case 'percent':
      return { kind: 'percent', shares: f.people.map((user) => ({ user, percent: cleanDecimal(value(user, '')) })) };
    case 'shares':
      return { kind: 'shares', shares: f.people.map((user) => ({ user, shares: cleanDecimal(value(user, '')) })) };
    case 'adjustment':
      return {
        kind: 'adjustment',
        shares: f.people.map((user) => ({ user, adjustment: cleanAmount(value(user, ''), cur) })),
      };
    case 'itemized': {
      const items = f.items
        .filter((item) => item.name.trim() !== '' || item.amount.trim() !== '')
        .map((item) => {
          const claims = f.people
            .filter((user) => {
              const weight = item.claims[user];
              return weight !== undefined && weight !== '' && normalizeAmount(weight) !== '0';
            })
            .map((user) => {
              const weight = cleanDecimal(item.claims[user]!);
              return weight === '1' ? { user } : { user, weight };
            });
          const name = item.name.trim();
          return { ...(name ? { name } : {}), amount: cleanAmount(item.amount, cur), claims };
        });
      const extras: Extra[] = [];
      if (f.taxPercent.trim() && cleanDecimal(f.taxPercent) !== '0') {
        extras.push({ kind: 'tax', percent: cleanDecimal(f.taxPercent) });
      }
      if (f.tip.trim()) {
        const tip = f.tipMode === 'percent' ? cleanDecimal(f.tip) : cleanAmount(f.tip, cur);
        if (tip !== '0') extras.push(f.tipMode === 'percent' ? { kind: 'tip', percent: tip } : { kind: 'tip', amount: tip });
      }
      extras.push(...f.otherExtras);
      return { kind: 'itemized', items, extras };
    }
  }
}

/** Build the money core input. Throws MoneyError (bad numbers) or FormError (missing choices). */
export function buildInput(f: SplitForm): ExpenseInput {
  const cur = f.currency;
  if (f.people.length === 0) throw new FormError('no_participants');
  const split = splitSpec(f);

  let totalText: string;
  if (f.kind === 'itemized') {
    if (split.kind === 'itemized' && split.items.length === 0) throw new FormError('no_items');
    totalText = formatAmount(computeExpense({ currency: cur, payers: 'own_share', split }).total, cur);
  } else {
    if (!f.amount.trim()) throw new FormError('no_amount');
    totalText = cleanAmount(f.amount, cur);
  }

  let payers: ExpenseInput['payers'];
  if (f.payerMode === 'own_share') payers = 'own_share';
  else if (f.payerMode === 'single') {
    if (!f.people.includes(f.payer)) throw new FormError('no_payer');
    payers = [{ user: f.payer, amount: totalText }];
  } else {
    payers = f.people
      .filter((user) => (f.payerAmounts[user] ?? '').trim() !== '' && cleanAmount(f.payerAmounts[user]!, cur) !== '0')
      .map((user) => ({ user, amount: cleanAmount(f.payerAmounts[user]!, cur) }));
    if (payers.length === 0) throw new FormError('no_payer');
  }

  return { currency: cur, ...(f.kind === 'itemized' ? {} : { total: totalText }), payers, split };
}

export interface Remaining {
  /** Minor units (exact, adjustment, multiple payers) or percent points (percent). */
  value: number;
  unit: 'money' | 'percent';
}

export interface Preview {
  input?: ExpenseInput;
  result?: ExpenseResult;
  /** An error code from the money core or the form. */
  error?: string;
  /** What is left to assign, for kinds where people type amounts. */
  remaining?: Remaining;
  /** For multiple payers: what is left to pay. */
  payersRemaining?: number;
}

function sumMinor(values: string[], currency: string): number | null {
  let sum = 0;
  for (const v of values) {
    if (!v.trim()) continue;
    const m = minorOf(v, currency);
    if (m === null) return null;
    sum += m;
  }
  return sum;
}

export function remainingFor(f: SplitForm): Remaining | undefined {
  const total = minorOf(f.amount, f.currency);
  const values = f.people.map((p) => f.values[p] ?? '');
  if (f.kind === 'exact' || f.kind === 'adjustment') {
    const sum = sumMinor(values, f.currency);
    if (total === null || sum === null) return undefined;
    return { value: total - sum, unit: 'money' };
  }
  if (f.kind === 'percent') {
    let sum = 0n;
    for (const v of values) {
      if (!v.trim()) continue;
      try {
        sum += parseDecimal(cleanDecimal(v));
      } catch {
        return undefined;
      }
    }
    return { value: Number(1_000_000n - sum) / 10_000, unit: 'percent' };
  }
  return undefined;
}

export function preview(f: SplitForm): Preview {
  const out: Preview = {};
  const remaining = remainingFor(f);
  if (remaining) out.remaining = remaining;
  try {
    const input = buildInput(f);
    out.input = input;
    if (f.payerMode === 'multiple' && Array.isArray(input.payers)) {
      const total = f.kind === 'itemized' ? computeExpense({ ...input, payers: 'own_share' }).total : minorOf(f.amount, f.currency);
      const paid = sumMinor(input.payers.map((p) => p.amount), f.currency);
      if (total !== null && paid !== null) out.payersRemaining = total - paid;
    }
    out.result = computeExpense(input);
  } catch (error) {
    if (isMoneyError(error) || error instanceof FormError) out.error = error.code;
    else throw error;
  }
  return out;
}

/** The users an input names, split people first, then payers (same order the money core uses). */
function usersOf(input: ExpenseInput): string[] {
  const out: string[] = [];
  const add = (u: string) => {
    if (!out.includes(u)) out.push(u);
  };
  const split = input.split;
  if (split.kind === 'equal' || split.kind === 'reimbursement') split.participants.forEach(add);
  else if (split.kind === 'itemized') split.items.forEach((i) => i.claims.forEach((c) => add(c.user)));
  else split.shares.forEach((s) => add(s.user));
  if (input.payers !== 'own_share') input.payers.forEach((p) => add(p.user));
  return out;
}

/** Load a saved expense back into the form (for editing). `extraPeople` are offered but not included. */
export function formFromInput(input: ExpenseInput, extraPeople: readonly string[] = []): SplitForm {
  const named = usersOf(input);
  const people = [...named, ...extraPeople.filter((p) => !named.includes(p))];
  const firstPayer = input.payers === 'own_share' ? named[0]! : input.payers[0]!.user;
  const form = emptyForm(input.currency, people, firstPayer);
  form.amount = input.total ?? '';
  form.kind = input.split.kind;

  if (input.payers === 'own_share') form.payerMode = 'own_share';
  else if (input.payers.length === 1) form.payerMode = 'single';
  else {
    form.payerMode = 'multiple';
    form.payerAmounts = Object.fromEntries(input.payers.map((p) => [p.user, p.amount]));
  }

  const split = input.split;
  switch (split.kind) {
    case 'equal':
    case 'reimbursement':
      form.included = Object.fromEntries(people.map((p) => [p, split.participants.includes(p)]));
      break;
    case 'exact':
      form.values = Object.fromEntries(split.shares.map((s) => [s.user, s.amount]));
      break;
    case 'percent':
      form.values = Object.fromEntries(split.shares.map((s) => [s.user, s.percent]));
      break;
    case 'shares':
      form.values = Object.fromEntries(split.shares.map((s) => [s.user, s.shares]));
      break;
    case 'adjustment':
      form.values = Object.fromEntries(split.shares.map((s) => [s.user, s.adjustment]));
      break;
    case 'itemized':
      form.items = split.items.map((item) => ({
        ...newItem(item.name ?? '', item.amount),
        claims: Object.fromEntries(item.claims.map((c) => [c.user, c.weight ?? '1'])),
      }));
      for (const extra of split.extras ?? []) {
        if (extra.kind === 'tax' && extra.percent !== undefined && !form.taxPercent) form.taxPercent = extra.percent;
        else if (extra.kind === 'tip' && !form.tip) {
          form.tipMode = extra.percent !== undefined ? 'percent' : 'amount';
          form.tip = extra.percent ?? extra.amount ?? '';
        } else form.otherExtras.push(extra);
      }
      // A single payer of an itemized bill paid the whole (computed) total.
      if (form.payerMode === 'single') form.amount = '';
      break;
  }
  return form;
}

/** Good starting values when the person switches split type. */
export function switchKind(f: SplitForm, kind: SplitKind): SplitForm {
  const next: SplitForm = { ...f, kind };
  if (kind === 'shares') next.values = Object.fromEntries(f.people.map((p) => [p, '1']));
  else if (kind === 'exact' || kind === 'percent' || kind === 'adjustment') next.values = {};
  if (kind === 'itemized' && f.items.length === 0) next.items = [newItem()];
  return next;
}

/**
 * Start a new form from a group's default split ("rent is 60/40"). People not
 * named in the default get the neutral value, so a new member is not left out
 * by accident.
 */
export function applyDefaultSplit(f: SplitForm, split: { kind: 'equal' | 'percent' | 'shares'; values: Record<string, string> } | null): SplitForm {
  if (!split) return f;
  if (split.kind === 'equal') {
    return { ...f, kind: 'equal', included: Object.fromEntries(f.people.map((p) => [p, split.values[p] !== '0'])) };
  }
  const neutral = split.kind === 'shares' ? '1' : '';
  return { ...f, kind: split.kind, values: Object.fromEntries(f.people.map((p) => [p, split.values[p] ?? neutral])) };
}

/** "You owe the full amount" / "They owe the full amount" for two people (Splitwise's quick modes). */
export function fullAmountForm(f: SplitForm, payer: string, debtor: string): SplitForm {
  return {
    ...f,
    payerMode: 'single',
    payer,
    kind: 'exact',
    values: Object.fromEntries(f.people.map((p) => [p, p === debtor ? normalizeAmount(f.amount) || '0' : '0'])),
  };
}
