import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { newId } from '../src/lib/ids';
import { call, type CallOptions } from './helpers/http';
import { makeUser, type TestUser } from './helpers/users';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const db = (env as unknown as { DB: D1Database }).DB;
const WELCOME = 3;
const PACK = 100;

async function api(user: TestUser | null, path: string, options: CallOptions & { admins?: string[] } = {}) {
  const { admins, ...rest } = options;
  const response = await call(path, { ...rest, token: user?.token, env: { ADMIN_EMAILS: admins?.join(',') ?? '', ...rest.env } });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as Json };
}

async function ledger(userId: string, delta: number, reason: string, extra: { key?: string; source?: string; externalId?: string } = {}) {
  await db
    .prepare('INSERT INTO credit_ledger (id, user_id, delta, reason, key, source, external_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(newId(), userId, delta, reason, extra.key ?? `${reason}:${newId()}`, extra.source ?? null, extra.externalId ?? null, Date.now())
    .run();
}

function freePack(admin: TestUser, userId: string, requestId: string = crypto.randomUUID(), admins = [admin.email]) {
  return api(admin, `/api/admin/customers/${userId}/free-pack`, { json: { requestId }, admins });
}

describe('admin panel access', () => {
  it('needs a session', async () => {
    const res = await api(null, '/api/admin/customers', { admins: ['someone@example.com'] });
    expect(res.status).toBe(401);
  });

  it('is not found for anyone who is not on ADMIN_EMAILS', async () => {
    const boss = await makeUser('Boss');
    const ana = await makeUser('Ana');
    expect((await api(ana, '/api/admin/customers', { admins: [boss.email] })).status).toBe(404);
    expect((await freePack(ana, ana.id, undefined, [boss.email])).status).toBe(404);
    // Unset: nobody is an admin, not even the operator.
    expect((await api(boss, '/api/admin/customers')).status).toBe(404);
    expect((await api(boss, '/api/admin/customers', { admins: [] })).status).toBe(404);
  });

  it('matches emails without regard to case or spaces', async () => {
    const boss = await makeUser('Boss');
    const res = await api(boss, '/api/admin/customers', { admins: ['other@example.com', `  ${boss.email.toUpperCase()} `] });
    expect(res.status).toBe(200);
  });

  it('needs a verified email', async () => {
    const boss = await makeUser('Boss');
    await db.prepare('UPDATE users SET email_verified = 0 WHERE id = ?').bind(boss.id).run();
    expect((await api(boss, '/api/admin/customers', { admins: [boss.email] })).status).toBe(404);
  });

  it('tells the web app who is an admin', async () => {
    const boss = await makeUser('Boss');
    const ana = await makeUser('Ana');
    expect((await api(boss, '/api/me', { admins: [boss.email] })).body.isAdmin).toBe(true);
    expect((await api(ana, '/api/me', { admins: [boss.email] })).body.isAdmin).toBe(false);
  });
});

describe('admin customer list', () => {
  it('adds up top-ups, refunds, free credits, spend and AI cost per customer', async () => {
    const boss = await makeUser('Boss');
    const ana = await makeUser('Ana');
    // Ana: welcome, two packs (one refunded), three receipts, one admin pack.
    await ledger(ana.id, WELCOME, 'welcome', { key: `welcome:${ana.id}` });
    await ledger(ana.id, PACK, 'purchase', { source: 'stripe', externalId: 'pi_1' });
    await ledger(ana.id, PACK, 'purchase', { source: 'app_store', externalId: 't_1' });
    await ledger(ana.id, -PACK, 'refund', { source: 'app_store', externalId: 't_1' });
    for (let i = 0; i < 3; i++) await ledger(ana.id, -1, 'receipt');
    await ledger(ana.id, PACK, 'grant', { source: 'manual', externalId: `admin:${boss.id}` });
    await db
      .prepare(
        "INSERT INTO ai_usage (id, charged_user_id, scanner_user_id, kind, key_source, provider, model, cost_micros, created_at) VALUES (?, ?, ?, 'scan', 'operator', 'anthropic', 'm', ?, ?)",
      )
      .bind(newId(), ana.id, ana.id, 12_345, Date.now())
      .run();
    // A placeholder (added by name only) is not a customer.
    const placeholderId = newId();
    await db
      .prepare('INSERT INTO users (id, name, is_placeholder, created_at, updated_at) VALUES (?, ?, 1, ?, ?)')
      .bind(placeholderId, 'Not signed up', Date.now(), Date.now())
      .run();

    const res = await api(boss, '/api/admin/customers', { admins: [boss.email] });
    expect(res.status).toBe(200);
    const rows = res.body.customers as Json[];
    expect(rows.some((r) => r.id === placeholderId)).toBe(false);

    const row = rows.find((r) => r.id === ana.id)!;
    expect(row).toMatchObject({
      name: 'Ana',
      email: ana.email,
      topUps: 2,
      refunds: 1,
      paidCents: 2000,
      freePacks: 1,
      freeCredits: PACK,
      creditsUsed: 3,
      aiCalls: 1,
      aiCostMicros: 12_345,
      balance: WELCOME + PACK + PACK - PACK - 3 + PACK,
    });
    expect(row.lastTopUpAt).toEqual(expect.any(Number));
    // The list matches what Ana sees herself.
    expect((await api(ana, '/api/billing')).body.credits).toBe(row.balance);

    // Boss never opened billing: the welcome credits are counted anyway.
    const bossRow = rows.find((r) => r.id === boss.id)!;
    expect(bossRow).toMatchObject({ topUps: 0, paidCents: 0, creditsUsed: 0, balance: WELCOME });
    expect(res.body.pack).toEqual({ credits: PACK, price: '$20' });
    expect(res.body.totals.customers).toBe(rows.length);
  });

  it('leaves out deleted accounts', async () => {
    const boss = await makeUser('Boss');
    const gone = await makeUser('Gone');
    await db.prepare('UPDATE users SET deleted_at = ? WHERE id = ?').bind(Date.now(), gone.id).run();
    const rows = (await api(boss, '/api/admin/customers', { admins: [boss.email] })).body.customers as Json[];
    expect(rows.some((r) => r.id === gone.id)).toBe(false);
  });
});

describe('free packs', () => {
  it('adds one pack, once per request', async () => {
    const boss = await makeUser('Boss');
    const ana = await makeUser('Ana');
    const requestId = crypto.randomUUID();
    const first = await freePack(boss, ana.id, requestId);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ granted: true, balance: WELCOME + PACK });
    // A double click or a retry sends the same request id.
    const again = await freePack(boss, ana.id, requestId);
    expect(again.body).toEqual({ granted: false, balance: WELCOME + PACK });
    // A new click is a new pack.
    expect((await freePack(boss, ana.id)).body.balance).toBe(WELCOME + 2 * PACK);

    // Ana sees it in her own history as a grant.
    const billing = await api(ana, '/api/billing');
    expect(billing.body.credits).toBe(WELCOME + 2 * PACK);
    expect(billing.body.history.filter((h: Json) => h.reason === 'grant')).toHaveLength(2);
  });

  it('is not found for an unknown or placeholder user', async () => {
    const boss = await makeUser('Boss');
    expect((await freePack(boss, 'nobody')).status).toBe(404);
    const placeholderId = newId();
    await db
      .prepare('INSERT INTO users (id, name, is_placeholder, created_at, updated_at) VALUES (?, ?, 1, ?, ?)')
      .bind(placeholderId, 'Not signed up', Date.now(), Date.now())
      .run();
    expect((await freePack(boss, placeholderId)).status).toBe(404);
  });

  it('needs a request id', async () => {
    const boss = await makeUser('Boss');
    const ana = await makeUser('Ana');
    const res = await api(boss, `/api/admin/customers/${ana.id}/free-pack`, { json: {}, admins: [boss.email] });
    expect(res.status).toBe(400);
  });
});
