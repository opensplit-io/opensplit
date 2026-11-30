import { guessCategory, linesFromNets, parseSplitwiseCsv, parseStatement, type ExpenseInput } from '@opensplit/core';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { AppEnv } from '../app-env';
import { loadUser, publicMe } from '../auth/users';
import * as schema from '../db/schema';
import { listExpenses } from '../lib/expenses';
import { groupPayload, loadGroup } from '../lib/groups';
import { importLedger, MAX_IMPORT_ENTRIES, type ImportEntry, type ImportPerson } from '../lib/ledger-import';
import { myGroupIds } from '../lib/people';
import { notify } from '../lib/records';
import { currentUserId, requireUser } from '../lib/session';
import { newId } from '../lib/ids';
import { currencySchema, jsonBody } from '../lib/validate';
import { createExpense } from './expenses';

/**
 * Your data, in and out:
 * - GET  /api/data/backup            everything you can see, as one JSON file
 * - POST /api/data/restore           a backup group back in, as a new group
 * - POST /api/data/splitwise/preview a Splitwise CSV export, read but not saved
 * - POST /api/data/splitwise         the same, saved as a new group
 * - POST /api/data/statement/preview a bank or card statement (CSV, OFX, QFX), read
 * - POST /api/data/statement         chosen transactions saved as expenses
 * Imports always make a new group, so nothing you already have changes.
 */
export const data = new Hono<AppEnv>();
data.use('*', requireUser);

const BACKUP_FORMAT = 'opensplit-backup';
const BACKUP_VERSION = 1;
const MAX_UPLOAD = 5 * 1024 * 1024;

async function readText(c: Parameters<typeof jsonBody>[0]): Promise<{ text: string; filename: string | undefined }> {
  const length = Number(c.req.header('content-length') ?? '0');
  if (length > MAX_UPLOAD) throw new HTTPException(413, { message: 'file_too_large' });
  const text = await c.req.text();
  if (text.length > MAX_UPLOAD) throw new HTTPException(413, { message: 'file_too_large' });
  if (!text.trim()) throw new HTTPException(400, { message: 'empty_file' });
  return { text, filename: c.req.query('filename') ?? undefined };
}

// ------------------------------------------------------------ backup

data.get('/backup', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const user = await loadUser(db, me);
  const groups = [];
  for (const id of await myGroupIds(db, me)) {
    const group = (await loadGroup(db, id))!;
    const payload = await groupPayload(db, group);
    const expenses = await listExpenses(db, me, { groupId: id, friendId: null, deleted: false, limit: 100_000, offset: 0 });
    groups.push({
      name: group.name,
      type: group.type,
      simplifyDebts: group.simplifyDebts,
      defaultCurrency: group.defaultCurrency,
      whiteboard: group.whiteboard,
      people: [...payload.members, ...payload.formerMembers].map((p) => ({ key: p.id, name: p.name, email: p.email })),
      expenses: expenses.map((e) => ({
        date: e.date,
        description: e.description,
        category: e.category,
        notes: e.notes,
        input: e.input,
      })),
    });
  }
  // Expenses outside any group.
  const loose = await listExpenses(db, me, { groupId: null, friendId: null, deleted: false, limit: 100_000, offset: 0 });
  const outside = loose.filter((e) => e.groupId === null);
  const body = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    me: { ...publicMe(user), key: me },
    groups,
    nonGroup: outside.map((e) => ({ date: e.date, description: e.description, category: e.category, notes: e.notes, input: e.input, people: e.shares.map((s) => s.userId) })),
  };
  return new Response(JSON.stringify(body, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="opensplit-backup-${new Date().toISOString().slice(0, 10)}.json"`,
      'Cache-Control': 'no-store',
    },
  });
});

const backupGroupSchema = z.object({
  name: z.string().min(1).max(100),
  type: z.enum(['home', 'trip', 'couple', 'other']).default('other'),
  simplifyDebts: z.boolean().default(true),
  defaultCurrency: z.string().nullable().optional(),
  whiteboard: z.string().max(10_000).nullable().optional(),
  people: z.array(z.object({ key: z.string().min(1).max(64), name: z.string().min(1).max(200), email: z.string().max(320).nullable().optional() })).max(200),
  expenses: z
    .array(z.object({ date: z.string(), description: z.string().max(200), category: z.string().max(40).optional(), notes: z.string().max(5000).nullable().optional(), input: z.unknown() }))
    .max(MAX_IMPORT_ENTRIES),
});

/** Restore one group from a backup file, as a new group. You are matched by the backup's "me" key. */
data.post('/restore', async (c) => {
  const body = await jsonBody(
    c,
    z.object({
      format: z.literal(BACKUP_FORMAT),
      version: z.number().int().max(BACKUP_VERSION),
      me: z.object({ key: z.string() }),
      group: backupGroupSchema,
    }),
  );
  const me = currentUserId(c);
  const user = await loadUser(c.var.db, me);
  const people: ImportPerson[] = body.group.people.map((p) => (p.key === body.me.key ? { key: p.key, me: true as const } : { key: p.key, name: p.name, email: p.email ?? null }));
  if (!people.some((p) => 'me' in p)) people.push({ key: body.me.key, me: true });
  const entries: ImportEntry[] = body.group.expenses.map((e) => ({
    date: e.date,
    description: e.description,
    category: e.category,
    notes: e.notes ?? null,
    input: e.input as ImportEntry['input'],
  }));
  const result = await importLedger(c.var.db, { id: me, email: user.email }, { ...body.group, name: `${body.group.name} (restored)` }, people, entries);
  notify(c, [me]);
  return c.json(result, 201);
});

// ------------------------------------------------------------ Splitwise

function splitwiseEntries(text: string) {
  let parsed;
  try {
    parsed = parseSplitwiseCsv(text);
  } catch {
    throw new HTTPException(400, { message: 'not_splitwise_csv' });
  }
  const entries: ImportEntry[] = parsed.rows.map((row) => {
    const keys = parsed.people.map((_, i) => `p${i}`);
    if (row.isPayment) {
      // A settle-up: the person whose net went up paid the one whose net went down.
      const from = row.nets.findIndex((n) => n > 0);
      const to = row.nets.findIndex((n) => n < 0);
      if (from >= 0 && to >= 0 && row.nets.filter((n) => n !== 0).length === 2) {
        return { date: row.date, description: row.description, input: { kind: 'payment' as const, from: keys[from]!, to: keys[to]!, amount: linesFromNets(keys, row.nets, row.currency).total, currency: row.currency } };
      }
    }
    const lines = linesFromNets(keys, row.nets, row.currency);
    const input: ExpenseInput = { currency: row.currency, total: lines.total, payers: lines.payers, split: { kind: 'exact', shares: lines.shares } };
    return { date: row.date, description: row.description, category: guessCategory(`${row.category} ${row.description}`), input };
  });
  return { parsed, entries };
}

data.post('/splitwise/preview', async (c) => {
  const { text } = await readText(c);
  const { parsed } = splitwiseEntries(text);
  const currencies = [...new Set(parsed.rows.map((r) => r.currency))];
  const totals = parsed.people.map((name, i) => ({
    name,
    balance: currencies.map((currency) => ({ currency, amount: parsed.rows.filter((r) => r.currency === currency).reduce((s, r) => s + r.nets[i]!, 0) })).filter((b) => b.amount !== 0),
  }));
  return c.json({ people: parsed.people, expenses: parsed.rows.length, payments: parsed.rows.filter((r) => r.isPayment).length, skipped: parsed.skipped, totals, first: parsed.rows[0]?.date ?? null, last: parsed.rows.at(-1)?.date ?? null });
});

data.post('/splitwise', async (c) => {
  const me = currentUserId(c);
  const name = (c.req.query('name') ?? 'Imported from Splitwise').slice(0, 100);
  const meIndex = Number(c.req.query('me') ?? '-1');
  const emails = (c.req.query('emails') ?? '').split(',');
  const { text } = await readText(c);
  const { parsed, entries } = splitwiseEntries(text);
  if (!Number.isInteger(meIndex) || meIndex < 0 || meIndex >= parsed.people.length) throw new HTTPException(400, { message: 'choose_yourself' });
  const user = await loadUser(c.var.db, me);
  const people: ImportPerson[] = parsed.people.map((personName, i) =>
    i === meIndex ? { key: `p${i}`, me: true as const } : { key: `p${i}`, name: personName, email: z.string().email().safeParse(emails[i]?.trim()).success ? emails[i]!.trim() : null },
  );
  const result = await importLedger(c.var.db, { id: me, email: user.email }, { name }, people, entries);
  notify(c, [me]);
  return c.json({ ...result, skipped: [...parsed.skipped.map((s) => ({ index: s.line, reason: s.reason })), ...result.skipped] }, 201);
});

// ------------------------------------------------------------ bank and card statements

data.post('/statement/preview', async (c) => {
  const { text, filename } = await readText(c);
  const currency = c.req.query('currency');
  let transactions;
  try {
    transactions = parseStatement(text, filename, currency ? { currency } : undefined);
  } catch {
    throw new HTTPException(400, { message: 'unknown_statement' });
  }
  return c.json({
    transactions: transactions.slice(0, 2000).map((t) => ({ ...t, category: guessCategory(t.description) })),
    total: transactions.length,
  });
});

/**
 * Save chosen statement lines as expenses in one of your groups. Each line is
 * paid by you and split equally between the chosen people.
 */
data.post('/statement', async (c) => {
  const body = await jsonBody(
    c,
    z.object({
      groupId: z.string().min(8).max(64),
      participants: z.array(z.string().min(8).max(64)).min(1).max(100),
      transactions: z
        .array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), description: z.string().min(1).max(200), amount: z.string().regex(/^-?\d+(\.\d+)?$/), currency: currencySchema, category: z.string().max(40).optional() }))
        .min(1)
        .max(500),
    }),
  );
  const me = currentUserId(c);
  const db = c.var.db;
  let created = 0;
  const failed: { index: number; reason: string }[] = [];
  for (const [index, t] of body.transactions.entries()) {
    const amount = t.amount.replace(/^-/, '');
    if (Number(amount) === 0) continue;
    try {
      await createExpense(c, {
        groupId: body.groupId,
        description: t.description,
        date: t.date,
        category: t.category ?? guessCategory(t.description),
        input: { currency: t.currency, total: amount, payers: [{ user: me, amount }], split: { kind: 'equal', participants: body.participants } },
      });
      created += 1;
    } catch (error) {
      if (error instanceof HTTPException && error.status === 404) throw error;
      failed.push({ index, reason: error instanceof HTTPException ? error.message : 'failed' });
    }
  }
  // One import record, for the "imported" list and support.
  await db.insert(schema.importBatches).values({ id: newId(), userId: me, groupId: body.groupId, source: 'csv', status: 'imported', rowCount: created, createdAt: Date.now() }).run();
  return c.json({ created, failed }, 201);
});
