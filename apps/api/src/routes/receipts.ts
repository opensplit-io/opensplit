import {
  allocate,
  formatAmount,
  guessCategory,
  isMoneyError,
  parseAmount,
  parseDecimal,
  percentOf,
  splitItemized,
  type Extra,
  type ExpenseInput,
  type Item,
} from '@opensplit/core';
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z, ZodError } from 'zod';
import { chargeAccess, recordUsage, resolveAi } from '../ai/access';
import { AiError, toBase64 } from '../ai/provider';
import { assignInWords, scanReceipt, type ScanResult } from '../ai/receipt';
import type { AppEnv } from '../app-env';
import { loadUser } from '../auth/users';
import * as schema from '../db/schema';
import { areFriends, requireGroupMember } from '../lib/access';
import { chunks, insertRows, runBatch, type Stmt } from '../lib/batch';
import type { Db } from '../lib/db';
import { newId } from '../lib/ids';
import { loadUsers, publicUser } from '../lib/people';
import { groupMemberIds, notify } from '../lib/records';
import { currentUserId, requireUser } from '../lib/session';
import { currencySchema, jsonBody } from '../lib/validate';
import { createExpense } from './expenses';

/**
 * Receipt split. A receipt is a draft that turns into an itemized expense:
 * 1. create it (for a group, or for you and some friends),
 * 2. add a photo and let AI read it (Pro / own key), or type the items,
 * 3. everyone claims what they had on their own phone (live), shares items,
 *    or one person paints claims for others; "split the rest evenly" and
 *    "assign in words" (AI) help,
 * 4. save: it becomes a normal itemized expense, with the photo attached.
 * Claiming and typing items are free. Only the two AI calls need Pro.
 */

type Ctx = Context<AppEnv>;
type ReceiptRow = typeof schema.receipts.$inferSelect;
type ItemRow = typeof schema.receiptItems.$inferSelect;
type ClaimRow = typeof schema.receiptClaims.$inferSelect;

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export const receipts = new Hono<AppEnv>();
receipts.use('*', requireUser);

// ------------------------------------------------------------ loading and access

async function loadReceipt(db: Db, id: string, me: string): Promise<ReceiptRow> {
  const row = await db.select().from(schema.receipts).where(eq(schema.receipts.id, id)).get();
  if (!row) throw new HTTPException(404, { message: 'not_found' });
  if (row.groupId) {
    await requireGroupMember(db, row.groupId, me);
  } else if (row.createdBy !== me && !peopleOf(row).includes(me)) {
    throw new HTTPException(404, { message: 'not_found' });
  }
  return row;
}

function peopleOf(row: ReceiptRow): string[] {
  return JSON.parse(row.people) as string[];
}

function extrasOf(row: ReceiptRow): Extra[] {
  return JSON.parse(row.extras) as Extra[];
}

function requireOpen(row: ReceiptRow): void {
  if (row.status === 'saved') throw new HTTPException(409, { message: 'receipt_saved' });
}

async function itemsWithClaims(db: Db, receiptId: string): Promise<{ items: ItemRow[]; claims: Map<string, ClaimRow[]> }> {
  const items = await db.select().from(schema.receiptItems).where(eq(schema.receiptItems.receiptId, receiptId)).orderBy(asc(schema.receiptItems.position)).all();
  const claims = new Map<string, ClaimRow[]>();
  for (const part of chunks(items.map((i) => i.id))) {
    const rows = await db.select().from(schema.receiptClaims).where(inArray(schema.receiptClaims.itemId, part)).orderBy(asc(schema.receiptClaims.createdAt)).all();
    for (const claim of rows) {
      const list = claims.get(claim.itemId) ?? [];
      list.push(claim);
      claims.set(claim.itemId, list);
    }
  }
  return { items, claims };
}

function extraValue(extra: Extra, subtotal: number, currency: string): number {
  const value = extra.amount !== undefined ? parseAmount(extra.amount, currency) : extra.percent !== undefined ? percentOf(subtotal, extra.percent) : 0;
  return extra.kind === 'discount' ? -value : value;
}

/** The receipt as the apps show it, with who owes what so far. */
async function receiptPayload(db: Db, row: ReceiptRow) {
  const currency = row.currency ?? 'USD';
  const { items, claims } = await itemsWithClaims(db, row.id);
  const extras = extrasOf(row);
  const people = peopleOf(row);
  const claimUsers = [...claims.values()].flat().map((c) => c.userId);
  const users = await loadUsers(db, [...people, ...claimUsers, row.createdBy]);

  const subtotal = items.reduce((sum, i) => sum + i.amount, 0);
  let extrasTotal = 0;
  try {
    extrasTotal = extras.reduce((sum, e) => sum + extraValue(e, subtotal, currency), 0);
  } catch {
    extrasTotal = 0;
  }
  const grandTotal = subtotal + extrasTotal;

  // Each person's items, exact; and their total: exact when everything is claimed, an estimate before.
  const itemTotals = new Map<string, number>();
  let unclaimed = 0;
  for (const item of items) {
    const list = claims.get(item.id) ?? [];
    if (list.length === 0) {
      unclaimed += item.amount;
      continue;
    }
    const parts = allocate(
      item.amount,
      list.map((c) => parseDecimal(c.weight)),
    );
    list.forEach((c, i) => itemTotals.set(c.userId, (itemTotals.get(c.userId) ?? 0) + parts[i]!));
  }
  const allClaimed = items.length > 0 && unclaimed === 0;
  let totals = new Map<string, number>();
  let exact = false;
  if (allClaimed) {
    try {
      const result = splitItemized(currency, coreItems(items, claims, currency), extras);
      totals = new Map(result.people.map((p) => [p.user, p.total]));
      exact = true;
    } catch {
      exact = false;
    }
  }
  if (!exact) {
    for (const [user, amount] of itemTotals) totals.set(user, subtotal > 0 ? Math.round((amount * grandTotal) / subtotal) : amount);
  }
  const everyone = [...new Set([...people, ...itemTotals.keys()])];

  return {
    id: row.id,
    groupId: row.groupId,
    expenseId: row.expenseId,
    createdBy: row.createdBy,
    status: row.status,
    hasImage: Boolean(row.imageKey),
    currency,
    merchant: row.merchant,
    receiptDate: row.receiptDate,
    printedTotal: row.total,
    reconciled: row.reconciled,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    people: everyone.filter((id) => users.has(id)).map((id) => publicUser(users.get(id)!)),
    items: items.map((item) => ({
      id: item.id,
      name: item.name,
      amount: item.amount,
      quantity: item.quantity,
      claims: (claims.get(item.id) ?? []).map((c) => ({ userId: c.userId, weight: c.weight })),
    })),
    extras,
    subtotal,
    extrasTotal,
    grandTotal,
    unclaimed,
    exact,
    shares: everyone.map((user) => ({ userId: user, items: itemTotals.get(user) ?? 0, total: totals.get(user) ?? 0 })),
  };
}

function coreItems(items: ItemRow[], claims: Map<string, ClaimRow[]>, currency: string): Item[] {
  return items.map((item) => ({
    name: item.name,
    amount: formatAmount(item.amount, currency),
    claims: (claims.get(item.id) ?? []).map((c) => ({ user: c.userId, weight: c.weight })),
  }));
}

/** Everyone who should see a change at once: the people in the receipt and, for a group, the members. */
async function audience(db: Db, row: ReceiptRow): Promise<string[]> {
  const people = peopleOf(row);
  if (!row.groupId) return [...new Set([...people, row.createdBy])];
  return [...new Set([...people, ...(await groupMemberIds(db, row.groupId)), row.createdBy])];
}

async function touch(c: Ctx, row: ReceiptRow, extra: Stmt[] = [], set: Partial<ReceiptRow> = {}): Promise<ReceiptRow> {
  const db = c.var.db;
  const now = Date.now();
  await runBatch(db, [...extra, db.update(schema.receipts).set({ ...set, version: row.version + 1, updatedAt: now }).where(eq(schema.receipts.id, row.id))]);
  const next = (await db.select().from(schema.receipts).where(eq(schema.receipts.id, row.id)).get())!;
  notify(c, await audience(db, next));
  return next;
}

async function respond(c: Ctx, row: ReceiptRow, status: 200 | 201 = 200) {
  return c.json(await receiptPayload(c.var.db, row), status);
}

/** Who may be in a receipt: group members, or the creator and their friends. */
async function checkPeople(db: Db, me: string, groupId: string | null, people: string[]): Promise<void> {
  if (groupId) {
    const members = new Set(await groupMemberIds(db, groupId));
    for (const id of people) if (!members.has(id)) throw new HTTPException(400, { message: 'not_a_member' });
    return;
  }
  for (const id of people) {
    if (id !== me && !(await areFriends(db, me, id))) throw new HTTPException(400, { message: 'not_a_friend' });
  }
}

// ------------------------------------------------------------ create, list, read, delete

const idSchema = z.string().min(8).max(64);

receipts.post('/', async (c) => {
  const body = await jsonBody(
    c,
    z.object({ groupId: idSchema.nullable().optional(), people: z.array(idSchema).max(100).optional(), currency: currencySchema.optional() }),
  );
  const me = currentUserId(c);
  const db = c.var.db;
  const groupId = body.groupId ?? null;
  let people: string[];
  let currency = body.currency;
  if (groupId) {
    await requireGroupMember(db, groupId, me);
    people = body.people ?? (await groupMemberIds(db, groupId));
    const group = await db.select({ defaultCurrency: schema.groups.defaultCurrency }).from(schema.groups).where(eq(schema.groups.id, groupId)).get();
    currency ??= group?.defaultCurrency ?? undefined;
  } else {
    people = body.people ?? [me];
  }
  people = [...new Set([me, ...people])];
  await checkPeople(db, me, groupId, people);
  currency ??= (await loadUser(db, me)).defaultCurrency;

  const now = Date.now();
  const id = newId();
  await db
    .insert(schema.receipts)
    .values({ id, groupId, createdBy: me, status: 'draft', currency, people: JSON.stringify(people), extras: '[]', createdAt: now, updatedAt: now })
    .run();
  const row = (await db.select().from(schema.receipts).where(eq(schema.receipts.id, id)).get())!;
  return respond(c, row, 201);
});

/** Open receipts (not saved yet) the user can see: for one group, or all of theirs. */
receipts.get('/', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const groupId = c.req.query('groupId') || null;
  if (groupId) await requireGroupMember(db, groupId, me);
  const rows = await db
    .select()
    .from(schema.receipts)
    .where(and(ne(schema.receipts.status, 'saved'), groupId ? eq(schema.receipts.groupId, groupId) : isNull(schema.receipts.expenseId)))
    .orderBy(asc(schema.receipts.createdAt))
    .limit(200)
    .all();
  const visible: ReceiptRow[] = [];
  const myGroups = new Set(
    (
      await db
        .select({ id: schema.groupMembers.groupId })
        .from(schema.groupMembers)
        .where(and(eq(schema.groupMembers.userId, me), isNull(schema.groupMembers.leftAt)))
        .all()
    ).map((g) => g.id),
  );
  for (const row of rows) {
    if (row.groupId ? myGroups.has(row.groupId) : row.createdBy === me || peopleOf(row).includes(me)) visible.push(row);
  }
  const out = [];
  for (const row of visible.slice(-50).reverse()) out.push(await receiptPayload(db, row));
  return c.json({ receipts: out });
});

receipts.get('/:id', async (c) => respond(c, await loadReceipt(c.var.db, c.req.param('id'), currentUserId(c))));

receipts.delete('/:id', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const row = await loadReceipt(db, c.req.param('id'), me);
  requireOpen(row);
  const { items } = await itemsWithClaims(db, row.id);
  await runBatch(db, [
    ...chunks(items.map((i) => i.id)).map((part) => db.delete(schema.receiptClaims).where(inArray(schema.receiptClaims.itemId, part))),
    db.delete(schema.receiptItems).where(eq(schema.receiptItems.receiptId, row.id)),
    // Usage records and scan charges stay (they are the bill), without the link.
    db.update(schema.aiUsage).set({ receiptId: null }).where(eq(schema.aiUsage.receiptId, row.id)),
    db.update(schema.creditLedger).set({ receiptId: null }).where(eq(schema.creditLedger.receiptId, row.id)),
    db.delete(schema.receipts).where(eq(schema.receipts.id, row.id)),
  ]);
  if (row.imageKey) c.executionCtx.waitUntil(c.env.RECEIPTS.delete(row.imageKey).catch(() => undefined));
  notify(c, await audience(db, row));
  return c.json({ ok: true });
});

// ------------------------------------------------------------ the photo

receipts.put('/:id/image', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const row = await loadReceipt(db, c.req.param('id'), me);
  requireOpen(row);
  const type = (c.req.header('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (!IMAGE_TYPES.has(type)) throw new HTTPException(415, { message: 'bad_image_type' });
  const declared = Number(c.req.header('content-length') ?? '0');
  if (declared > MAX_IMAGE_BYTES) throw new HTTPException(413, { message: 'image_too_large' });
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.length === 0) throw new HTTPException(400, { message: 'empty_image' });
  if (bytes.length > MAX_IMAGE_BYTES) throw new HTTPException(413, { message: 'image_too_large' });

  const key = `receipts/${row.id}/${newId()}`;
  await c.env.RECEIPTS.put(key, bytes, { httpMetadata: { contentType: type } });
  if (row.imageKey) c.executionCtx.waitUntil(c.env.RECEIPTS.delete(row.imageKey).catch(() => undefined));
  return respond(c, await touch(c, row, [], { imageKey: key }));
});

receipts.get('/:id/image', async (c) => {
  const row = await loadReceipt(c.var.db, c.req.param('id'), currentUserId(c));
  if (!row.imageKey) throw new HTTPException(404, { message: 'not_found' });
  const object = await c.env.RECEIPTS.get(row.imageKey);
  if (!object) throw new HTTPException(404, { message: 'not_found' });
  return new Response(object.body, {
    headers: {
      'content-type': object.httpMetadata?.contentType ?? 'image/jpeg',
      'cache-control': 'private, max-age=3600',
      'x-content-type-options': 'nosniff',
    },
  });
});

// ------------------------------------------------------------ AI: read the photo

function aiFailure(error: unknown): never {
  if (error instanceof HTTPException) throw error;
  if (error instanceof AiError) throw new HTTPException(error.code === 'ai_bad_key' ? 400 : error.code === 'ai_rate_limited' ? 429 : 502, { message: error.code });
  if (error instanceof ZodError || isMoneyError(error)) throw new HTTPException(502, { message: 'ai_failed' });
  throw error;
}

function itemRowsFrom(scan: ScanResult, receiptId: string): (typeof schema.receiptItems.$inferInsert)[] {
  return scan.items.map((item, position) => ({ id: newId(), receiptId, position, name: item.name.slice(0, 200), amount: item.amount, quantity: item.quantity }));
}

receipts.post('/:id/scan', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const row = await loadReceipt(db, c.req.param('id'), me);
  requireOpen(row);
  if (!row.imageKey) throw new HTTPException(400, { message: 'no_image' });
  const access = await resolveAi(db, c.env, me, row.groupId, row.id);
  const object = await c.env.RECEIPTS.get(row.imageKey);
  if (!object) throw new HTTPException(400, { message: 'no_image' });
  const bytes = new Uint8Array(await object.arrayBuffer());
  const image = { mediaType: object.httpMetadata?.contentType ?? 'image/jpeg', base64: toBase64(bytes) };

  let scan: ScanResult;
  try {
    scan = await scanReceipt(access.config, access.retryModel, image, row.currency ?? 'USD', (attempt) =>
      recordUsage(db, access, { scannerUserId: me, groupId: row.groupId, receiptId: row.id, kind: 'scan', isRetry: attempt.isRetry, response: attempt.response }),
    );
  } catch (error) {
    aiFailure(error);
  }
  if (!scan.isReceipt || scan.items.length === 0) throw new HTTPException(422, { message: 'not_a_receipt' });
  // One credit per receipt, spent only when the reading worked. Reading it
  // again and "assign in words" on this receipt are then free.
  await chargeAccess(db, access, { receiptId: row.id, scannerUserId: me, groupId: row.groupId });

  const { items } = await itemsWithClaims(db, row.id);
  const next = await touch(
    c,
    row,
    [
      ...chunks(items.map((i) => i.id)).map((part) => db.delete(schema.receiptClaims).where(inArray(schema.receiptClaims.itemId, part))),
      db.delete(schema.receiptItems).where(eq(schema.receiptItems.receiptId, row.id)),
      ...insertRows(db, schema.receiptItems, itemRowsFrom(scan, row.id)),
    ],
    {
      status: 'claiming',
      currency: scan.currency,
      total: scan.total,
      merchant: scan.merchant,
      receiptDate: scan.date,
      extras: JSON.stringify(scan.extras),
      parsed: JSON.stringify(scan),
      reconciled: scan.difference === null ? null : scan.difference === 0,
    },
  );
  return respond(c, next);
});

// ------------------------------------------------------------ typing and fixing items (free)

const extraSchema = z
  .object({
    kind: z.enum(['tax', 'tip', 'service', 'discount', 'other']),
    amount: z.string().max(20).optional(),
    percent: z.string().max(12).optional(),
  })
  .refine((e) => (e.amount === undefined) !== (e.percent === undefined), { message: 'amount_or_percent' });

receipts.patch('/:id', async (c) => {
  const body = await jsonBody(
    c,
    z.object({
      version: z.number().int(),
      currency: currencySchema.optional(),
      merchant: z.string().trim().max(200).nullable().optional(),
      receiptDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .nullable()
        .optional(),
      printedTotal: z.string().max(20).nullable().optional(),
      people: z.array(idSchema).min(1).max(100).optional(),
      items: z
        .array(
          z.object({
            id: idSchema.optional(),
            name: z.string().trim().max(200),
            amount: z.string().trim().min(1).max(20),
            quantity: z.number().int().min(1).max(999).optional(),
          }),
        )
        .max(300)
        .optional(),
      extras: z.array(extraSchema).max(20).optional(),
    }),
  );
  const me = currentUserId(c);
  const db = c.var.db;
  const row = await loadReceipt(db, c.req.param('id'), me);
  requireOpen(row);
  if (row.version !== body.version) throw new HTTPException(409, { message: 'version_conflict' });
  const currency = body.currency ?? row.currency ?? 'USD';
  const set: Partial<ReceiptRow> = {};
  const stmts: Stmt[] = [];

  if (body.currency) set.currency = body.currency;
  if (body.merchant !== undefined) set.merchant = body.merchant || null;
  if (body.receiptDate !== undefined) set.receiptDate = body.receiptDate;
  if (body.printedTotal !== undefined) set.total = body.printedTotal === null ? null : Math.abs(parseAmount(body.printedTotal, currency));
  if (body.extras) {
    // Check every value now, so a bad tip cannot break the preview later.
    for (const e of body.extras) extraValue(e, 0, currency);
    set.extras = JSON.stringify(body.extras);
  }
  if (body.people) {
    const people = [...new Set(body.people)];
    await checkPeople(db, me, row.groupId, people);
    set.people = JSON.stringify(people);
  }
  if (body.items) {
    const existing = await itemsWithClaims(db, row.id);
    const known = new Set(existing.items.map((i) => i.id));
    const keep = new Set(body.items.map((i) => i.id).filter((id): id is string => Boolean(id && known.has(id))));
    const removed = existing.items.filter((i) => !keep.has(i.id)).map((i) => i.id);
    for (const part of chunks(removed)) {
      stmts.push(db.delete(schema.receiptClaims).where(inArray(schema.receiptClaims.itemId, part)));
      stmts.push(db.delete(schema.receiptItems).where(inArray(schema.receiptItems.id, part)));
    }
    const fresh: (typeof schema.receiptItems.$inferInsert)[] = [];
    body.items.forEach((item, position) => {
      const amount = Math.abs(parseAmount(item.amount, currency));
      const name = item.name || `Item ${position + 1}`;
      if (item.id && keep.has(item.id)) {
        stmts.push(db.update(schema.receiptItems).set({ name, amount, position, quantity: item.quantity ?? 1 }).where(eq(schema.receiptItems.id, item.id)));
      } else {
        fresh.push({ id: newId(), receiptId: row.id, position, name, amount, quantity: item.quantity ?? 1 });
      }
    });
    stmts.push(...insertRows(db, schema.receiptItems, fresh));
    if (row.status === 'draft' && body.items.length > 0) set.status = 'claiming';
  }
  return respond(c, await touch(c, row, stmts, set));
});

// ------------------------------------------------------------ claiming (free, live)

receipts.put('/:id/claims', async (c) => {
  const body = await jsonBody(
    c,
    z.object({
      itemId: idSchema,
      userId: idSchema.optional(),
      /** Units of the item ("2" of 3 beers); null removes the claim. */
      weight: z
        .string()
        .regex(/^\d{1,4}(\.\d{1,4})?$/)
        .nullable(),
    }),
  );
  const me = currentUserId(c);
  const db = c.var.db;
  const row = await loadReceipt(db, c.req.param('id'), me);
  requireOpen(row);
  const userId = body.userId ?? me;
  if (!peopleOf(row).includes(userId)) throw new HTTPException(400, { message: 'not_in_receipt' });
  const item = await db
    .select({ id: schema.receiptItems.id })
    .from(schema.receiptItems)
    .where(and(eq(schema.receiptItems.id, body.itemId), eq(schema.receiptItems.receiptId, row.id)))
    .get();
  if (!item) throw new HTTPException(404, { message: 'not_found' });
  const where = and(eq(schema.receiptClaims.itemId, item.id), eq(schema.receiptClaims.userId, userId));
  const stmts: Stmt[] = [];
  if (body.weight === null || parseDecimal(body.weight) === 0n) {
    stmts.push(db.delete(schema.receiptClaims).where(where));
  } else {
    stmts.push(
      db
        .insert(schema.receiptClaims)
        .values({ itemId: item.id, userId, weight: body.weight, createdAt: Date.now() })
        .onConflictDoUpdate({ target: [schema.receiptClaims.itemId, schema.receiptClaims.userId], set: { weight: body.weight } }),
    );
  }
  return respond(c, await touch(c, row, stmts));
});

/** Give every unclaimed item to these people (default: everyone in the receipt), shared equally. */
receipts.post('/:id/split-rest', async (c) => {
  const body = await jsonBody(c, z.object({ userIds: z.array(idSchema).min(1).max(100).optional() }));
  const me = currentUserId(c);
  const db = c.var.db;
  const row = await loadReceipt(db, c.req.param('id'), me);
  requireOpen(row);
  const people = peopleOf(row);
  const users = body.userIds ?? people;
  for (const id of users) if (!people.includes(id)) throw new HTTPException(400, { message: 'not_in_receipt' });
  const { items, claims } = await itemsWithClaims(db, row.id);
  const now = Date.now();
  const rows = items
    .filter((i) => (claims.get(i.id) ?? []).length === 0)
    .flatMap((i) => users.map((userId) => ({ itemId: i.id, userId, weight: '1', createdAt: now })));
  return respond(c, await touch(c, row, insertRows(db, schema.receiptClaims, rows)));
});

/** AI: "Sam and I shared the nachos, Kim had the burger" -> claims. Replaces claims on the lines it mentions. */
receipts.post('/:id/assign', async (c) => {
  const body = await jsonBody(c, z.object({ text: z.string().trim().min(3).max(2000) }));
  const me = currentUserId(c);
  const db = c.var.db;
  const row = await loadReceipt(db, c.req.param('id'), me);
  requireOpen(row);
  const { items } = await itemsWithClaims(db, row.id);
  if (items.length === 0) throw new HTTPException(400, { message: 'no_items' });
  const access = await resolveAi(db, c.env, me, row.groupId, row.id);
  const people = peopleOf(row);
  const users = await loadUsers(db, people);
  const currency = row.currency ?? 'USD';

  let claims: Map<string, string[]>;
  try {
    const answer = await assignInWords(access.config, {
      items: items.map((i) => ({ id: i.id, name: i.name, amount: formatAmount(i.amount, currency) })),
      people: people.filter((id) => users.has(id)).map((id) => ({ id, name: users.get(id)!.name })),
      speakerId: me,
      text: body.text,
    });
    claims = answer.claims;
    await recordUsage(db, access, { scannerUserId: me, groupId: row.groupId, receiptId: row.id, kind: 'assign', isRetry: false, response: answer.response });
    await chargeAccess(db, access, { receiptId: row.id, scannerUserId: me, groupId: row.groupId });
  } catch (error) {
    aiFailure(error);
  }
  const now = Date.now();
  const stmts: Stmt[] = [];
  for (const [itemId, userIds] of claims) {
    stmts.push(db.delete(schema.receiptClaims).where(eq(schema.receiptClaims.itemId, itemId)));
    stmts.push(...insertRows(db, schema.receiptClaims, userIds.map((userId) => ({ itemId, userId, weight: '1', createdAt: now }))));
  }
  const next = await touch(c, row, stmts);
  return c.json({ ...(await receiptPayload(db, next)), assigned: claims.size });
});

// ------------------------------------------------------------ save as an expense

receipts.post('/:id/save', async (c) => {
  const body = await jsonBody(
    c,
    z.object({
      version: z.number().int(),
      description: z.string().trim().min(1).max(200).optional(),
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
      category: z.string().max(40).optional(),
      notes: z.string().max(5000).nullable().optional(),
      payerId: idSchema.optional(),
    }),
  );
  const me = currentUserId(c);
  const db = c.var.db;
  const row = await loadReceipt(db, c.req.param('id'), me);
  requireOpen(row);
  if (row.version !== body.version) throw new HTTPException(409, { message: 'version_conflict' });
  const currency = row.currency ?? 'USD';
  const { items, claims } = await itemsWithClaims(db, row.id);
  if (items.length === 0) throw new HTTPException(400, { message: 'no_items' });
  if (items.some((i) => (claims.get(i.id) ?? []).length === 0)) throw new HTTPException(400, { message: 'unassigned_items' });

  const split = { kind: 'itemized' as const, items: coreItems(items, claims, currency), extras: extrasOf(row) };
  const total = splitItemized(currency, split.items, split.extras).total;
  const payer = body.payerId ?? me;
  const input: ExpenseInput = { currency, payers: [{ user: payer, amount: formatAmount(total, currency) }], split };
  const description = body.description ?? row.merchant ?? 'Receipt';
  const { id: expenseId } = await createExpense(
    c,
    {
      groupId: row.groupId,
      description,
      date: body.date ?? row.receiptDate ?? new Date().toISOString().slice(0, 10),
      category: body.category ?? (guessCategory(description) === 'general' ? 'dining' : guessCategory(description)),
      notes: body.notes ?? null,
      input,
    },
    { receiptKey: row.imageKey },
  );
  const next = await touch(c, row, [], { status: 'saved', expenseId });
  return c.json({ receipt: await receiptPayload(db, next), expenseId }, 201);
});
