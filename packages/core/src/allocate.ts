import { MoneyError } from './errors';
import { assertMinor, toSafe, type Minor } from './money';

/**
 * Split `total` minor units in proportion to `weights`, so the parts are
 * integers that add up to exactly `total`.
 *
 * Rule (largest remainder): every part gets floor(total * w / W). The minor
 * units left over go one each to the parts with the largest remainder. Ties go
 * to the earlier index (member order). The result is deterministic, so every
 * platform gets the same cents.
 *
 * A negative total is split as its absolute value, then negated.
 */
export function allocate(total: Minor, weights: readonly bigint[]): Minor[] {
  assertMinor(total, 'total');
  if (weights.length === 0) throw new MoneyError('no_participants');

  let weightSum = 0n;
  for (const weight of weights) {
    if (weight < 0n) throw new MoneyError('negative_amount', 'weight below zero');
    weightSum += weight;
  }
  if (weightSum === 0n) throw new MoneyError('zero_weights');

  const negative = total < 0;
  const absolute = BigInt(Math.abs(total));
  const parts: bigint[] = [];
  const remainders: bigint[] = [];
  let given = 0n;

  for (const weight of weights) {
    const product = absolute * weight;
    const part = product / weightSum;
    parts.push(part);
    remainders.push(product % weightSum);
    given += part;
  }

  const left = Number(absolute - given);
  const order = weights
    .map((_, index) => index)
    .sort((i, j) => {
      const ri = remainders[i]!;
      const rj = remainders[j]!;
      if (ri !== rj) return ri > rj ? -1 : 1;
      return i - j;
    });

  for (let k = 0; k < left; k++) {
    const index = order[k]!;
    parts[index] = parts[index]! + 1n;
  }

  return parts.map((part) => toSafe(negative ? -part : part));
}

/** `allocate` with plain integer weights. */
export function allocateInts(total: Minor, weights: readonly number[]): Minor[] {
  return allocate(
    total,
    weights.map((w) => {
      if (!Number.isSafeInteger(w)) throw new MoneyError('bad_amount', `weight ${w}`);
      return BigInt(w);
    }),
  );
}
