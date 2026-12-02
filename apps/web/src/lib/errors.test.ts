import { describe, expect, it } from 'vitest';
import { codeMessage, hasMessage } from './errors';
import { FORM_ERROR_CODES } from './split-form';

// Every code the money core can throw (packages/core/src/errors.ts).
const MONEY_CODES = [
  'bad_amount',
  'too_many_decimals',
  'unknown_currency',
  'unsafe_integer',
  'negative_amount',
  'no_participants',
  'duplicate_user',
  'sum_mismatch',
  'percent_total',
  'zero_weights',
  'adjustment_exceeds_total',
  'negative_share',
  'unassigned_item',
  'paid_mismatch',
  'unbalanced',
  'bad_date',
];

describe('error messages', () => {
  it.each([...MONEY_CODES, ...FORM_ERROR_CODES, 'no_description'])('%s has a message', (code) => {
    expect(hasMessage(code)).toBe(true);
  });

  it('says "Enter an amount above zero." for an empty amount', () => {
    expect(codeMessage('no_amount')).toBe('Enter an amount above zero.');
  });

  it('never shows a raw code', () => {
    expect(codeMessage('some_new_code')).toBe('Something went wrong. Try again.');
  });
});
