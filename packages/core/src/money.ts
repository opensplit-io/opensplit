import { currencyExponent } from './currency';
import { MoneyError } from './errors';

/**
 * Amounts are always integers in the currency's minor unit (cents for USD,
 * yen for JPY, fils for KWD). They are plain JS numbers, checked to be safe
 * integers; intermediate math that can overflow uses BigInt.
 */
export type Minor = number;

const MAX = BigInt(Number.MAX_SAFE_INTEGER);
const MIN = -MAX;

export function assertMinor(value: number, what = 'amount'): void {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError('bad_amount', `${what} must be a safe integer, got ${value}`);
  }
}

export function toSafe(value: bigint): number {
  if (value > MAX || value < MIN) throw new MoneyError('unsafe_integer', String(value));
  return Number(value);
}

const AMOUNT_RE = /^(-)?(\d+)(?:\.(\d+))?$/;

/**
 * Parse a plain decimal string ("12.34", "-3.5", "1000") into minor units.
 * No thousands separators and no symbols: the UI normalizes input first.
 * More decimals than the currency allows is an error, never a silent round.
 */
export function parseAmount(text: string, currency: string): Minor {
  const exponent = currencyExponent(currency);
  const match = AMOUNT_RE.exec(text.trim());
  if (!match) throw new MoneyError('bad_amount', JSON.stringify(text));
  const negative = match[1] === '-';
  const whole = match[2]!;
  const fraction = match[3] ?? '';
  if (fraction.length > exponent) {
    throw new MoneyError('too_many_decimals', `${text} has more than ${exponent} decimals for ${currency}`);
  }
  const digits = whole + fraction.padEnd(exponent, '0');
  const value = BigInt(digits);
  return toSafe(negative ? -value : value);
}

/** Format minor units as a plain decimal string ("12.34", "-0.05", "1234" for JPY). */
export function formatAmount(minor: Minor, currency: string): string {
  assertMinor(minor);
  const exponent = currencyExponent(currency);
  const negative = minor < 0;
  const digits = String(Math.abs(minor));
  if (exponent === 0) return (negative ? '-' : '') + digits;
  const padded = digits.padStart(exponent + 1, '0');
  return `${negative ? '-' : ''}${padded.slice(0, -exponent)}.${padded.slice(-exponent)}`;
}

/** Decimals used for percentages and share weights ("33.3333" -> 333333). */
export const DECIMAL_SCALE = 4;
const SCALE_FACTOR = 10n ** BigInt(DECIMAL_SCALE);
/** 100% at DECIMAL_SCALE. */
export const HUNDRED_PERCENT = 100n * SCALE_FACTOR;

const DECIMAL_RE = /^(\d+)(?:\.(\d+))?$/;

/** Parse a non-negative decimal ("1.5", "33.3333") into an integer at DECIMAL_SCALE. */
export function parseDecimal(text: string): bigint {
  const trimmed = text.trim();
  if (trimmed.startsWith('-')) throw new MoneyError('negative_amount', text);
  const match = DECIMAL_RE.exec(trimmed);
  if (!match) throw new MoneyError('bad_amount', JSON.stringify(text));
  const fraction = match[2] ?? '';
  if (fraction.length > DECIMAL_SCALE) {
    throw new MoneyError('too_many_decimals', `${text} has more than ${DECIMAL_SCALE} decimals`);
  }
  return BigInt(match[1]! + fraction.padEnd(DECIMAL_SCALE, '0'));
}

/**
 * `percent`% of `amount`, rounded half away from zero. Used to turn
 * "tax 8.875%" into a minor-unit amount before an itemized split.
 */
export function percentOf(amount: Minor, percent: string): Minor {
  assertMinor(amount);
  const product = BigInt(amount) * parseDecimal(percent);
  const quotient = product / HUNDRED_PERCENT;
  const remainder = product % HUNDRED_PERCENT;
  const absRemainder = remainder < 0n ? -remainder : remainder;
  if (absRemainder * 2n >= HUNDRED_PERCENT) {
    return toSafe(quotient + (product < 0n ? -1n : 1n));
  }
  return toSafe(quotient);
}
