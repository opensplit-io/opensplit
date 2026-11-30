import { isCurrency } from './currency';
import { MoneyError } from './errors';
import { formatAmount, parseAmount, type Minor } from './money';

/**
 * Bringing data in: Splitwise's own CSV export (so people can move their
 * groups over), and bank or card statements (CSV, OFX, QFX) so card spending
 * can become shared expenses. Everything here is pure parsing; the apps show
 * the result for review before anything is saved.
 */

// ------------------------------------------------------------ CSV

/** RFC 4180 CSV: quoted fields, doubled quotes, CRLF or LF, a BOM at the start. Detects ; or tab as separator. */
export function parseCsv(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, '');
  const firstLine = input.slice(0, input.search(/\r?\n/) === -1 ? undefined : input.search(/\r?\n/));
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let quoted = false;
  for (const ch of firstLine) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch in counts) counts[ch as keyof typeof counts]++;
  }
  const sep = counts[';'] > counts[','] && counts[';'] >= counts['\t'] ? ';' : counts['\t'] > counts[','] ? '\t' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === sep) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

// ------------------------------------------------------------ amounts and dates in the wild

/** "1.234,56", "(12.00)", "-$5", "12.00-" , "€ 3,50" -> "-12.00"-style decimal text, or null. */
export function normalizeAmount(raw: string): string | null {
  let text = raw.trim();
  if (!text) return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  if (text.endsWith('-')) {
    negative = !negative;
    text = text.slice(0, -1);
  }
  if (text.includes('-')) negative = !negative;
  text = text.replace(/[^\d.,]/g, '');
  if (!/\d/.test(text)) return null;
  const lastDot = text.lastIndexOf('.');
  const lastComma = text.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? '.' : ',';
    text = text.split(decimal === '.' ? ',' : '.').join('').replace(decimal, '.');
  } else if (lastComma >= 0) {
    // "12,50" is a decimal comma; "1,234" is a thousands separator.
    text = text.length - lastComma - 1 === 3 && text.indexOf(',') === lastComma && text.length > 4 ? text.replace(',', '') : text.replace(/,/g, (_, i: number) => (i === lastComma ? '.' : ''));
  }
  const parts = text.split('.');
  if (parts.length > 2) text = `${parts.slice(0, -1).join('')}.${parts.at(-1)}`;
  if (text.startsWith('.')) text = `0${text}`;
  return negative ? `-${text}` : text;
}

const ISO = /^(\d{4})-(\d{1,2})-(\d{1,2})/;
const SLASHED = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})/;
const COMPACT = /^(\d{4})(\d{2})(\d{2})/;

function valid(y: number, m: number, d: number): boolean {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export type DateOrder = 'ymd' | 'mdy' | 'dmy';

/**
 * Work out how a column of dates is written. "03/04/2026" is ambiguous on its
 * own; across a whole statement one order usually fits every row (a 13 or more
 * in the first place means day first). Ties go to month first.
 */
export function guessDateOrder(samples: readonly string[]): DateOrder {
  let mdy = 0;
  let dmy = 0;
  for (const s of samples) {
    const t = s.trim();
    if (ISO.test(t) || COMPACT.test(t)) return 'ymd';
    const m = SLASHED.exec(t);
    if (!m) continue;
    const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (m[1]!.length === 4) return 'ymd';
    const year = c < 100 ? 2000 + c : c;
    if (valid(year, a, b)) mdy++;
    if (valid(year, b, a)) dmy++;
  }
  return dmy > mdy ? 'dmy' : 'mdy';
}

export function parseLooseDate(raw: string, order: DateOrder = 'mdy'): string | null {
  const t = raw.trim();
  let m = ISO.exec(t);
  if (m) return valid(+m[1]!, +m[2]!, +m[3]!) ? iso(+m[1]!, +m[2]!, +m[3]!) : null;
  m = COMPACT.exec(t);
  if (m) return valid(+m[1]!, +m[2]!, +m[3]!) ? iso(+m[1]!, +m[2]!, +m[3]!) : null;
  m = SLASHED.exec(t);
  if (!m) return null;
  let [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (m[1]!.length === 4) return valid(a, b, c) ? iso(a, b, c) : null;
  if (c < 100) c += 2000;
  if (order === 'dmy') [a, b] = [b, a];
  return valid(c, a, b) ? iso(c, a, b) : null;
}

// ------------------------------------------------------------ bank and card statements

export interface Transaction {
  /** A stable id from the bank when there is one (OFX FITID), else a hash of the row. */
  id: string;
  date: string;
  description: string;
  /** Decimal text, negative for money out (a purchase), positive for money in. */
  amount: string;
  currency: string | null;
}

/** A source of transactions. Files today; a bank connection could implement the same shape later. */
export interface TransactionSource {
  id: 'ofx' | 'csv';
  label: string;
  /** Can this source read this file? */
  detect(text: string, filename?: string): boolean;
  parse(text: string, options?: { currency?: string }): Transaction[];
}

function rowId(...parts: string[]): string {
  let h = 2166136261;
  for (const ch of parts.join('|')) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return `row-${(h >>> 0).toString(36)}`;
}

function ofxTag(block: string, tag: string): string | null {
  // OFX 1.x is SGML (closing tags optional); 2.x is XML. Both: <TAG>value
  const m = new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i').exec(block);
  return m ? m[1]!.trim() : null;
}

function decodeEntities(text: string): string {
  return text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

export const ofxSource: TransactionSource = {
  id: 'ofx',
  label: 'OFX / QFX (bank download)',
  detect: (text, filename) => /\.(ofx|qfx)$/i.test(filename ?? '') || /<OFX>/i.test(text) || /OFXHEADER/i.test(text),
  parse(text, options) {
    const currency = ofxTag(text, 'CURDEF')?.toUpperCase() ?? options?.currency ?? null;
    const out: Transaction[] = [];
    const blocks = text.split(/<STMTTRN>/i).slice(1);
    for (const raw of blocks) {
      const block = raw.split(/<\/STMTTRN>/i)[0]!;
      const date = parseLooseDate(ofxTag(block, 'DTPOSTED') ?? '', 'ymd');
      const amount = normalizeAmount(ofxTag(block, 'TRNAMT') ?? '');
      if (!date || amount === null) continue;
      const name = decodeEntities(ofxTag(block, 'NAME') ?? '');
      const memo = decodeEntities(ofxTag(block, 'MEMO') ?? '');
      const description = (name || memo || 'Transaction').replace(/\s+/g, ' ').trim();
      out.push({ id: ofxTag(block, 'FITID') ?? rowId(date, amount, description), date, description, amount, currency: currency && isCurrency(currency) ? currency : null });
    }
    return out;
  },
};

const DATE_HEADERS = /^(date|posted|posting date|transaction date|trans\.? date|booking date|value date|datum|fecha|data)$/i;
const DESC_HEADERS = /^(description|payee|name|merchant|details|memo|narrative|transaction|beschreibung|concepto|libellé)$/i;
const AMOUNT_HEADERS = /^(amount|value|betrag|importe|montant|transaction amount)$/i;
const DEBIT_HEADERS = /^(debit|withdrawal|withdrawals|money out|paid out|out)$/i;
const CREDIT_HEADERS = /^(credit|deposit|deposits|money in|paid in|in)$/i;
const CURRENCY_HEADERS = /^(currency|ccy|währung|moneda|devise)$/i;

export const csvSource: TransactionSource = {
  id: 'csv',
  label: 'CSV (bank or card export)',
  detect: (text, filename) => /\.csv$/i.test(filename ?? '') || (!ofxSource.detect(text) && parseCsv(text.slice(0, 2000)).length > 1),
  parse(text, options) {
    const rows = parseCsv(text);
    // The header is the first row that names a date column and an amount (or debit/credit) column.
    const headerIndex = rows.findIndex((r) => r.some((h) => DATE_HEADERS.test(h.trim())) && r.some((h) => AMOUNT_HEADERS.test(h.trim()) || DEBIT_HEADERS.test(h.trim())));
    if (headerIndex < 0) throw new MoneyError('bad_amount', 'no date and amount columns found');
    const header = rows[headerIndex]!.map((h) => h.trim());
    const col = (re: RegExp) => header.findIndex((h) => re.test(h));
    const dateCol = col(DATE_HEADERS);
    let descCol = col(DESC_HEADERS);
    if (descCol < 0) descCol = header.findIndex((_, i) => i !== dateCol);
    const amountCol = col(AMOUNT_HEADERS);
    const debitCol = col(DEBIT_HEADERS);
    const creditCol = col(CREDIT_HEADERS);
    const currencyCol = col(CURRENCY_HEADERS);
    const body = rows.slice(headerIndex + 1);
    const order = guessDateOrder(body.map((r) => r[dateCol] ?? ''));

    const out: Transaction[] = [];
    for (const r of body) {
      const date = parseLooseDate(r[dateCol] ?? '', order);
      if (!date) continue;
      let amount: string | null = null;
      if (amountCol >= 0) amount = normalizeAmount(r[amountCol] ?? '');
      else {
        const debit = normalizeAmount(r[debitCol] ?? '');
        const credit = creditCol >= 0 ? normalizeAmount(r[creditCol] ?? '') : null;
        if (debit && Number(debit) !== 0) amount = debit.startsWith('-') ? debit : `-${debit}`;
        else if (credit && Number(credit) !== 0) amount = credit.replace(/^-/, '');
      }
      if (amount === null || Number(amount) === 0) continue;
      const description = (r[descCol] ?? '').replace(/\s+/g, ' ').trim() || 'Transaction';
      const code = currencyCol >= 0 ? (r[currencyCol] ?? '').trim().toUpperCase() : '';
      const currency = isCurrency(code) ? code : (options?.currency ?? null);
      out.push({ id: rowId(date, amount, description, String(out.length)), date, description, amount, currency });
    }
    return out;
  },
};

export const TRANSACTION_SOURCES: readonly TransactionSource[] = [ofxSource, csvSource];

/** Read a statement file with the first source that recognises it. */
export function parseStatement(text: string, filename?: string, options?: { currency?: string }): Transaction[] {
  const source = TRANSACTION_SOURCES.find((s) => s.detect(text, filename));
  if (!source) throw new MoneyError('bad_amount', 'unknown statement format');
  return source.parse(text, options);
}

// ------------------------------------------------------------ Splitwise export

export interface SplitwiseRow {
  date: string;
  description: string;
  category: string;
  currency: string;
  /** The expense cost, minor units. */
  cost: Minor;
  /** Each person's net for this line, minor units, in the order of `people`. Positive: they are owed. */
  nets: Minor[];
  /** Splitwise marks settle-ups with the category "Payment". */
  isPayment: boolean;
}

export interface SplitwiseExport {
  people: string[];
  rows: SplitwiseRow[];
  /** Lines that could not be read (row number and reason), so the app can say so. */
  skipped: { line: number; reason: string }[];
}

/**
 * Splitwise's "Export as spreadsheet": Date, Description, Category, Cost,
 * Currency, then one column per person with their net. The last line is a
 * "Total balance" summary, which is not an expense.
 */
export function parseSplitwiseCsv(text: string): SplitwiseExport {
  const rows = parseCsv(text);
  const header = rows[0]?.map((h) => h.trim()) ?? [];
  const at = (name: string) => header.findIndex((h) => h.toLowerCase() === name);
  const [dateCol, descCol, catCol, costCol, curCol] = [at('date'), at('description'), at('category'), at('cost'), at('currency')];
  if ([dateCol, descCol, costCol, curCol].some((i) => i < 0)) throw new MoneyError('bad_amount', 'not a Splitwise export');
  const firstPerson = Math.max(dateCol, descCol, catCol, costCol, curCol) + 1;
  const people = header.slice(firstPerson);
  if (people.length === 0) throw new MoneyError('bad_amount', 'no people columns');

  const out: SplitwiseRow[] = [];
  const skipped: { line: number; reason: string }[] = [];
  rows.slice(1).forEach((r, index) => {
    const line = index + 2;
    const description = (r[descCol] ?? '').trim();
    if (/^total balance$/i.test(description) || (!r[dateCol]?.trim() && /total/i.test(description))) return;
    const date = parseLooseDate(r[dateCol] ?? '', 'ymd');
    const currency = (r[curCol] ?? '').trim().toUpperCase();
    if (!date) return void skipped.push({ line, reason: 'date' });
    if (!isCurrency(currency)) return void skipped.push({ line, reason: 'currency' });
    try {
      const costText = normalizeAmount(r[costCol] ?? '') ?? '0';
      const cost = Math.abs(parseAmount(costText.replace(/^-/, ''), currency));
      const nets = people.map((_, i) => {
        const value = normalizeAmount(r[firstPerson + i] ?? '') ?? '0';
        return parseAmount(value, currency);
      });
      if (nets.reduce((s, n) => s + n, 0) !== 0) return void skipped.push({ line, reason: 'does not add up' });
      if (nets.every((n) => n === 0)) return void skipped.push({ line, reason: 'no balance' });
      const category = (r[catCol] ?? '').trim();
      out.push({ date, description: description || 'Expense', category, currency, cost, nets, isPayment: /^payment$/i.test(category) });
    } catch {
      skipped.push({ line, reason: 'amount' });
    }
  });
  return { people, rows: out, skipped };
}

/**
 * An expense with the same effect on balances as one Splitwise line: the
 * people owed money paid exactly that, the people who owe money owe exactly
 * that. (Splitwise exports only each person's net, not who paid what.)
 */
export function linesFromNets<K>(keys: readonly K[], nets: readonly Minor[], currency: string): { payers: { user: K; amount: string }[]; shares: { user: K; amount: string }[]; total: string } {
  const payers: { user: K; amount: string }[] = [];
  const shares: { user: K; amount: string }[] = [];
  let total = 0;
  nets.forEach((net, i) => {
    if (net > 0) {
      payers.push({ user: keys[i]!, amount: formatAmount(net, currency) });
      total += net;
    } else if (net < 0) {
      shares.push({ user: keys[i]!, amount: formatAmount(-net, currency) });
    }
  });
  return { payers, shares, total: formatAmount(total, currency) };
}
