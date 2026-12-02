import type { AdminCustomer } from './types';

export type SortKey = 'name' | 'createdAt' | 'topUps' | 'paidCents' | 'freePacks' | 'creditsUsed' | 'aiCostMicros' | 'balance' | 'lastTopUpAt';
export type SortDir = 'asc' | 'desc';

/** Text columns start A to Z; number and date columns start biggest or newest first. */
export function defaultDir(key: SortKey): SortDir {
  return key === 'name' ? 'asc' : 'desc';
}

function value(row: AdminCustomer, key: SortKey): string | number | null {
  if (key === 'name') return (row.name || row.email || '').toLocaleLowerCase();
  return row[key];
}

/**
 * Sort the admin table. Stable (ties keep the server's order, newest account
 * first), and empty values (no top-up yet) always go last, either way.
 */
export function sortCustomers(rows: readonly AdminCustomer[], key: SortKey, dir: SortDir): AdminCustomer[] {
  const sign = dir === 'asc' ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index, v: value(row, key) }))
    .sort((a, b) => {
      if (a.v === null && b.v === null) return a.index - b.index;
      if (a.v === null) return 1;
      if (b.v === null) return -1;
      const cmp = typeof a.v === 'string' && typeof b.v === 'string' ? a.v.localeCompare(b.v) : Number(a.v) - Number(b.v);
      return cmp === 0 ? a.index - b.index : cmp * sign;
    })
    .map((item) => item.row);
}

/** Search by name or email, ignoring case. */
export function filterCustomers(rows: readonly AdminCustomer[], query: string): AdminCustomer[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [...rows];
  return rows.filter((row) => row.name.toLocaleLowerCase().includes(q) || (row.email ?? '').toLocaleLowerCase().includes(q));
}
