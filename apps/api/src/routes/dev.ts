import { computeExpense, type ExpenseInput } from '@opensplit/core';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { AppEnv } from '../app-env';
import { cleanName, loadUser, publicMe } from '../auth/users';
import * as schema from '../db/schema';
import { runBatch, type Stmt } from '../lib/batch';
import { consoleOutbox } from '../lib/email';
import { ledgerStmts } from '../lib/expenses';
import { newId } from '../lib/ids';
import { devToolsEnabled } from '../lib/origin';
import { addMemberStmts } from '../lib/people';
import { activityStmts, changeStmts } from '../lib/records';
import { createSession, currentUserId, requireUser } from '../lib/session';
import { jsonBody } from '../lib/validate';

/**
 * Local development helpers. They exist so the app can be tried through a
 * shared dev URL, where passkeys cannot work (WebAuthn needs localhost or
 * HTTPS). They are on only when DEV_TOOLS=true AND email goes to the console,
 * so a deployed Worker (which sends real email) never has them.
 *
 * This is not a password sign-in: there is no secret at all, and the routes do
 * not exist outside local dev.
 */
export const dev = new Hono<AppEnv>();

dev.use('*', async (c, next) => {
  if (!devToolsEnabled(c.env)) throw new HTTPException(404, { message: 'not_found' });
  await next();
});

dev.get('/status', (c) => c.json({ enabled: true }));

/**
 * The last emails the console transport "sent" (local dev only), so browser
 * tests can read a sign-up code. Real email never lands here.
 */
dev.get('/outbox', (c) => {
  const to = c.req.query('to')?.toLowerCase();
  const messages = consoleOutbox.filter((m) => !to || m.to.toLowerCase() === to).slice(-5);
  return c.json({ messages });
});

/**
 * Turn Pro on or off for the signed-in user (local dev only), to try receipt
 * scanning before billing exists. Billing (M6) writes the same table.
 */
dev.post('/pro', async (c) => {
  const body = await jsonBody(c, z.object({ on: z.boolean() }));
  const userId = c.var.userId;
  if (!userId) throw new HTTPException(401, { message: 'unauthorized' });
  const db = c.var.db;
  const externalId = `dev:${userId}`;
  const now = Date.now();
  await db
    .insert(schema.entitlements)
    .values({ id: newId(), userId, source: 'manual', externalId, status: body.on ? 'active' : 'revoked', createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: [schema.entitlements.source, schema.entitlements.externalId],
      set: { status: body.on ? 'active' : 'revoked', updatedAt: now },
    })
    .run();
  return c.json({ pro: body.on });
});

/** Sign in as a demo person (created on first use). */
dev.post('/signin', async (c) => {
  // `session: "bearer"` returns a token, for the iOS simulator.
  const body = await jsonBody(c, z.object({ name: z.string().min(1).max(80), session: z.enum(['cookie', 'bearer']).default('cookie') }));
  const name = cleanName(body.name) ?? 'Demo';
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '') || 'demo';
  const email = `${slug}@demo.opensplit.local`;
  const db = c.var.db;
  let user = await db.select().from(schema.users).where(eq(schema.users.email, email)).get();
  if (!user) {
    const now = Date.now();
    await db.insert(schema.users).values({ id: newId(), email, emailVerified: true, name, createdAt: now, updatedAt: now });
    user = (await db.select().from(schema.users).where(eq(schema.users.email, email)).get())!;
  }
  const token = await createSession(c, user.id, body.session);
  return c.json({ user: publicMe(user), ...(body.session === 'bearer' ? { token } : {}) });
});

/** Fill the signed-in demo account with a group, friends and a few expenses. */
dev.post('/seed', requireUser, async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  await loadUser(db, me);
  const now = Date.now();
  const people = ['Ana Lopez', 'Ben Okafor', 'Chloe Martin'].map((name) => ({ id: newId(), name }));
  const groupId = newId();
  const stmts: Stmt[] = [
    ...people.map((p) =>
      db.insert(schema.users).values({ id: p.id, name: p.name, isPlaceholder: true, createdAt: now, updatedAt: now }),
    ),
    db.insert(schema.groups).values({
      id: groupId,
      name: 'Lisbon trip',
      type: 'trip',
      createdBy: me,
      createdAt: now,
      updatedAt: now,
    }),
  ];
  stmts.push(...(await addMemberStmts(db, groupId, [me, ...people.map((p) => p.id)])));
  const [ana, ben, chloe] = people as [(typeof people)[0], (typeof people)[0], (typeof people)[0]];
  const everyone = [me, ana.id, ben.id, chloe.id];
  const samples: { description: string; category: string; date: string; input: ExpenseInput }[] = [
    {
      description: 'Apartment',
      category: 'rent',
      date: '2026-11-20',
      input: { currency: 'EUR', total: '640.00', payers: [{ user: me, amount: '640.00' }], split: { kind: 'equal', participants: everyone } },
    },
    {
      description: 'Dinner at Taberna',
      category: 'dining',
      date: '2026-11-21',
      input: {
        currency: 'EUR',
        payers: [{ user: ana.id, amount: '86.90' }],
        split: {
          kind: 'itemized',
          items: [
            { name: 'Bacalhau', amount: '24.00', claims: [{ user: me }] },
            { name: 'Polvo', amount: '26.00', claims: [{ user: ana.id }] },
            { name: 'Wine (bottle)', amount: '22.00', claims: everyone.map((user) => ({ user })) },
            { name: 'Pastéis x4', amount: '6.00', claims: [{ user: ben.id, weight: '2' }, { user: chloe.id, weight: '2' }] },
          ],
          extras: [{ kind: 'tip', amount: '8.90' }],
        },
      },
    },
    {
      description: 'Train to Sintra',
      category: 'transport',
      date: '2026-11-22',
      input: {
        currency: 'EUR',
        total: '36.00',
        payers: [{ user: ben.id, amount: '36.00' }],
        split: { kind: 'shares', shares: [{ user: me, shares: '1' }, { user: ben.id, shares: '1' }, { user: chloe.id, shares: '2' }] },
      },
    },
  ];
  for (const sample of samples) {
    const id = newId();
    const result = computeExpense(sample.input);
    stmts.push(
      db.insert(schema.expenses).values({
        id,
        groupId,
        description: sample.description,
        currency: sample.input.currency,
        total: result.total,
        date: sample.date,
        category: sample.category,
        splitKind: sample.input.split.kind,
        input: JSON.stringify(sample.input),
        createdBy: me,
        createdAt: now,
        updatedAt: now,
      }),
      ...ledgerStmts(db, id, result.lines, sample.input),
      ...changeStmts(db, [{ type: 'group', id: groupId }], 'expense', id),
    );
  }
  stmts.push(
    ...changeStmts(db, [{ type: 'group', id: groupId }, { type: 'user', id: me }], 'group', groupId),
    ...changeStmts(db, [{ type: 'user', id: me }], 'friends', 'list'),
    ...activityStmts(db, { kind: 'group_created', actorId: me, groupId, subjectId: groupId, data: { name: 'Lisbon trip' }, recipients: everyone }),
  );
  await runBatch(db, stmts);
  return c.json({ groupId });
});
