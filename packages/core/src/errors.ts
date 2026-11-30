/**
 * Stable error codes. The Swift and Kotlin ports raise the same codes, and the
 * shared test vectors in `packages/test-vectors` refer to them by name.
 */
export type ErrorCode =
  | 'bad_amount'
  | 'too_many_decimals'
  | 'unknown_currency'
  | 'unsafe_integer'
  | 'negative_amount'
  | 'no_participants'
  | 'duplicate_user'
  | 'sum_mismatch'
  | 'percent_total'
  | 'zero_weights'
  | 'adjustment_exceeds_total'
  | 'negative_share'
  | 'unassigned_item'
  | 'paid_mismatch'
  | 'unbalanced'
  | 'bad_date';

export class MoneyError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message?: string) {
    super(message ? `${code}: ${message}` : code);
    this.name = 'MoneyError';
    this.code = code;
  }
}

export function isMoneyError(value: unknown): value is MoneyError {
  return value instanceof MoneyError;
}
