import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { Env } from '../src/env';
import { digestLine, previousMonth, runDigest, runMonthlySummary } from '../src/jobs/digest';
import { runRecurring } from '../src/jobs/recurring';
import { getDb } from '../src/lib/db';
import { consoleOutbox } from '../src/lib/email';
import { call, type CallOptions } from './helpers/http';
import { makeUser, type TestUser } from './helpers/users';

const testEnv = env as unknown as Env;
const db = getDb(testEnv.DB);
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function api(user: TestUser, path: string, options: CallOptions = {}) {
  const response = await call(path, { ...options, token: user.token });
  return { status: response.status, body: (await response.json()) as Json };
}

async function pair() {
  const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
  const group = (await api(a, '/api/groups', { json: { name: 'Flat', members: [{ email: b.email }] } })).body;
  return { a, b, group };
}

describe('recurring expenses', () => {
  it('copies each due date once, and stops when the source is deleted', async () => {
    const { a, b, group } = await pair();
    const rent = (
      await api(a, '/api/expenses', {
        json: {
          groupId: group.id,
          description: 'Rent',
          date: '2026-01-31',
          repeat: 'monthly',
          input: { currency: 'USD', total: '1000.00', payers: [{ user: a.id, amount: '1000.00' }], split: { kind: 'equal', participants: [a.id, b.id] } },
        },
      })
    ).body;

    const first = await runRecurring(db, testEnv, '2026-04-15');
    expect(first.created).toBeGreaterThanOrEqual(2);
    const listed = (await api(a, `/api/groups/${group.id}/expenses?limit=50`)).body.expenses.filter((e: Json) => e.description === 'Rent');
    // Jan 31 (source), Feb 28 (clamped), Mar 31.
    expect(listed.map((e: Json) => e.date).sort()).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
    expect(listed.filter((e: Json) => e.repeat === 'once')).toHaveLength(2);

    // Running again the same day makes nothing new.
    await runRecurring(db, testEnv, '2026-04-15');
    expect((await api(a, `/api/groups/${group.id}/expenses?limit=50`)).body.expenses.filter((e: Json) => e.description === 'Rent')).toHaveLength(3);

    // Balances count the copies: Ben owes 3 x 500.
    const ben = (await api(a, `/api/groups/${group.id}`)).body.members.find((m: Json) => m.id === b.id);
    expect(ben.balance).toEqual([{ currency: 'USD', amount: -150000 }]);

    await api(a, `/api/expenses/${rent.id}`, { method: 'DELETE' });
    await runRecurring(db, testEnv, '2026-06-15');
    expect((await api(a, `/api/groups/${group.id}/expenses?limit=50`)).body.expenses.filter((e: Json) => e.description === 'Rent')).toHaveLength(2);
  });
});

describe('digest email', () => {
  it('sends one email with what others did, honours settings, and never twice', async () => {
    const { a, b, group } = await pair();
    await api(a, '/api/expenses', {
      json: {
        groupId: group.id,
        description: 'Groceries',
        date: '2026-11-20',
        input: { currency: 'USD', total: '30.00', payers: [{ user: a.id, amount: '30.00' }], split: { kind: 'equal', participants: [a.id, b.id] } },
      },
    });
    const before = consoleOutbox.length;
    await runDigest(db, testEnv, 'https://opensplit.io', Date.now() + 1000);
    const mine = consoleOutbox.slice(before).filter((m) => m.to === b.email);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.text).toContain('Ana added "Groceries" in "Flat": you owe 15.00 USD');
    expect(mine[0]!.html).toContain('https://opensplit.io/activity');
    // Ana did it herself: nothing for her.
    expect(consoleOutbox.slice(before).filter((m) => m.to === a.email)).toHaveLength(0);

    // Not again on the same day.
    const again = consoleOutbox.length;
    await runDigest(db, testEnv, 'https://opensplit.io', Date.now() + 2000);
    expect(consoleOutbox.slice(again).filter((m) => m.to === b.email)).toHaveLength(0);
  });

  it('skips events a person turned off', async () => {
    const { a, b, group } = await pair();
    await api(b, '/api/me/notifications', { method: 'PUT', json: { prefs: [{ event: 'expense_added', email: false, push: true }] } });
    await api(a, '/api/expenses', {
      json: {
        groupId: group.id,
        description: 'Taxi',
        date: '2026-11-20',
        input: { currency: 'USD', total: '20.00', payers: [{ user: a.id, amount: '20.00' }], split: { kind: 'equal', participants: [a.id, b.id] } },
      },
    });
    const before = consoleOutbox.length;
    await runDigest(db, testEnv, 'https://opensplit.io', Date.now() + 1000);
    // Ben still hears that he was added to the group (on by default), but not about the taxi.
    const forBen = consoleOutbox.slice(before).filter((m) => m.to === b.email);
    expect(forBen).toHaveLength(1);
    expect(forBen[0]!.text).toContain('added you to "Flat"');
    expect(forBen[0]!.text).not.toContain('Taxi');
  });

  it('escapes names in the HTML part', () => {
    const line = digestLine(
      { kind: 'expense_added', actorId: 'x', groupId: null, data: { description: '<b>Pizza</b>', currency: 'USD', nets: { me: 500 } } },
      'me',
      new Map([['x', 'Sam']]),
      new Map(),
    );
    expect(line).toEqual({ text: 'Sam added "<b>Pizza</b>": you get back 5.00 USD', tone: 'owed' });
  });
});

describe('monthly summary', () => {
  it('works out last month', () => {
    expect(previousMonth('2026-03-01')).toEqual({ key: '2026-02', from: '2026-02-01', to: '2026-02-28' });
    expect(previousMonth('2026-01-01')).toEqual({ key: '2025-12', from: '2025-12-01', to: '2025-12-31' });
  });

  it('goes only to people who turned it on, once per month', async () => {
    const { a, b, group } = await pair();
    await api(a, '/api/me/notifications', { method: 'PUT', json: { prefs: [{ event: 'monthly_summary', email: true, push: false }] } });
    await api(a, '/api/expenses', {
      json: {
        groupId: group.id,
        description: 'Dinner',
        date: '2026-10-12',
        category: 'dining',
        input: { currency: 'USD', total: '80.00', payers: [{ user: a.id, amount: '80.00' }], split: { kind: 'equal', participants: [a.id, b.id] } },
      },
    });
    const before = consoleOutbox.length;
    await runMonthlySummary(db, testEnv, 'https://opensplit.io', '2026-11-01');
    const sent = consoleOutbox.slice(before);
    const forAna = sent.filter((m) => m.to === a.email);
    expect(forAna).toHaveLength(1);
    expect(forAna[0]!.text).toContain('Your share of 1 expenses: 40.00 USD (you paid 80.00 USD).');
    expect(forAna[0]!.text).toContain('Dining out: 40.00 USD');
    expect(sent.filter((m) => m.to === b.email)).toHaveLength(0);

    const again = consoleOutbox.length;
    await runMonthlySummary(db, testEnv, 'https://opensplit.io', '2026-11-01');
    expect(consoleOutbox.slice(again).filter((m) => m.to === a.email)).toHaveLength(0);
  });
});
