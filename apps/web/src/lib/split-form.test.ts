import { computeExpense } from '@opensplit/core';
import { describe, expect, it } from 'vitest';
import {
  applyDefaultSplit,
  buildInput,
  emptyForm,
  fieldFor,
  FORM_ERROR_CODES,
  formFromInput,
  fullAmountForm,
  newItem,
  normalizeAmount,
  preview,
  switchKind,
  type SplitForm,
} from './split-form';

const people = ['me', 'ana', 'ben'];
const base = (patch: Partial<SplitForm> = {}): SplitForm => ({ ...emptyForm('USD', people, 'me'), amount: '30', ...patch });

describe('normalizeAmount', () => {
  it.each([
    ['12.5', '12.5'],
    ['12,5', '12.5'],
    ['1,000', '1000'],
    ['1,234.56', '1234.56'],
    ['1.234,56', '1234.56'],
    [' $ 7.', '7'],
    ['.5', '0.5'],
    ['€30,50', '30.50'],
    ['', ''],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeAmount(input)).toBe(expected);
  });
});

describe('buildInput', () => {
  it('equal split with one person left out', () => {
    const input = buildInput(base({ included: { ben: false } }));
    expect(input).toEqual({
      currency: 'USD',
      total: '30',
      payers: [{ user: 'me', amount: '30' }],
      split: { kind: 'equal', participants: ['me', 'ana'] },
    });
  });

  it('exact, percent, shares and adjustment use per-person values', () => {
    expect(buildInput(base({ kind: 'exact', values: { me: '10', ana: '20' } })).split).toEqual({
      kind: 'exact',
      shares: [
        { user: 'me', amount: '10' },
        { user: 'ana', amount: '20' },
        { user: 'ben', amount: '0' },
      ],
    });
    expect(buildInput(base({ kind: 'percent', values: { me: '50', ana: '25,5', ben: '24.5' } })).split).toMatchObject({
      shares: [{ percent: '50' }, { percent: '25.5' }, { percent: '24.5' }],
    });
    const shares = switchKind(base(), 'shares');
    expect(buildInput(shares).split).toMatchObject({ kind: 'shares', shares: [{ shares: '1' }, { shares: '1' }, { shares: '1' }] });
  });

  it('itemized gets its total from the items, and matches the shared test vector', () => {
    const f = base({
      kind: 'itemized',
      amount: '',
      items: [
        { ...newItem('Burger', '12.00'), claims: { me: '1' } },
        { ...newItem('Fries', '6.00'), claims: { me: '1', ana: '1' } },
        { ...newItem('Beer x3', '9.00'), claims: { ana: '2', ben: '1' } },
        newItem(),
      ],
      taxPercent: '8.875',
      tip: '5.00',
      tipMode: 'amount',
    });
    const input = buildInput(f);
    expect(input.total).toBeUndefined();
    expect(input.payers).toEqual([{ user: 'me', amount: '34.40' }]);
    const nets = Object.fromEntries(computeExpense(input).lines.map((l) => [l.user, l.net]));
    expect(nets).toEqual({ me: 1529, ana: -1147, ben: -382 });
  });

  it('multiple payers and own share', () => {
    const multi = buildInput(base({ payerMode: 'multiple', payerAmounts: { me: '20', ana: '10', ben: '' } }));
    expect(multi.payers).toEqual([
      { user: 'me', amount: '20' },
      { user: 'ana', amount: '10' },
    ]);
    expect(buildInput(base({ payerMode: 'own_share' })).payers).toBe('own_share');
  });

  it('drops zero decimals a currency does not use', () => {
    const input = buildInput({ ...emptyForm('JPY', ['me', 'ana'], 'me'), amount: '1000.00' });
    expect(input.total).toBe('1000');
  });

  it('you owe / they owe the full amount', () => {
    const f = fullAmountForm({ ...emptyForm('USD', ['me', 'ana'], 'me'), amount: '40' }, 'ana', 'me');
    const lines = computeExpense(buildInput(f)).lines;
    expect(lines.find((l) => l.user === 'me')!.net).toBe(-4000);
  });
});

describe('preview', () => {
  it('shows what is left to assign and the money core error', () => {
    const p = preview(base({ kind: 'exact', values: { me: '10', ana: '5' } }));
    expect(p.remaining).toEqual({ value: 1500, unit: 'money' });
    expect(p.error).toBe('sum_mismatch');
    const percent = preview(base({ kind: 'percent', values: { me: '50', ana: '30' } }));
    expect(percent.remaining).toEqual({ value: 20, unit: 'percent' });
  });

  it('gives a result for a valid form and a code for a missing amount', () => {
    expect(preview(base()).result!.lines).toHaveLength(3);
    expect(preview(base({ amount: '' })).error).toBe('no_amount');
  });

  it('tracks what is left for multiple payers', () => {
    expect(preview(base({ payerMode: 'multiple', payerAmounts: { me: '20' } })).payersRemaining).toBe(1000);
  });
});

describe('applyDefaultSplit', () => {
  it('fills percents and shares, with neutral values for people not named', () => {
    const percent = applyDefaultSplit(base(), { kind: 'percent', values: { me: '60', ana: '40' } });
    expect(percent.kind).toBe('percent');
    expect(percent.values).toEqual({ me: '60', ana: '40', ben: '' });
    const shares = applyDefaultSplit(base(), { kind: 'shares', values: { ben: '2' } });
    expect(shares.values).toEqual({ me: '1', ana: '1', ben: '2' });
    const equal = applyDefaultSplit(base(), { kind: 'equal', values: { ben: '0' } });
    expect(equal.included).toEqual({ me: true, ana: true, ben: false });
    const plain = base();
    expect(applyDefaultSplit(plain, null)).toBe(plain);
  });
});

describe('formFromInput', () => {
  it('round-trips every kind', () => {
    const forms: SplitForm[] = [
      base({ included: { ben: false } }),
      base({ kind: 'exact', values: { me: '10', ana: '20', ben: '0' } }),
      base({ kind: 'adjustment', values: { me: '5', ana: '0', ben: '0' } }),
      base({ payerMode: 'multiple', payerAmounts: { me: '15', ana: '15' } }),
      base({
        kind: 'itemized',
        amount: '',
        items: [{ ...newItem('Soup', '8'), claims: { me: '1', ana: '1' } }],
        tip: '10',
        tipMode: 'percent',
        taxPercent: '5',
      }),
    ];
    for (const form of forms) {
      const input = buildInput(form);
      expect(buildInput(formFromInput(input))).toEqual(input);
    }
  });
});

describe('fieldFor', () => {
  it.each([
    ['no_amount', 'amount'],
    ['bad_amount', 'amount'],
    ['too_many_decimals', 'amount'],
    ['no_participants', 'people'],
    ['no_payer', 'payer'],
    ['paid_mismatch', 'payer'],
    ['sum_mismatch', 'split'],
    ['percent_total', 'split'],
    ['no_items', 'split'],
    ['no_description', 'description'],
  ])('%s -> %s', (code, field) => {
    expect(fieldFor(code)).toBe(field);
  });

  it('gives null for errors about the whole form', () => {
    expect(fieldFor('version_conflict')).toBeNull();
    expect(fieldFor('offline')).toBeNull();
    expect(fieldFor(undefined)).toBeNull();
  });

  it('puts an empty amount on the amount field', () => {
    expect(fieldFor(preview(base({ amount: '' })).error)).toBe('amount');
  });
});
