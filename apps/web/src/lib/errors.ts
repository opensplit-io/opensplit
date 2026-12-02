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
  code_cooldown: 'A code was just sent. Check your email, or wait a minute for a new one.',
  passkey_invalid: 'The passkey could not be checked. Try again.',
  passkey_unknown: 'This passkey is not known here. Create an account or use another sign-in method.',
  passkey_exists: 'That passkey is already saved.',
  challenge_invalid: 'This took too long. Start again with a new code.',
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
  // Receipts and AI
  receipt_saved: 'This receipt is already saved as an expense.',
  no_image: 'Add a photo of the receipt first.',
  no_items: 'Add at least one item first.',
  not_a_receipt: 'That photo does not look like a receipt. Try a sharper photo, or type the items.',
  unassigned_items: 'Some items have nobody yet. Claim them, or use “Split the rest evenly”.',
  not_in_receipt: 'That person is not in this receipt.',
  credits_required: 'You are out of receipt credits. Type the items (always free), top up in Settings, or add your own AI key.',
  needs_key: 'This server has no AI key. Add your own key in Settings to scan receipts.',
  ai_failed: 'The AI could not read this. Try again, or type the items.',
  ai_refused: 'The AI would not read this photo.',
  ai_bad_key: 'The AI provider did not accept that key.',
  ai_key_check_failed: 'The key could not be checked. Try again in a minute.',
  ai_rate_limited: 'The AI is busy. Try again in a minute.',
  keys_unavailable: 'Own AI keys are not set up on this server.',
  bad_image_type: 'Use a JPEG, PNG, WebP or GIF photo.',
  image_too_large: 'That photo is too large.',
  empty_image: 'That photo is empty.',
  // Receipt credits
  billing_unavailable: 'Receipt credits cannot be bought here yet. Get them in the OpenSplit phone app.',
  billing_failed: 'The payment service did not answer. Try again in a minute.',
  purchase_pending: 'The payment is still pending. Your credits arrive when it goes through.',
  purchase_other_account: 'This purchase belongs to another OpenSplit account.',
  bad_signature: 'The purchase could not be checked.',
  unknown_product: 'That is not an OpenSplit purchase.',
  wrong_app: 'That is not an OpenSplit purchase.',
  wrong_environment: 'That purchase was made in a test store.',
  purchase_unknown: 'The store does not know this purchase.',
  // Import and backup
  file_too_large: 'That file is too large (5 MB at most).',
  empty_file: 'That file is empty.',
  not_a_backup: 'That is not an OpenSplit backup file.',
  not_splitwise_csv: 'That is not a Splitwise export. In Splitwise, open a group and choose “Export as spreadsheet”.',
  choose_yourself: 'Choose which person in the file is you.',
  unknown_statement: 'That file could not be read. Use a CSV, OFX or QFX statement from your bank.',
  import_too_large: 'That file has too many expenses to import at once.',
  unknown_person: 'An expense names someone who is not in the file.',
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
  unsafe_integer: 'That amount is too large.',
  unbalanced: 'The amounts do not balance. Check the split and who paid.',
  // Form codes (apps/web/src/lib/split-form.ts)
  no_amount: 'Enter an amount above zero.',
  no_payer: 'Choose who paid.',
  no_description: 'Enter a description.',
};

/** True when `code` has its own message (not the generic fallback). */
export function hasMessage(code: string): boolean {
  return code in MESSAGES;
}

export function messageFor(error: unknown): string {
  const code = error instanceof ApiError ? error.code : error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : '';
  return MESSAGES[code] ?? (error instanceof ApiError && error.status >= 500 ? 'Something went wrong on our side. Try again.' : 'Something went wrong. Try again.');
}

/** Plain text for an error code. Never shows the raw code to people. */
export function codeMessage(code: string): string {
  const message = MESSAGES[code];
  if (message) return message;
  console.warn(`No message for error code "${code}"`);
  return 'Something went wrong. Try again.';
}
