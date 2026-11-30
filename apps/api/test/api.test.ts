import { beforeAll, describe, expect, it, vi } from 'vitest';
import { GOOGLE, setJwksForTesting } from '../src/auth/oidc';
import { consoleOutbox } from '../src/lib/email';
import { call, testEnv, uniqueEmail, type CallOptions } from './helpers/http';
import { createIssuer, nowSeconds, type TestIssuer } from './helpers/jwt';
import { makeUser, type TestUser } from './helpers/users';

// Response bodies are checked field by field, so they are left untyped here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

async function api(user: TestUser | null, path: string, options: CallOptions = {}): Promise<{ status: number; body: Json }> {
  const response = await call(path, { ...options, ...(user ? { token: user.token } : {}) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const DATE = '2026-11-30';

function equal(total: string, payer: string, people: string[], currency = 'USD') {
  return { currency, total, payers: [{ user: payer, amount: total }], split: { kind: 'equal', participants: people } };
}

async function newGroup(owner: TestUser, members: TestUser[], extra: Record<string, unknown> = {}) {
  const res = await api(owner, '/api/groups', {
    json: { name: 'Trip', members: members.map((m) => ({ email: m.email })), ...extra },
  });
  expect(res.status).toBe(201);
  return res.body;
}

async function addExpense(user: TestUser, groupId: string | null, input: unknown, description = 'Dinner') {
  const res = await api(user, '/api/expenses', { json: { groupId, description, date: DATE, input } });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

function totals(body: Json) {
  return body.totals.map((t: Json) => ({ currency: t.currency, owe: t.owe, owed: t.owed }));
}

describe('groups and access', () => {
  it('creates a group with members by email, and everyone becomes friends', async () => {
    const [a, b, c] = [await makeUser('Ana'), await makeUser('Ben'), await makeUser('Cy')];
    const group = await newGroup(a, [b, c]);
    expect(group.members.map((m: Json) => m.id).sort()).toEqual([a.id, b.id, c.id].sort());

    const friends = await api(b, '/api/friends');
    const ids = friends.body.friends.filter((f: Json) => f.isFriend).map((f: Json) => f.id);
    expect(ids.sort()).toEqual([a.id, c.id].sort());

    const mine = await api(c, '/api/groups');
    expect(mine.body.groups.map((g: Json) => g.id)).toContain(group.id);
  });

  it('a non-member gets 404 for the group, its expenses and every write', async () => {
    const [a, b, outsider] = [await makeUser('Ana'), await makeUser('Ben'), await makeUser('Dee')];
    const group = await newGroup(a, [b]);
    const expense = await addExpense(a, group.id, equal('20.00', a.id, [a.id, b.id]));

    const reads = [
      `/api/groups/${group.id}`,
      `/api/groups/${group.id}/expenses`,
      `/api/expenses/${expense.id}`,
      `/api/expenses/${expense.id}/history`,
      `/api/expenses/${expense.id}/comments`,
      `/api/expenses?groupId=${group.id}`,
      `/api/activity?groupId=${group.id}`,
    ];
    for (const path of reads) expect((await api(outsider, path)).status, path).toBe(404);

    const writes: [string, CallOptions][] = [
      [`/api/groups/${group.id}`, { method: 'PATCH', json: { name: 'Mine now' } }],
      [`/api/groups/${group.id}`, { method: 'DELETE' }],
      [`/api/groups/${group.id}/members`, { json: { people: [{ name: 'Eve' }] } }],
      [`/api/groups/${group.id}/members/${b.id}`, { method: 'DELETE' }],
      [`/api/groups/${group.id}/invite`, { json: {} }],
      [`/api/expenses/${expense.id}`, { method: 'PATCH', json: { version: 1, description: 'x' } }],
      [`/api/expenses/${expense.id}`, { method: 'DELETE' }],
      [`/api/expenses/${expense.id}/restore`, { json: {} }],
      [`/api/expenses/${expense.id}/comments`, { json: { body: 'hi' } }],
      ['/api/expenses', { json: { groupId: group.id, description: 'x', date: DATE, input: equal('1', outsider.id, [outsider.id]) } }],
      ['/api/payments', { json: { groupId: group.id, from: outsider.id, to: a.id, amount: '1', currency: 'USD', date: DATE } }],
    ];
    for (const [path, options] of writes) {
      expect((await api(outsider, path, options)).status, `${options.method ?? 'POST'} ${path}`).toBe(404);
    }

    // Nothing leaks through the lists or the sync feed either.
    expect((await api(outsider, '/api/expenses')).body.expenses).toEqual([]);
    const sync = await api(outsider, '/api/sync?since=0');
    expect(sync.body.expenses).toEqual([]);
    expect(sync.body.groups).toEqual([]);

    // And the group did not change.
    expect((await api(a, `/api/groups/${group.id}`)).body.name).toBe('Trip');
  });

  it('only friends can be added by user id', async () => {
    const [a, stranger] = [await makeUser('Ana'), await makeUser('Sam')];
    const res = await api(stranger, '/api/groups', { json: { name: 'x', members: [{ userId: a.id }] } });
    expect(res).toMatchObject({ status: 400, body: { error: 'not_a_friend' } });
  });

  it('a group can be deleted and restored by a member', async () => {
    const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
    const group = await newGroup(a, [b]);
    expect((await api(a, `/api/groups/${group.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await api(b, `/api/groups/${group.id}`)).status).toBe(404);
    expect((await api(b, '/api/groups')).body.groups).toEqual([]);
    expect((await api(b, `/api/groups/${group.id}/restore`, { json: {} })).status).toBe(200);
    expect((await api(a, `/api/groups/${group.id}`)).status).toBe(200);
  });

  it('a group with many people stays under the D1 parameter limit', async () => {
    const a = await makeUser('Ana');
    const people = Array.from({ length: 40 }, (_, i) => ({ name: `Person ${i + 1}` }));
    const res = await api(a, '/api/groups', { json: { name: 'Big trip', members: people } });
    expect(res.status).toBe(201);
    expect(res.body.members).toHaveLength(41);
    const everyone = res.body.members.map((m: Json) => m.id);
    const expense = await api(a, '/api/expenses', {
      json: { groupId: res.body.id, description: 'Bus', date: DATE, input: equal('410.00', a.id, everyone) },
    });
    expect(expense.status).toBe(201);
    expect(expense.body.shares).toHaveLength(41);
  });
});

describe('expenses and balances', () => {
  it('an equal split gives everyone the right balance', async () => {
    const [a, b, c] = [await makeUser('Ana'), await makeUser('Ben'), await makeUser('Cy')];
    const group = await newGroup(a, [b, c]);
    const expense = await addExpense(a, group.id, equal('30.00', a.id, [a.id, b.id, c.id]));
    expect(expense.total).toBe(3000);
    expect(expense.version).toBe(1);

    expect(totals((await api(a, '/api/balances')).body)).toEqual([{ currency: 'USD', owe: 0, owed: 2000 }]);
    expect(totals((await api(b, '/api/balances')).body)).toEqual([{ currency: 'USD', owe: 1000, owed: 0 }]);

    const detail = (await api(b, `/api/groups/${group.id}`)).body;
    const balanceOf = (id: string) => detail.members.find((m: Json) => m.id === id).balance;
    expect(balanceOf(a.id)).toEqual([{ currency: 'USD', amount: 2000 }]);
    expect(balanceOf(c.id)).toEqual([{ currency: 'USD', amount: -1000 }]);
    expect(detail.debts).toHaveLength(2);
    expect(detail.debts.every((d: Json) => d.to === a.id && d.amount === 1000)).toBe(true);

    const friend = await api(a, `/api/friends/${b.id}`);
    expect(friend.body.balance).toEqual([{ currency: 'USD', amount: 1000 }]);
    expect(friend.body.expenses.map((e: Json) => e.id)).toEqual([expense.id]);
  });

  it('simplify debts follows the group setting', async () => {
    const [a, b, c] = [await makeUser('Ana'), await makeUser('Ben'), await makeUser('Cy')];
    const group = await newGroup(a, [b, c]);
    await addExpense(a, group.id, equal('10.00', a.id, [b.id]), 'Ana paid for Ben');
    await addExpense(b, group.id, equal('10.00', b.id, [c.id]), 'Ben paid for Cy');

    const on = (await api(a, `/api/groups/${group.id}`)).body;
    expect(on.simplifyDebts).toBe(true);
    expect(on.debts).toEqual([{ from: c.id, to: a.id, currency: 'USD', amount: 1000 }]);
    expect((await api(b, '/api/balances')).body.totals).toEqual([]);

    const off = (await api(a, `/api/groups/${group.id}`, { method: 'PATCH', json: { simplifyDebts: false } })).body;
    expect(off.simplifyDebts).toBe(false);
    expect(off.debts).toHaveLength(2);
    expect(off.debts).toContainEqual({ from: b.id, to: a.id, currency: 'USD', amount: 1000 });
    expect(off.debts).toContainEqual({ from: c.id, to: b.id, currency: 'USD', amount: 1000 });
    expect(totals((await api(b, '/api/balances')).body)).toEqual([{ currency: 'USD', owe: 1000, owed: 1000 }]);
  });

  it('money errors come back as 400 with the money core error code', async () => {
    const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
    const group = await newGroup(a, [b]);
    const post = (input: unknown) => api(a, '/api/expenses', { json: { groupId: group.id, description: 'x', date: DATE, input } });

    const mismatch = await post({
      currency: 'USD',
      total: '10.00',
      payers: [{ user: a.id, amount: '10.00' }],
      split: { kind: 'exact', shares: [{ user: a.id, amount: '4.00' }, { user: b.id, amount: '5.00' }] },
    });
    expect(mismatch).toMatchObject({ status: 400, body: { error: 'sum_mismatch' } });
    expect((await post(equal('10.001', a.id, [a.id, b.id]))).body.error).toBe('too_many_decimals');
    expect((await post(equal('10', a.id, [a.id, b.id], 'XYZ'))).body.error).toBe('unknown_currency');
    expect((await api(a, '/api/expenses', { json: { groupId: group.id, description: 'x', date: '2026-02-30', input: equal('1', a.id, [a.id]) } })).body.error).toBe('bad_date');
  });

  it('only group members can be in a group expense', async () => {
    const [a, b, c] = [await makeUser('Ana'), await makeUser('Ben'), await makeUser('Cy')];
    await newGroup(a, [c]); // a and c are friends, but c is not in the next group
    const group = await newGroup(a, [b]);
    const res = await api(a, '/api/expenses', {
      json: { groupId: group.id, description: 'x', date: DATE, input: equal('10', a.id, [a.id, c.id]) },
    });
    expect(res).toMatchObject({ status: 400, body: { error: 'not_a_member' } });
  });

  it('an edit needs the current version, and keeps the old version in the history', async () => {
    const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
    const group = await newGroup(a, [b]);
    const expense = await addExpense(a, group.id, equal('30.00', a.id, [a.id, b.id]));

    const edit = await api(b, `/api/expenses/${expense.id}`, {
      method: 'PATCH',
      json: { version: 1, description: 'Dinner and drinks', input: equal('45.00', a.id, [a.id, b.id]) },
    });
    expect(edit.status).toBe(200);
    expect(edit.body).toMatchObject({ version: 2, total: 4500, description: 'Dinner and drinks', updatedBy: b.id });

    const stale = await api(a, `/api/expenses/${expense.id}`, { method: 'PATCH', json: { version: 1, description: 'Old' } });
    expect(stale).toMatchObject({ status: 409, body: { error: 'version_conflict' } });

    const history = (await api(a, `/api/expenses/${expense.id}/history`)).body.history;
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ version: 1, action: 'updated', changedBy: { id: b.id } });
    expect(history[0].before).toMatchObject({ total: 3000, description: 'Dinner' });
    expect(totals((await api(b, '/api/balances')).body)).toEqual([{ currency: 'USD', owe: 2250, owed: 0 }]);
  });

  it('a delete removes the expense from balances, and a restore brings it back', async () => {
    const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
    const group = await newGroup(a, [b]);
    const expense = await addExpense(a, group.id, equal('20.00', a.id, [a.id, b.id]));

    expect((await api(b, `/api/expenses/${expense.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await api(b, '/api/balances')).body.totals).toEqual([]);
    expect((await api(a, `/api/groups/${group.id}/expenses`)).body.expenses).toEqual([]);
    const deleted = (await api(a, `/api/groups/${group.id}/expenses?deleted=1`)).body.expenses;
    expect(deleted.map((e: Json) => e.id)).toEqual([expense.id]);
    expect((await api(a, `/api/expenses/${expense.id}`, { method: 'PATCH', json: { version: 2, notes: 'x' } })).status).toBe(409);

    const restored = await api(a, `/api/expenses/${expense.id}/restore`, { json: {} });
    expect(restored.body).toMatchObject({ deletedAt: null, version: 3 });
    expect(totals((await api(b, '/api/balances')).body)).toEqual([{ currency: 'USD', owe: 1000, owed: 0 }]);
    const actions = (await api(a, `/api/expenses/${expense.id}/history`)).body.history.map((h: Json) => h.action);
    expect(actions).toEqual(['restored', 'deleted']);
  });

  it('an itemized expense stores its items and uses the money core totals', async () => {
    const [a, b, c] = [await makeUser('Ana'), await makeUser('Ben'), await makeUser('Cy')];
    const group = await newGroup(a, [b, c]);
    const expense = await addExpense(a, group.id, {
      currency: 'USD',
      payers: [{ user: a.id, amount: '34.40' }],
      split: {
        kind: 'itemized',
        items: [
          { name: 'Burger', amount: '12.00', claims: [{ user: a.id }] },
          { name: 'Fries', amount: '6.00', claims: [{ user: a.id }, { user: b.id }] },
          { name: 'Beer x3', amount: '9.00', claims: [{ user: b.id, weight: '2' }, { user: c.id, weight: '1' }] },
        ],
        extras: [{ kind: 'tax', percent: '8.875' }, { kind: 'tip', amount: '5.00' }],
      },
    });
    expect(expense.total).toBe(3440);
    expect(expense.splitKind).toBe('itemized');
    expect(expense.items.map((i: Json) => [i.name, i.amount])).toEqual([
      ['Burger', 1200],
      ['Fries', 600],
      ['Beer x3', 900],
    ]);
    // The same numbers as packages/test-vectors/vectors/itemized.json.
    const net = Object.fromEntries(expense.shares.map((s: Json) => [s.userId, s.net]));
    expect(net).toEqual({ [a.id]: 1529, [b.id]: -1147, [c.id]: -382 });
  });

  it('a client-made id makes a create safe to retry', async () => {
    const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
    const group = await newGroup(a, [b]);
    const id = `offline${Date.now().toString(36)}abcdef`;
    const body = { id, groupId: group.id, description: 'Taxi', date: DATE, input: equal('12.00', a.id, [a.id, b.id]) };
    expect((await api(a, '/api/expenses', { json: body })).status).toBe(201);
    const again = await api(a, '/api/expenses', { json: body });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(id);
    expect((await api(a, `/api/groups/${group.id}/expenses`)).body.expenses).toHaveLength(1);
    expect((await api(b, '/api/expenses', { json: { ...body, input: equal('12.00', b.id, [a.id, b.id]) } })).body.error).toBe('id_taken');
  });

  it('non-group expenses are only between friends, and only they can see them', async () => {
    const [a, b, stranger] = [await makeUser('Ana'), await makeUser('Ben'), await makeUser('Sam')];
    await newGroup(a, [b]);
    const expense = await addExpense(a, null, equal('20.00', a.id, [a.id, b.id]), 'Coffee');
    expect(expense.groupId).toBeNull();
    expect((await api(a, `/api/friends/${b.id}`)).body.balance).toEqual([{ currency: 'USD', amount: 1000 }]);
    expect((await api(stranger, `/api/expenses/${expense.id}`)).status).toBe(404);

    const withStranger = await api(a, '/api/expenses', {
      json: { groupId: null, description: 'x', date: DATE, input: equal('10', a.id, [a.id, stranger.id]) },
    });
    expect(withStranger.body.error).toBe('not_a_friend');
    const withoutMe = await api(a, '/api/expenses', {
      json: { groupId: null, description: 'x', date: DATE, input: equal('10', b.id, [b.id]) },
    });
    expect(withoutMe.body.error).toBe('actor_not_in_expense');
  });
});

describe('settle up and leaving', () => {
  it('a payment settles a debt, and a member can leave or be removed only when settled', async () => {
    const [a, b, c] = [await makeUser('Ana'), await makeUser('Ben'), await makeUser('Cy')];
    const group = await newGroup(a, [b, c]);
    await addExpense(a, group.id, equal('30.00', a.id, [a.id, b.id, c.id]));

    const removeC = () => api(a, `/api/groups/${group.id}/members/${c.id}`, { method: 'DELETE' });
    expect((await removeC()).body.error).toBe('not_settled');

    const payment = await api(c, '/api/payments', {
      json: { groupId: group.id, from: c.id, to: a.id, amount: '10.00', currency: 'USD', date: DATE },
    });
    expect(payment.status).toBe(201);
    expect(payment.body).toMatchObject({ isPayment: true, splitKind: 'payment', total: 1000 });
    expect((await api(c, '/api/balances')).body.totals).toEqual([]);

    expect((await removeC()).status).toBe(200);
    expect((await api(c, `/api/groups/${group.id}`)).status).toBe(404);
    const cSync = await api(c, '/api/sync?since=0');
    expect(cSync.body.removedGroups).toContain(group.id);

    // Ben still owes, so Ben cannot leave yet.
    expect((await api(b, `/api/groups/${group.id}/members/${b.id}`, { method: 'DELETE' })).body.error).toBe('not_settled');
    await api(b, '/api/payments', { json: { groupId: group.id, from: b.id, to: a.id, amount: '10.00', currency: 'USD', date: DATE } });
    expect((await api(b, `/api/groups/${group.id}/members/${b.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await api(a, `/api/groups/${group.id}`)).body.members.map((m: Json) => m.id)).toEqual([a.id]);
  });

  it('a payment can be edited, and a friend can only be removed when settled', async () => {
    const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
    await newGroup(a, [b]);
    await addExpense(a, null, equal('40.00', a.id, [a.id, b.id]));
    const payment = await api(b, '/api/payments', {
      json: { from: b.id, to: a.id, amount: '5.00', currency: 'USD', date: DATE },
    });
    expect((await api(a, `/api/friends/${b.id}`, { method: 'DELETE' })).body.error).toBe('not_settled');
    const edited = await api(b, `/api/expenses/${payment.body.id}`, {
      method: 'PATCH',
      json: { version: 1, payment: { amount: '20.00' } },
    });
    expect(edited.body).toMatchObject({ total: 2000, version: 2 });
    expect((await api(a, `/api/friends/${b.id}`)).body.balance).toEqual([]);
    expect((await api(a, `/api/friends/${b.id}`, { method: 'DELETE' })).status).toBe(200);
  });
});

describe('placeholders and invites', () => {
  let google: TestIssuer;
  beforeAll(async () => {
    google = await createIssuer('google-api-test');
    setJwksForTesting(GOOGLE.jwksUrl, [google.jwk]);
  });

  it('people added by email get one invite; their balance is waiting when they sign in', async () => {
    const a = await makeUser('Ana');
    const email = uniqueEmail('pat');
    const group = await newGroup(a, [], { members: [{ email, name: 'Pat' }, { name: 'Sam (no email)' }] });
    const pat = group.members.find((m: Json) => m.email === email);
    expect(pat).toMatchObject({ name: 'Pat', isPlaceholder: true });
    expect(consoleOutbox.filter((m) => m.to === email)).toHaveLength(1);
    expect(consoleOutbox.at(-1)!.subject).toContain('Trip');

    await addExpense(a, group.id, equal('50.00', a.id, [a.id, pat.id]));

    // Pat signs in with Google for the first time, with the same verified email.
    const start = await call('/api/auth/native/start', { json: { provider: 'google' } });
    const { stateId, nonce } = (await start.json()) as { stateId: string; nonce: string };
    const idToken = await google.sign({
      iss: 'https://accounts.google.com',
      aud: testEnv.GOOGLE_IOS_CLIENT_ID,
      sub: `pat-${email}`,
      email,
      email_verified: true,
      nonce,
      exp: nowSeconds() + 300,
    });
    const signIn = await call('/api/auth/native/google', { json: { stateId, idToken } });
    const { user, token } = (await signIn.json()) as { user: { id: string }; token: string };
    expect(user.id).toBe(pat.id);

    const patUser = { id: pat.id, name: 'Pat', email, token };
    expect((await api(patUser, '/api/groups')).body.groups.map((g: Json) => g.id)).toEqual([group.id]);
    expect(totals((await api(patUser, '/api/balances')).body)).toEqual([{ currency: 'USD', owe: 2500, owed: 0 }]);
  });

  it('an invite link shows a preview, lets someone join, and can be reset', async () => {
    const [a, d] = [await makeUser('Ana'), await makeUser('Dee')];
    const group = await newGroup(a, []);
    const link = await api(a, `/api/groups/${group.id}/invite`, { json: {} });
    expect(link.status).toBe(201);
    expect(link.body.url).toContain(`/invite/${link.body.token}`);

    const preview = await api(null, `/api/invites/${link.body.token}`);
    expect(preview.body).toEqual({
      group: { id: group.id, name: 'Trip', type: 'other', memberCount: 1 },
      inviter: { name: 'Ana' },
    });

    const joined = await api(d, `/api/invites/${link.body.token}/accept`, { json: {} });
    expect(joined.body.members.map((m: Json) => m.id).sort()).toEqual([a.id, d.id].sort());

    const reset = await api(a, `/api/groups/${group.id}/invite`, { json: {} });
    expect((await api(null, `/api/invites/${link.body.token}`)).status).toBe(404);
    expect((await api(null, `/api/invites/${reset.body.token}`)).status).toBe(200);
    expect((await api(null, '/api/invites/not-a-real-token')).status).toBe(404);
  });
});

describe('export and reminders', () => {
  it('exports a group as CSV in the Splitwise layout', async () => {
    const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
    const group = await newGroup(a, [b]);
    await addExpense(a, group.id, equal('30.00', a.id, [a.id, b.id]), 'Dinner, downtown');
    const response = await call(`/api/groups/${group.id}/export.csv`, { token: a.token });
    expect(response.headers.get('Content-Type')).toContain('text/csv');
    const text = await response.text();
    expect(text.split('\r\n')[0]).toBe('Date,Description,Category,Cost,Currency,Ana,Ben');
    expect(text.split('\r\n')[1]).toBe(`${DATE},"Dinner, downtown",General,30.00,USD,15.00,-15.00`);
    const outsider = await makeUser('Dee');
    expect((await call(`/api/groups/${group.id}/export.csv`, { token: outsider.token })).status).toBe(404);
  });

  it('sends a reminder email once a day, only when the friend owes you', async () => {
    const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
    await newGroup(a, [b]);
    expect((await api(a, `/api/friends/${b.id}/remind`, { json: {} })).body.error).toBe('nothing_owed');
    await addExpense(a, null, equal('20.00', a.id, [a.id, b.id]));
    expect((await api(a, `/api/friends/${b.id}/remind`, { json: {} })).status).toBe(200);
    const mail = consoleOutbox.filter((m) => m.to === b.email).at(-1)!;
    expect(mail.text).toContain('you owe them 10.00 USD');
    expect((await api(a, `/api/friends/${b.id}/remind`, { json: {} })).status).toBe(429);
    expect((await api(b, `/api/friends/${a.id}/remind`, { json: {} })).body.error).toBe('nothing_owed');
  });
});

describe('dev tools', () => {
  it('demo sign-in and sample data work in local dev', async () => {
    const signIn = await call('/api/dev/signin', { json: { name: 'Demo Person' } });
    expect(signIn.status).toBe(200);
    const cookie = `os_session=${signIn.headers.getSetCookie()[0]!.split(';')[0]!.split('=')[1]}`;
    expect((await call('/api/dev/seed', { cookie, json: {} })).status).toBe(200);
    const groups = (await (await call('/api/groups', { cookie })).json()) as Json;
    expect(groups.groups[0].name).toBe('Lisbon trip');
  });

  it('show the console outbox to local browser tests', async () => {
    const email = uniqueEmail('outbox');
    await call('/api/auth/email/start', { json: { email } });
    const body = (await (await call(`/api/dev/outbox?to=${encodeURIComponent(email)}`)).json()) as Json;
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0].text).toMatch(/\b\d{6}\b/);
  });

  it('are off when email is real (a deployed Worker)', async () => {
    const off = await call('/api/dev/signin', { json: { name: 'x' }, env: { EMAIL_TRANSPORT: 'resend' } });
    expect(off.status).toBe(404);
    expect((await call('/api/dev/outbox', { env: { EMAIL_TRANSPORT: 'resend' } })).status).toBe(404);
    const providers = (await (await call('/api/auth/providers', { env: { EMAIL_TRANSPORT: 'resend' } })).json()) as Json;
    expect(providers.demo).toBe(false);
    // And the origin no longer follows the request.
    expect(providers.origin).toBe(testEnv.APP_ORIGIN);
  });
});

describe('comments and activity', () => {
  it('comments are for the people in the expense; only the author can delete one', async () => {
    const [a, b, d] = [await makeUser('Ana'), await makeUser('Ben'), await makeUser('Dee')];
    const group = await newGroup(a, [b]);
    const expense = await addExpense(a, group.id, equal('10', a.id, [a.id, b.id]));
    const comment = await api(b, `/api/expenses/${expense.id}/comments`, { json: { body: 'Thanks!' } });
    expect(comment.status).toBe(201);

    const list = await api(a, `/api/expenses/${expense.id}/comments`);
    expect(list.body.comments).toMatchObject([{ body: 'Thanks!', user: { id: b.id } }]);
    expect((await api(d, `/api/expenses/${expense.id}/comments`)).status).toBe(404);
    expect((await api(a, `/api/comments/${comment.body.id}`, { method: 'DELETE' })).status).toBe(403);
    expect((await api(b, `/api/comments/${comment.body.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await api(a, `/api/expenses/${expense.id}/comments`)).body.comments).toEqual([]);
  });

  it("the feed shows other people's changes as unread, and your own as read", async () => {
    const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
    const group = await newGroup(a, [b]);
    const expense = await addExpense(a, group.id, equal('10', a.id, [a.id, b.id]));

    const feed = (await api(b, '/api/activity')).body;
    const added = feed.items.find((i: Json) => i.kind === 'expense_added');
    expect(added).toMatchObject({ subjectId: expense.id, read: false, actor: { id: a.id } });
    expect(added.data.nets[b.id]).toBe(-500);
    expect(feed.unread).toBeGreaterThanOrEqual(2); // group_created + expense_added

    expect((await api(a, '/api/activity')).body.unread).toBe(0);
    await api(b, '/api/activity/read', { json: {} });
    expect((await api(b, '/api/activity')).body.unread).toBe(0);
  });
});

describe('sync feed', () => {
  it('returns what changed after a cursor, and nothing more', async () => {
    const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
    const group = await newGroup(a, [b]);
    const expense = await addExpense(a, group.id, equal('10', a.id, [a.id, b.id]));

    const first = (await api(b, '/api/sync?since=0')).body;
    expect(first.more).toBe(false);
    expect(first.groups.map((g: Json) => g.id)).toEqual([group.id]);
    expect(first.expenses.map((e: Json) => e.id)).toEqual([expense.id]);
    expect(first.friendsChanged).toBe(true);
    expect(first.cursor).toBeGreaterThan(0);

    const empty = (await api(b, `/api/sync?since=${first.cursor}`)).body;
    expect(empty).toMatchObject({ cursor: first.cursor, expenses: [], groups: [], removedExpenses: [] });

    await api(a, `/api/expenses/${expense.id}`, { method: 'PATCH', json: { version: 1, description: 'Lunch' } });
    const next = (await api(b, `/api/sync?since=${first.cursor}`)).body;
    expect(next.expenses).toMatchObject([{ id: expense.id, description: 'Lunch', version: 2 }]);

    await api(a, `/api/expenses/${expense.id}`, { method: 'DELETE' });
    const afterDelete = (await api(b, `/api/sync?since=${next.cursor}`)).body;
    expect(afterDelete.expenses[0].deletedAt).not.toBeNull();
  });
});

describe('live updates', () => {
  it('needs a websocket upgrade', async () => {
    const a = await makeUser('Ana');
    expect((await api(a, '/api/live')).status).toBe(426);
    expect((await api(null, '/api/live', { headers: { Upgrade: 'websocket' } })).status).toBe(401);
  });

  it('pings an open socket when someone changes a shared expense', async () => {
    const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
    const group = await newGroup(a, [b]);
    const response = await call('/api/live', { token: b.token, headers: { Upgrade: 'websocket' } });
    expect(response.status).toBe(101);
    const socket = response.webSocket!;
    socket.accept();
    const messages: string[] = [];
    socket.addEventListener('message', (event) => messages.push(String(event.data)));

    await addExpense(a, group.id, equal('10', a.id, [a.id, b.id]));
    await vi.waitFor(() => expect(messages).toContain(JSON.stringify({ type: 'changed' })), { timeout: 3000 });
    socket.close();
  });
});
