import { formatAmount, type Minor } from './money';

/**
 * Quote one CSV field (RFC 4180): wrap in double quotes when the value holds a
 * comma, a quote, a line break, or leading/trailing spaces; double any quotes.
 *
 * A field that starts with =, +, -, @, tab or carriage return is prefixed with
 * a single quote, so a spreadsheet does not run it as a formula (CSV injection).
 * Numbers produced by `formatAmount` are passed as `raw` and never prefixed.
 */
export function csvField(value: string, raw = false): string {
  let text = value;
  if (!raw && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text) || text !== text.trim()) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function csvRow(fields: readonly (string | { raw: string })[]): string {
  return fields.map((f) => (typeof f === 'string' ? csvField(f) : csvField(f.raw, true))).join(',');
}

export interface ExportRow {
  date: string;
  description: string;
  category: string;
  currency: string;
  /** Expense total, minor units. */
  cost: Minor;
  /** Net for each person, in the same order as `people`, minor units. */
  nets: Minor[];
}

/**
 * Export a group or friend ledger as CSV, in the Splitwise column layout:
 * Date, Description, Category, Cost, Currency, then one column per person
 * with that person's net for the expense. Lines end with CRLF.
 */
export function exportCsv(people: readonly string[], rows: readonly ExportRow[]): string {
  const header = csvRow(['Date', 'Description', 'Category', 'Cost', 'Currency', ...people]);
  const body = rows.map((row) =>
    csvRow([
      row.date,
      row.description,
      row.category,
      { raw: formatAmount(row.cost, row.currency) },
      row.currency,
      ...row.nets.map((net) => ({ raw: formatAmount(net, row.currency) })),
    ]),
  );
  return [header, ...body].join('\r\n') + '\r\n';
}
