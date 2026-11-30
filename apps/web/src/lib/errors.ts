import { ApiError } from './api';

/** Plain-language text for the API's and the money core's error codes. */
const MESSAGES: Record<string, string> = {
  offline: 'You seem to be offline. Check your connection and try again.',
  unauthorized: 'Please sign in again.',
  not_found: 'That no longer exists, or you do not have access to it.',
  bad_request: 'Something in the form is not right.',
  bad_origin: 'That request came from another site, so it was blocked.',
  bad_email: 'That email address does not look right.',
  code_invalid: 'That code is wrong or has expired. Ask for a new one.',
  too_many_codes: 'Too many codes were sent. Wait a while and try again.',
  passkey_invalid: 'The passkey could not be checked. Try again.',
  passkey_unknown: 'This passkey is not known here. Create an account or use another sign-in method.',
  passkey_exists: 'That passkey is already saved.',
  challenge_invalid: 'This sign-in took too long. Start again.',
  last_sign_in_method: 'You cannot remove your only sign-in method. Add another one first.',
  link_apple_or_google_first: 'Link Apple or Google first, so you can still get back in.',
  link_required: 'This email belongs to an account that only signs in with Apple or Google.',
  email_taken: 'An account already uses that email.',
  email_unavailable: 'That email cannot be used.',
  not_a_friend: 'You can only add your friends here.',
  not_a_member: 'Everyone in a group expense must be in the group.',
  actor_not_in_expense: 'You must be part of an expense outside a group.',
  not_settled: 'Settle up first. This person still has a balance.',
  nothing_owed: 'This friend does not owe you anything.',
  no_email: 'This friend has no email address yet.',
  reminded_recently: 'You already sent a reminder today.',
  version_conflict: 'Someone else changed this at the same time. Your view is now up to date: check it and save again.',
  deleted: 'This expense was deleted.',
  id_taken: 'Please try saving again.',
  duplicate_user: 'The same person is in there twice.',
  // Money core codes (packages/core/src/errors.ts)
  bad_amount: 'Enter an amount above zero.',
  too_many_decimals: 'That currency does not use that many decimals.',
  unknown_currency: 'That currency is not supported.',
  negative_amount: 'Amounts cannot be negative here.',
  no_participants: 'Choose at least one person to split with.',
  sum_mismatch: 'The amounts do not add up to the total.',
  percent_total: 'The percentages must add up to 100%.',
  zero_weights: 'Give at least one person a share.',
  adjustment_exceeds_total: 'The adjustments are larger than the total.',
  negative_share: 'A discount makes someone’s share negative.',
  unassigned_item: 'Every item needs at least one person.',
  paid_mismatch: 'What people paid must add up to the total.',
  bad_date: 'That date does not exist.',
};

export function messageFor(error: unknown): string {
  const code = error instanceof ApiError ? error.code : error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : '';
  return MESSAGES[code] ?? (error instanceof ApiError && error.status >= 500 ? 'Something went wrong on our side. Try again.' : 'Something went wrong. Try again.');
}

export function codeMessage(code: string): string {
  return MESSAGES[code] ?? code;
}
