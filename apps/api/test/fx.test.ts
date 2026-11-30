import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { getDb } from '../src/lib/db';
import { getRate, refreshRates } from '../src/lib/fx';
import { call, type CallOptions } from './helpers/http';
import { makeUser, type TestUser } from './helpers/users';

const db = getDb((env as unknown as { DB: D1Database }).DB);
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function feed(rows: { date: string; quote: string; rate: number }[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    expect(url).toBe('https://api.frankfurter.dev/v2/rates?base=EUR');
    return Response.json(rows.map((r) => ({ ...r, base: 'EUR' })));
  }) as typeof fetch;
}

async function api(user: TestUser, path: string, options: CallOptions = {}) {
  const response = await call(path, { ...options, token: user.token });
  return { status: response.status, body: (await response.json()) as Json };
}

describe('exchange rates', () => {
  it('stores the feed, crosses pairs and picks the newest rate on or before a day', async () => {
    const stored = await refreshRates(
      db,
      feed([
        { date: '2026-11-27', quote: 'USD', rate: 1.05 },
        { date: '2026-11-27', quote: 'GBP', rate: 0.8 },
        { date: '2026-11-27', quote: 'JPY', rate: 160 },
        { date: '2026-11-27', quote: 'bad', rate: 2 },
        { date: '2026-11-27', quote: 'XXX', rate: 0 },
      ]),
    );
    expect(stored).toBe(3);
    await refreshRates(db, feed([{ date: '2026-11-30', quote: 'USD', rate: 1.1 }]));

    expect((await getRate(db, 'EUR', 'USD', '2026-11-30'))!.rate).toBe('1.1');
    expect((await getRate(db, 'EUR', 'USD', '2026-11-28'))!.rate).toBe('1.05');
    expect(await getRate(db, 'EUR', 'USD', '2026-11-01')).toBeNull();
    const cross = (await getRate(db, 'USD', 'GBP', '2026-11-30'))!;
    expect(cross.rate).toBe('0.727272727273');
    expect(cross.date).toBe('2026-11-27');

    // Same day again replaces the rate.
    await refreshRates(db, feed([{ date: '2026-11-30', quote: 'USD', rate: 1.2 }]));
    expect((await getRate(db, 'EUR', 'USD', '2026-11-30'))!.rate).toBe('1.2');
  });

  it('serves a rate and converts the dashboard total when there are several currencies', async () => {
    const [a, b] = [await makeUser('Ana'), await makeUser('Ben')];
    const today = new Date().toISOString().slice(0, 10);
    await refreshRates(db, feed([{ date: today, quote: 'USD', rate: 2 }]));

    const rate = await api(a, '/api/fx/rate?from=EUR&to=usd');
    expect(rate.body).toMatchObject({ from: 'EUR', to: 'USD', rate: '2' });
    expect((await api(a, '/api/fx/rate?from=EUR&to=ZZZ')).status).toBe(400);

    await api(a, '/api/friends', { json: { people: [{ email: b.email }] } });
    for (const [currency, total] of [
      ['USD', '20.00'],
      ['EUR', '10.00'],
    ] as const) {
      const r = await api(a, '/api/expenses', {
        json: {
          description: 'Lunch',
          date: today,
          input: { currency, total, payers: [{ user: a.id, amount: total }], split: { kind: 'equal', participants: [a.id, b.id] } },
        },
      });
      expect(r.status).toBe(201);
    }
    const balances = await api(a, '/api/balances');
    // Ben owes $10 and €5; at 1 EUR = 2 USD that is $20 in Ana's default (USD).
    expect(balances.body.converted).toMatchObject({ currency: 'USD', owed: 2000, owe: 0, net: 2000 });
  });
});
