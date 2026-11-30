import { env } from 'cloudflare:workers';
import { is } from 'drizzle-orm';
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';
import * as schema from '../src/db/schema';

const db = (env as unknown as { DB: D1Database }).DB;

function tables(): SQLiteTable[] {
  return Object.values(schema as Record<string, unknown>).filter((value) => is(value, SQLiteTable)) as SQLiteTable[];
}

describe('schema guard: OpenSplit never stores passwords', () => {
  it('no table in the Drizzle schema has a column whose name contains "password"', () => {
    const offending: string[] = [];
    for (const table of tables()) {
      const config = getTableConfig(table);
      for (const column of config.columns) {
        if (/pass(word|wd)|pwd/i.test(column.name)) offending.push(`${config.name}.${column.name}`);
      }
      if (/pass(word|wd)|pwd/i.test(config.name)) offending.push(config.name);
    }
    expect(offending).toEqual([]);
  });

  it('no table or column in the migrated database contains "password"', async () => {
    const result = await db
      .prepare(
        `SELECT m.name AS table_name, p.name AS column_name
         FROM sqlite_master m JOIN pragma_table_info(m.name) p
         WHERE m.type = 'table'`,
      )
      .all<{ table_name: string; column_name: string }>();
    const offending = result.results
      .filter((row) => /pass(word|wd)|pwd/i.test(row.table_name) || /pass(word|wd)|pwd/i.test(row.column_name))
      .map((row) => `${row.table_name}.${row.column_name}`);
    expect(offending).toEqual([]);
  });
});

describe('migrations', () => {
  it('create every table in the Drizzle schema', async () => {
    const result = await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all<{ name: string }>();
    const inDb = new Set(result.results.map((row) => row.name));
    const missing = tables()
      .map((table) => getTableConfig(table).name)
      .filter((name) => !inDb.has(name));
    expect(missing).toEqual([]);
  });

  it('enforce friendship order (user_a < user_b)', async () => {
    await db.prepare(`INSERT INTO users (id, name, created_at, updated_at) VALUES ('a', 'A', 0, 0), ('b', 'B', 0, 0)`).run();
    await expect(
      db.prepare(`INSERT INTO friendships (user_a, user_b, created_at) VALUES ('b', 'a', 0)`).run(),
    ).rejects.toThrow();
    await db.prepare(`INSERT INTO friendships (user_a, user_b, created_at) VALUES ('a', 'b', 0)`).run();
  });
});
