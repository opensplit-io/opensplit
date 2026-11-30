import { getTableColumns } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { Db } from './db';

export type Stmt = BatchItem<'sqlite'>;

/** Run statements as one D1 batch (one transaction: all or nothing). */
export async function runBatch(db: Db, statements: Stmt[]): Promise<void> {
  if (statements.length === 0) return;
  await db.batch(statements as [Stmt, ...Stmt[]]);
}

/**
 * Insert many rows. D1 allows at most 100 bound parameters per statement, so
 * rows are split into chunks by the table's column count. `finish` can add an
 * ON CONFLICT clause to each chunk.
 */
export function insertRows<T extends SQLiteTable>(
  db: Db,
  table: T,
  rows: T['$inferInsert'][],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  finish?: (query: any) => Stmt,
): Stmt[] {
  if (rows.length === 0) return [];
  const columns = Object.keys(getTableColumns(table)).length;
  const size = Math.max(1, Math.floor(99 / columns));
  const out: Stmt[] = [];
  for (let i = 0; i < rows.length; i += size) {
    const query = db.insert(table).values(rows.slice(i, i + size) as never);
    out.push(finish ? finish(query) : (query as unknown as Stmt));
  }
  return out;
}

/** True when a (possibly wrapped) D1 error is a UNIQUE constraint failure. */
export function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth++) {
    const message = current instanceof Error ? current.message : String(current);
    if (message.includes('UNIQUE constraint failed')) return true;
    current = current instanceof Error ? (current as { cause?: unknown }).cause : undefined;
  }
  return false;
}

/** Split a list for an IN (...) query, staying under the parameter limit. */
export function chunks<T>(items: readonly T[], size = 90): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
