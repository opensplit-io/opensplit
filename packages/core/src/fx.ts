import { allocate } from './allocate';
import { currencyExponent } from './currency';
import { MoneyError } from './errors';
import { assertMinor, formatAmount, type Minor } from './money';
import type { ExpenseInput, UserId } from './splits';

/**
 * Currency conversion with exact integer math. A rate is a positive decimal
 * string ("1.096", "0.000012") meaning: 1 unit of `from` = rate units of `to`.
 * Results round half away from zero, the same rule as the rest of the core.
 */

const RATE_SCALE = 12;
const RATE_RE = /^(\d+)(?:\.(\d+))?$/;

interface Fraction {
  num: bigint;
  den: bigint;
}

function parseRate(rate: string): Fraction {
  const match = RATE_RE.exec(rate.trim());
  if (!match) throw new MoneyError('bad_amount', `rate ${JSON.stringify(rate)}`);
  const fraction = match[2] ?? '';
  const num = BigInt(match[1]! + fraction);
  if (num === 0n) throw new MoneyError('bad_amount', 'rate is zero');
  return { num, den: 10n ** BigInt(fraction.length) };
}

function divRound(n: bigint, d: bigint): bigint {
  const negative = n < 0n !== d < 0n;
  const an = n < 0n ? -n : n;
  const ad = d < 0n ? -d : d;
  let q = an / ad;
  if ((an % ad) * 2n >= ad) q += 1n;
  return negative ? -q : q;
}

/** A positive decimal as a rate string with at most 12 decimals, trailing zeros removed. */
function fractionToRate(f: Fraction): string {
  const scaled = divRound(f.num * 10n ** BigInt(RATE_SCALE), f.den);
  if (scaled <= 0n) throw new MoneyError('bad_amount', 'rate rounds to zero');
  const digits = scaled.toString().padStart(RATE_SCALE + 1, '0');
  const whole = digits.slice(0, -RATE_SCALE);
  const fraction = digits.slice(-RATE_SCALE).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

/** A JSON number from a rate feed as a rate string (no exponent notation, no float noise). */
export function rateFromNumber(value: number): string | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const text = value.toFixed(RATE_SCALE).replace(/\.?0+$/, '');
  return text === '0' ? null : text;
}

/**
 * Rate from `from` to `to` when both are known against one base:
 * baseToFrom = 1 base in `from`, baseToTo = 1 base in `to`.
 */
export function crossRate(baseToFrom: string, baseToTo: string): string {
  const a = parseRate(baseToFrom);
  const b = parseRate(baseToTo);
  // (b.num / b.den) / (a.num / a.den)
  return fractionToRate({ num: b.num * a.den, den: b.den * a.num });
}

/** Convert `amount` minor units of `from` into minor units of `to`. */
export function convertAmount(amount: Minor, from: string, to: string, rate: string): Minor {
  assertMinor(amount);
  if (from === to) return amount;
  const r = parseRate(rate);
  const shift = currencyExponent(to) - currencyExponent(from);
  let num = BigInt(amount) * r.num;
  let den = r.den;
  if (shift > 0) num *= 10n ** BigInt(shift);
  else if (shift < 0) den *= 10n ** BigInt(-shift);
  const result = divRound(num, den);
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new MoneyError('bad_amount', 'converted amount too large');
  return Number(result);
}

export interface ConvertibleLine {
  user: UserId;
  paid: Minor;
  owed: Minor;
}

/**
 * An expense moved to another currency. The new total is converted once, then
 * shared out in proportion to what each person paid and owed before, so the
 * shares still add up to the total exactly. The result is an exact split
 * (the original split type cannot always survive rounding in a new currency).
 */
export function convertedInput(lines: readonly ConvertibleLine[], from: string, to: string, rate: string): ExpenseInput {
  const total = lines.reduce((sum, l) => sum + l.paid, 0);
  if (total <= 0) throw new MoneyError('bad_amount', 'nothing to convert');
  const newTotal = convertAmount(total, from, to, rate);
  if (newTotal <= 0) throw new MoneyError('bad_amount', 'converted total is zero');
  const paid = allocate(
    newTotal,
    lines.map((l) => BigInt(l.paid)),
  );
  const owed = allocate(
    newTotal,
    lines.map((l) => BigInt(l.owed)),
  );
  return {
    currency: to,
    total: formatAmount(newTotal, to),
    payers: lines.flatMap((l, i) => (paid[i]! > 0 ? [{ user: l.user, amount: formatAmount(paid[i]!, to) }] : [])),
    split: { kind: 'exact', shares: lines.map((l, i) => ({ user: l.user, amount: formatAmount(owed[i]!, to) })) },
  };
}
