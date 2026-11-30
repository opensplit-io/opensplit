import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { call, type CallOptions } from './helpers/http';
import { makeUser, type TestUser } from './helpers/users';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function api(user: TestUser, path: string, options: CallOptions = {}) {
  const response = await call(path, { ...options, token: user.token });
  const text = await response.text();
  let body: Json = {};
  try {
    body = text ? (JSON.parse(text) as Json) : {};
  } catch {
    body = { raw: text };
  }
  return { status: response.status, body, headers: response.headers };
}

const SPLITWISE = [
  'Date,Description,Category,Cost,Currency,Dan Demo,Ben Okafor,Cy',
  '2026-11-20,Dinner,Dining out,90.00,EUR,60.00,-30.00,-30.00',
  '2026-11-21,Ben Okafor paid Dan Demo,Payment,30.00,EUR,-30.00,30.00,0.00',
  '2026-11-22,Broken,General,10.00,EUR,10.00,0.00,0.00',
  '',
  ',Total balance, , ,EUR,30.00,0.00,-30.00',
].join('\n');

describe('backup and restore', () => {
  it('exports every group as JSON and restores one as a new group with the same balances', async () => {
    const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
    const group = (await api(a, '/api/groups', { json: { name: 'Flat', members: [{ email: b.email }, { name: 'Cy' }] } })).body;
    const cy = group.members.find((m: Json) => m.name === 'Cy');
    await api(a, '/api/expenses', {
      json: {
        groupId: group.id,
        description: 'Rent',
        date: '2026-11-01',
        input: { currency: 'USD', total: '900.00', payers: [{ user: a.id, amount: '900.00' }], split: { kind: 'equal', participants: [a.id, b.id, cy.id] } },
      },
    });
    await api(b, '/api/payments', { json: { groupId: group.id, from: b.id, to: a.id, amount: '100.00', currency: 'USD', date: '2026-11-05' } });

    const backup = await api(a, '/api/data/backup');
    expect(backup.status).toBe(200);
    expect(backup.headers.get('content-disposition')).toContain('opensplit-backup-');
    expect(backup.body.format).toBe('opensplit-backup');
    const saved = backup.body.groups.find((g: Json) => g.name === 'Flat');
    expect(saved.expenses).toHaveLength(2);
    expect(saved.people.map((p: Json) => p.name).sort()).toEqual(['Ana', 'Ben', 'Cy']);

    const restored = await api(a, '/api/data/restore', { json: { format: backup.body.format, version: backup.body.version, me: backup.body.me, group: saved } });
    expect(restored.status).toBe(201);
    expect(restored.body).toMatchObject({ imported: 2, skipped: [] });
    const copy = (await api(a, `/api/groups/${restored.body.groupId}`)).body;
    expect(copy.name).toBe('Flat (restored)');
    const balance = (name: string, g: Json) => g.members.find((m: Json) => m.name === name).balance;
    const original = (await api(a, `/api/groups/${group.id}`)).body;
    for (const name of ['Ana', 'Ben', 'Cy']) expect(balance(name, copy)).toEqual(balance(name, original));
    // Ben has an account, so the restored group uses him, not a copy.
    expect(copy.members.find((m: Json) => m.name === 'Ben').id).toBe(b.id);
  });

  it('refuses a file that is not a backup', async () => {
    const a = await makeUser('Ana');
    expect((await api(a, '/api/data/restore', { json: { format: 'other', version: 1, me: { key: 'x' }, group: {} } })).status).toBe(400);
  });
});

describe('Splitwise import', () => {
  it('previews, then imports people, expenses and payments into a new group', async () => {
    const a = await makeUser('Dan Demo');
    const preview = await api(a, '/api/data/splitwise/preview', { body: SPLITWISE, headers: { 'Content-Type': 'text/csv' } });
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ people: ['Dan Demo', 'Ben Okafor', 'Cy'], expenses: 2, payments: 1, skipped: [{ line: 4, reason: 'does not add up' }] });
    expect(preview.body.totals[0]).toEqual({ name: 'Dan Demo', balance: [{ currency: 'EUR', amount: 3000 }] });

    // Choosing yourself is required.
    expect((await api(a, '/api/data/splitwise', { body: SPLITWISE, headers: { 'Content-Type': 'text/csv' } })).body.error).toBe('choose_yourself');

    const done = await api(a, '/api/data/splitwise?me=0&name=Lisbon', { body: SPLITWISE, headers: { 'Content-Type': 'text/csv' } });
    expect(done.status).toBe(201);
    expect(done.body.imported).toBe(2);
    const group = (await api(a, `/api/groups/${done.body.groupId}`)).body;
    expect(group.name).toBe('Lisbon');
    const byName = (name: string) => group.members.find((m: Json) => m.name === name);
    expect(byName('Dan Demo').id).toBe(a.id);
    expect(byName('Dan Demo').balance).toEqual([{ currency: 'EUR', amount: 3000 }]);
    expect(byName('Ben Okafor').balance).toEqual([]);
    expect(byName('Cy').balance).toEqual([{ currency: 'EUR', amount: -3000 }]);
    const expenses = (await api(a, `/api/groups/${done.body.groupId}/expenses`)).body.expenses;
    expect(expenses.filter((e: Json) => e.isPayment)).toHaveLength(1);
  });

  it('says so for a file that is not a Splitwise export', async () => {
    const a = await makeUser('Ana');
    const result = await api(a, '/api/data/splitwise/preview', { body: 'a,b\n1,2\n', headers: { 'Content-Type': 'text/csv' } });
    expect(result.body.error).toBe('not_splitwise_csv');
  });
});

describe('account deletion', () => {
  it('needs settled balances, then removes sign-in and personal data but keeps shared history', async () => {
    const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
    const group = (await api(a, '/api/groups', { json: { name: 'Flat', members: [{ email: b.email }] } })).body;
    await api(a, '/api/expenses', {
      json: {
        groupId: group.id,
        description: 'Rent',
        date: '2026-11-01',
        input: { currency: 'USD', total: '100.00', payers: [{ user: a.id, amount: '100.00' }], split: { kind: 'equal', participants: [a.id, b.id] } },
      },
    });
    expect((await api(b, '/api/me', { method: 'DELETE', json: { confirm: true } })).body.error).toBe('not_settled');
    expect((await api(b, '/api/me', { method: 'DELETE', json: {} })).status).toBe(400);

    const paid = await api(b, '/api/payments', { json: { groupId: group.id, from: b.id, to: a.id, amount: '50.00', currency: 'USD', date: '2026-11-02' } });
    expect(paid.status).toBe(201);
    expect((await api(b, '/api/me', { method: 'DELETE', json: { confirm: true } })).status).toBe(200);
    expect((await api(b, '/api/me')).status).toBe(401);

    const after = (await api(a, `/api/groups/${group.id}`)).body;
    expect(after.members.map((m: Json) => m.id)).toEqual([a.id]);
    // Settled, so not listed as a former member; the shared history stays.
    expect((await api(a, `/api/groups/${group.id}/expenses`)).body.expenses.length).toBe(2);
    const db = (env as unknown as { DB: D1Database }).DB;
    const row = await db.prepare('SELECT name, email, deleted_at FROM users WHERE id = ?').bind(b.id).first<Json>();
    expect(row).toMatchObject({ name: 'Deleted user', email: null });
    expect(row?.deleted_at).toBeGreaterThan(0);
    const keys = await db.prepare('SELECT (SELECT count(*) FROM sessions WHERE user_id = ?1) + (SELECT count(*) FROM passkeys WHERE user_id = ?1) AS n').bind(b.id).first<Json>();
    expect(keys?.n).toBe(0);
  });
});

describe('push tokens and app sign-in', () => {
  it('saves a device token once, moves it to whoever signs in, and removes it', async () => {
    const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
    const token = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0a1b2';
    expect((await api(a, '/api/me/push-token', { method: 'PUT', json: { platform: 'apns', token, environment: 'sandbox' } })).status).toBe(200);
    expect((await api(a, '/api/me/push-token', { method: 'PUT', json: { platform: 'apns', token } })).status).toBe(200);
    expect((await api(b, '/api/me/push-token', { method: 'PUT', json: { platform: 'apns', token } })).status).toBe(200);
    expect((await api(b, '/api/me/push-token', { method: 'DELETE', json: { token } })).status).toBe(200);
    expect((await api(a, '/api/me/push-token', { method: 'PUT', json: { platform: 'apns', token: 'short' } })).status).toBe(400);
  });

  it('dev sign-in can return a bearer token for the simulator', async () => {
    const response = await call('/api/dev/signin', { json: { name: 'Sim User', session: 'bearer' } });
    const body = (await response.json()) as Json;
    expect(body.token).toEqual(expect.any(String));
    const me = await call('/api/me', { token: body.token });
    expect(((await me.json()) as Json).name).toBe('Sim User');
  });
});

describe('bank statement import', () => {
  it('reads a statement and saves chosen lines as equal splits in a group', async () => {
    const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
    const group = (await api(a, '/api/groups', { json: { name: 'Home', members: [{ email: b.email }] } })).body;
    const csv = 'Date,Description,Amount\n11/28/2026,WHOLE FOODS MARKET,-80.00\n11/29/2026,Salary,2000.00\n';
    const preview = await api(a, '/api/data/statement/preview?filename=card.csv&currency=USD', { body: csv, headers: { 'Content-Type': 'text/csv' } });
    expect(preview.status).toBe(200);
    expect(preview.body.total).toBe(2);
    const groceries = preview.body.transactions[0];
    expect(groceries).toMatchObject({ date: '2026-11-28', amount: '-80.00', currency: 'USD', category: 'groceries' });

    const saved = await api(a, '/api/data/statement', {
      json: { groupId: group.id, participants: [a.id, b.id], transactions: [{ date: groceries.date, description: groceries.description, amount: groceries.amount, currency: 'USD' }] },
    });
    expect(saved.status).toBe(201);
    expect(saved.body).toEqual({ created: 1, failed: [] });
    const ben = (await api(a, `/api/groups/${group.id}`)).body.members.find((m: Json) => m.id === b.id);
    expect(ben.balance).toEqual([{ currency: 'USD', amount: -4000 }]);

    // Someone outside the group cannot add to it.
    const eve = await makeUser('Eve');
    const denied = await api(eve, '/api/data/statement', {
      json: { groupId: group.id, participants: [eve.id], transactions: [{ date: '2026-11-28', description: 'x', amount: '-1.00', currency: 'USD' }] },
    });
    expect(denied.status).toBe(404);
  });
});
