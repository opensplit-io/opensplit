import { describe, expect, it } from 'vitest';
import { call, type CallOptions } from './helpers/http';
import { makeUser, type TestUser } from './helpers/users';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function api(user: TestUser, path: string, options: CallOptions = {}) {
  const response = await call(path, { ...options, token: user.token });
  return { status: response.status, body: (await response.json()) as Json };
}

async function setup() {
  const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
  const group = (await api(a, '/api/groups', { json: { name: 'Flat', members: [{ email: b.email }] } })).body;
  const add = async (description: string, total: string, category: string, date: string, notes?: string) =>
    (
      await api(a, '/api/expenses', {
        json: {
          groupId: group.id,
          description,
          date,
          category,
          ...(notes ? { notes } : {}),
          input: { currency: 'USD', total, payers: [{ user: a.id, amount: total }], split: { kind: 'equal', participants: [a.id, b.id] } },
        },
      })
    ).body;
  return { a, b, group, add };
}

describe('search', () => {
  it('finds expenses by description, notes and comments, and escapes LIKE wildcards', async () => {
    const { a, b, add } = await setup();
    const rent = await add('Rent November', '1000.00', 'rent', '2026-11-01');
    await add('Pizza night', '30.00', 'dining', '2026-11-02', 'with the 50% coupon');
    const wifi = await add('Internet', '40.00', 'internet', '2026-11-03');
    await api(b, `/api/expenses/${wifi.id}/comments`, { json: { body: 'Router password is on the box' } });

    const find = async (q: string) => (await api(a, `/api/expenses?q=${encodeURIComponent(q)}`)).body.expenses.map((e: Json) => e.description);
    expect(await find('rent')).toEqual(['Rent November']);
    expect(await find('coupon')).toEqual(['Pizza night']);
    expect(await find('router')).toEqual(['Internet']);
    expect(await find('50%')).toEqual(['Pizza night']);
    expect(await find('%')).toEqual(['Pizza night']);
    expect(await find('_')).toEqual([]);
    expect(rent.id).toBeTruthy();

    // Someone outside the group finds nothing.
    const outsider = await makeUser('Dee');
    expect((await api(outsider, '/api/expenses?q=rent')).body.expenses).toEqual([]);
  });
});

describe('charts', () => {
  it('sums the viewer share by category and month, and leaves payments out', async () => {
    const { a, b, group, add } = await setup();
    await add('Rent', '1000.00', 'rent', '2026-10-01');
    await add('Rent', '1000.00', 'rent', '2026-11-01');
    await add('Pizza', '30.00', 'dining', '2026-11-05');
    await api(b, '/api/payments', { json: { groupId: group.id, from: b.id, to: a.id, amount: '100.00', currency: 'USD', date: '2026-11-06' } });

    const all = (await api(a, '/api/stats')).body.currencies;
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ currency: 'USD', share: 101500, paid: 203000, count: 3 });
    expect(all[0].byCategory).toEqual([
      { key: 'rent', amount: 100000 },
      { key: 'dining', amount: 1500 },
    ]);
    expect(all[0].byMonth).toEqual([
      { key: '2026-10', amount: 50000 },
      { key: '2026-11', amount: 51500 },
    ]);
    expect(all[0].byGroup).toEqual([{ groupId: group.id, amount: 101500 }]);

    const november = (await api(a, '/api/stats?from=2026-11-01&to=2026-11-30')).body.currencies[0];
    expect(november.share).toBe(51500);
    expect((await api(a, '/api/stats?from=nope')).status).toBe(400);
  });
});

describe('default split', () => {
  it('is stored on the group and returned with it', async () => {
    const { a, b, group } = await setup();
    const split = { kind: 'percent', values: { [a.id]: '60', [b.id]: '40' } };
    const patched = await api(a, `/api/groups/${group.id}`, { method: 'PATCH', json: { defaultSplit: split } });
    expect(patched.body.defaultSplit).toEqual(split);
    expect((await api(b, `/api/groups/${group.id}`)).body.defaultSplit).toEqual(split);
    const cleared = await api(a, `/api/groups/${group.id}`, { method: 'PATCH', json: { defaultSplit: null } });
    expect(cleared.body.defaultSplit).toBeNull();
    expect((await api(a, `/api/groups/${group.id}`, { method: 'PATCH', json: { defaultSplit: { kind: 'exact' } } })).status).toBe(400);
  });
});
