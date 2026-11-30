import { currencyExponent, formatAmount, isCurrency, parseAmount, type Extra, type ExtraKind, type Minor } from '@opensplit/core';
import { z } from 'zod';
import { askJson, type AiConfig, type ImageInput, type JsonResponse } from './provider';

/**
 * Reading a receipt photo, and "assign in words". The model returns JSON in a
 * fixed schema; zod checks it again here, and the money is turned into exact
 * minor units with the same rules as the rest of the app. A scan whose lines do
 * not add up to the printed total is tried once more with a stronger model.
 */

export const SCAN_SYSTEM = [
  'You read photos of receipts and bills for a bill-splitting app. Accuracy matters more than speed: people pay each other from these numbers.',
  'Return every purchased line as an item, in the order printed. name: the line text, cleaned up (expand obvious abbreviations, keep it short).',
  'quantity: the count printed on the line (1 when none). amount: the LINE TOTAL as printed (quantity x unit price), a decimal string with a dot, no currency symbol.',
  'Do not return subtotal, total, balance, payment, card, cash, change or loyalty lines as items.',
  'Put tax, VAT, service charge, tip/gratuity (printed or clearly handwritten) and discounts/coupons in extras. A discount amount is positive.',
  'If VAT is already included in the item prices (common in Europe: "incl. VAT"), do NOT add it as an extra.',
  'total: the final amount due including tax, service and any tip shown; null if you cannot read it.',
  'currency: the ISO 4217 code if the symbols, language or address make it clear, else null. date: YYYY-MM-DD or null. merchant: the business name or null.',
  'If the image is not a receipt or bill, set is_receipt to false and return no items.',
].join('\n');

const nullableString = { type: ['string', 'null'] };

export const SCAN_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['is_receipt', 'merchant', 'date', 'currency', 'items', 'extras', 'total'],
  properties: {
    is_receipt: { type: 'boolean' },
    merchant: nullableString,
    date: nullableString,
    currency: nullableString,
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'quantity', 'amount'],
        properties: { name: { type: 'string' }, quantity: { type: 'integer' }, amount: { type: 'string' } },
      },
    },
    extras: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'label', 'amount'],
        properties: {
          kind: { type: 'string', enum: ['tax', 'tip', 'service', 'discount', 'other'] },
          label: { type: 'string' },
          amount: { type: 'string' },
        },
      },
    },
    total: nullableString,
  },
};

const scanSchema = z.object({
  is_receipt: z.boolean(),
  merchant: z.string().max(200).nullable(),
  date: z.string().nullable(),
  currency: z.string().nullable(),
  items: z.array(z.object({ name: z.string().max(200), quantity: z.number().int(), amount: z.string().max(40) })).max(300),
  extras: z.array(z.object({ kind: z.string(), label: z.string().max(100), amount: z.string().max(40) })).max(20),
  total: z.string().max(40).nullable(),
});

export interface ScannedItem {
  name: string;
  quantity: number;
  amount: Minor;
}

export interface ScanResult {
  isReceipt: boolean;
  merchant: string | null;
  date: string | null;
  currency: string;
  items: ScannedItem[];
  extras: Extra[];
  total: Minor | null;
  /** items + extras - total, in minor units; null when there is no total to check against. */
  difference: Minor | null;
}

/**
 * "1.234,50", "1,234.50", "12,50", "$ 8.00", "-5.00" -> a plain decimal for
 * parseAmount. Returns null for text that has no number in it.
 */
export function cleanAmountText(raw: string, exponent: number): string | null {
  let text = raw.replace(/[^\d.,-]/g, '').replace(/^-+/, '');
  if (!/\d/.test(text)) return null;
  const lastDot = text.lastIndexOf('.');
  const lastComma = text.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    // The later one is the decimal mark.
    const decimal = lastDot > lastComma ? '.' : ',';
    const thousands = decimal === '.' ? ',' : '.';
    text = text.split(thousands).join('').replace(decimal, '.');
  } else if (lastComma >= 0) {
    const after = text.length - lastComma - 1;
    // "12,50" is a decimal comma; "1,200" (3 digits after) is thousands, unless the currency has 3 decimals.
    text = after === 3 && exponent !== 3 ? text.replace(/,/g, '') : text.replace(/,/g, (_, i: number) => (i === lastComma ? '.' : ''));
  } else if (lastDot >= 0 && exponent === 0 && text.length - lastDot - 1 === 3) {
    text = text.replace(/\./g, '');
  }
  const parts = text.split('.');
  if (parts.length > 2) text = `${parts.slice(0, -1).join('')}.${parts.at(-1)}`;
  return text;
}

function toMinor(raw: string, currency: string): Minor | null {
  const text = cleanAmountText(raw, currencyExponent(currency));
  if (text === null) return null;
  const [whole, fraction = ''] = text.split('.');
  const exponent = currencyExponent(currency);
  // Round extra decimals (a model that writes 3 decimals for USD) half away from zero.
  const digits = `${whole || '0'}.${fraction}`;
  const value = Number(digits);
  if (!Number.isFinite(value)) return null;
  const rounded = (Math.round(value * 10 ** exponent) / 10 ** exponent).toFixed(exponent);
  try {
    return Math.abs(parseAmount(rounded, currency));
  } catch {
    return null;
  }
}

const EXTRA_KINDS = new Set<ExtraKind>(['tax', 'tip', 'service', 'discount', 'other']);

/** Turn a checked model answer into exact money. `fallbackCurrency` is used when the receipt does not show one. */
export function interpretScan(data: unknown, fallbackCurrency: string): ScanResult {
  const parsed = scanSchema.parse(data);
  const code = parsed.currency?.trim().toUpperCase() ?? '';
  const currency = isCurrency(code) ? code : fallbackCurrency;
  const items: ScannedItem[] = [];
  for (const item of parsed.items) {
    const amount = toMinor(item.amount, currency);
    if (amount === null) continue;
    items.push({ name: item.name.trim() || 'Item', quantity: Math.max(1, Math.min(999, item.quantity)), amount });
  }
  const extras: Extra[] = [];
  let extrasTotal = 0;
  for (const extra of parsed.extras) {
    const amount = toMinor(extra.amount, currency);
    if (amount === null || amount === 0) continue;
    const kind = (EXTRA_KINDS.has(extra.kind.toLowerCase() as ExtraKind) ? extra.kind.toLowerCase() : 'other') as ExtraKind;
    extras.push({ kind, amount: formatAmount(amount, currency) });
    extrasTotal += kind === 'discount' ? -amount : amount;
  }
  const total = parsed.total === null ? null : toMinor(parsed.total, currency);
  const itemsTotal = items.reduce((sum, i) => sum + i.amount, 0);
  const date = parsed.date && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date) ? parsed.date : null;
  return {
    isReceipt: parsed.is_receipt,
    merchant: parsed.merchant?.trim() || null,
    date,
    currency,
    items,
    extras,
    total,
    difference: total === null || items.length === 0 ? null : itemsTotal + extrasTotal - total,
  };
}

export interface ScanAttempt {
  result: ScanResult;
  response: JsonResponse;
  isRetry: boolean;
}

/**
 * Scan with the main model; when the lines do not add up to the total, try
 * once with the retry model and keep whichever answer is closer. Every call is
 * reported through `onCall` (for usage records), including failed retries.
 */
export async function scanReceipt(
  config: AiConfig,
  retryModel: string,
  image: ImageInput,
  fallbackCurrency: string,
  onCall: (attempt: ScanAttempt) => Promise<void>,
  fetcher: typeof fetch = fetch,
): Promise<ScanResult> {
  const request = {
    system: SCAN_SYSTEM,
    text: 'Read this receipt.',
    image,
    schema: SCAN_SCHEMA,
    schemaName: 'receipt',
  };
  const first = await askJson(config, request, fetcher);
  const firstResult = interpretScan(first.data, fallbackCurrency);
  await onCall({ result: firstResult, response: first, isRetry: false });
  if (!firstResult.isReceipt || firstResult.difference === null || firstResult.difference === 0 || retryModel === config.model) return firstResult;

  try {
    const second = await askJson({ ...config, model: retryModel }, request, fetcher);
    const secondResult = interpretScan(second.data, fallbackCurrency);
    await onCall({ result: secondResult, response: second, isRetry: true });
    const off = (r: ScanResult) => (r.difference === null ? Number.MAX_SAFE_INTEGER : Math.abs(r.difference));
    return off(secondResult) < off(firstResult) ? secondResult : firstResult;
  } catch {
    // The retry is a bonus; the first answer stands.
    return firstResult;
  }
}

// ------------------------------------------------------------ assign in words

export const ASSIGN_SYSTEM = [
  'You help a group split a restaurant or shop bill. You get the numbered receipt lines, the numbered people, and what someone said about who had what.',
  'Return one entry for every line the words mention: the line number and the numbers of the people who share it. Several people on one line means they share it equally.',
  '"I", "me" and "my" mean the speaker. "Everyone"/"all of us" means every person listed. Only use line and people numbers that exist.',
  'Leave out lines the words do not mention. Never guess.',
].join('\n');

export const ASSIGN_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['assignments'],
  properties: {
    assignments: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['line', 'people'],
        properties: { line: { type: 'integer' }, people: { type: 'array', items: { type: 'integer' } } },
      },
    },
  },
};

const assignSchema = z.object({
  assignments: z.array(z.object({ line: z.number().int(), people: z.array(z.number().int()).max(50) })).max(300),
});

export interface AssignInput {
  items: { id: string; name: string; amount: string }[];
  people: { id: string; name: string }[];
  speakerId: string;
  text: string;
}

/** Item id -> the user ids who share it. Only lines the words mention. */
export function interpretAssign(data: unknown, input: AssignInput): Map<string, string[]> {
  const parsed = assignSchema.parse(data);
  const out = new Map<string, string[]>();
  for (const a of parsed.assignments) {
    const item = input.items[a.line - 1];
    if (!item) continue;
    const users = [...new Set(a.people.map((p) => input.people[p - 1]?.id).filter((id): id is string => Boolean(id)))];
    if (users.length > 0) out.set(item.id, users);
  }
  return out;
}

export async function assignInWords(config: AiConfig, input: AssignInput, fetcher: typeof fetch = fetch): Promise<{ claims: Map<string, string[]>; response: JsonResponse }> {
  const speaker = input.people.find((p) => p.id === input.speakerId)?.name ?? 'the speaker';
  const text = [
    'Receipt lines:',
    ...input.items.map((item, i) => `${i + 1}. ${item.name} (${item.amount})`),
    '',
    'People:',
    ...input.people.map((p, i) => `${i + 1}. ${p.name}${p.id === input.speakerId ? ' (the speaker)' : ''}`),
    '',
    `${speaker} said: """${input.text.slice(0, 2000)}"""`,
  ].join('\n');
  const response = await askJson(config, { system: ASSIGN_SYSTEM, text, schema: ASSIGN_SCHEMA, schemaName: 'assignments', maxTokens: 4000 }, fetcher);
  return { claims: interpretAssign(response.data, input), response };
}
