import { exportCsv, getCategory, type ExportRow } from '@opensplit/core';
import type { ExpensePayload } from './expenses';
import type { PublicUser } from './people';

/**
 * A ledger as CSV in the Splitwise column layout: Date, Description, Category,
 * Cost, Currency, then one column per person with that person's net.
 * Payments are included (they are part of the balance); deleted expenses are not.
 */
export function ledgerCsv(people: PublicUser[], expenses: ExpensePayload[]): string {
  const seen = new Map<string, number>();
  const headers = people.map((p) => {
    const count = (seen.get(p.name) ?? 0) + 1;
    seen.set(p.name, count);
    return count === 1 ? p.name : `${p.name} (${count})`;
  });
  const rows: ExportRow[] = [...expenses]
    .sort((a, b) => (a.date === b.date ? a.createdAt - b.createdAt : a.date < b.date ? -1 : 1))
    .map((e) => {
      const nets = new Map(e.shares.map((s) => [s.userId, s.net]));
      return {
        date: e.date,
        description: e.description,
        category: getCategory(e.category).label,
        currency: e.currency,
        cost: e.total,
        nets: people.map((p) => nets.get(p.id) ?? 0),
      };
    });
  return exportCsv(headers, rows);
}

export function csvResponse(body: string, filename: string): Response {
  const safe = filename.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 80) || 'export';
  return new Response(body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${safe}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
