import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanAmountText, interpretScan } from '../src/ai/receipt';
import { costMicros } from '../src/ai/provider';
import { call, type CallOptions } from './helpers/http';
import { makeUser, type TestUser } from './helpers/users';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A server with an operator key, so Pro members can scan. The key is fake; fetch is mocked. */
const AI_ENV = { AI_API_KEY: 'sk-ant-test-operator-key-000000', AI_PROVIDER: 'anthropic' as const };

async function api(user: TestUser, path: string, options: CallOptions = {}) {
  const response = await call(path, { ...options, token: user.token, env: { ...AI_ENV, ...options.env } });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as Json };
}

async function upload(user: TestUser, id: string) {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  return api(user, `/api/receipts/${id}/image`, { method: 'PUT', body: png, headers: { 'Content-Type': 'image/png' } });
}

/** Mock the Anthropic API: each call returns the next answer and is recorded. */
function mockAnthropic(answers: unknown[]) {
  const calls: { model: string; body: Json }[] = [];
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url !== 'https://api.anthropic.com/v1/messages') throw new Error(`unexpected fetch ${url}`);
    const body = JSON.parse(String(init?.body)) as Json;
    calls.push({ model: body.model, body });
    const answer = answers[Math.min(calls.length - 1, answers.length - 1)];
    return Response.json({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: JSON.stringify(answer) }],
      usage: { input_tokens: 1500, output_tokens: 400 },
    });
  });
  return { calls, spy };
}

const DINNER = {
  is_receipt: true,
  merchant: 'Taberna do Bairro',
  date: '2026-11-28',
  currency: 'EUR',
  items: [
    { name: 'Bacalhau', quantity: 1, amount: '18,50' },
    { name: 'Polvo', quantity: 1, amount: '22.00' },
    { name: 'Vinho verde', quantity: 3, amount: '15.00' },
  ],
  extras: [{ kind: 'tip', label: 'Gratuity', amount: '5.55' }],
  total: '61.05',
};

async function setup() {
  const [a, b, c] = [await makeUser('Ana'), await makeUser('Ben'), await makeUser('Cy')];
  const group = (await api(a, '/api/groups', { json: { name: 'Lisbon', members: [{ email: b.email }, { email: c.email }] } })).body;
  return { a, b, c, group };
}

async function grantPro(user: TestUser) {
  expect((await api(user, '/api/dev/pro', { json: { on: true } })).status).toBe(200);
}

afterEach(() => vi.restoreAllMocks());

describe('reading amounts', () => {
  it('handles decimal commas, thousands and 0- and 3-decimal currencies', () => {
    expect(cleanAmountText('18,50', 2)).toBe('18.50');
    expect(cleanAmountText('€ 1.234,50', 2)).toBe('1234.50');
    expect(cleanAmountText('$1,234.50', 2)).toBe('1234.50');
    expect(cleanAmountText('1,200', 2)).toBe('1200');
    expect(cleanAmountText('1.200', 0)).toBe('1200');
    expect(cleanAmountText('1,250', 3)).toBe('1.250');
    expect(cleanAmountText('-5.00', 2)).toBe('5.00');
    expect(cleanAmountText('n/a', 2)).toBeNull();
  });

  it('turns a model answer into exact money and checks it adds up', () => {
    const scan = interpretScan(DINNER, 'USD');
    expect(scan.currency).toBe('EUR');
    expect(scan.items.map((i) => i.amount)).toEqual([1850, 2200, 1500]);
    expect(scan.extras).toEqual([{ kind: 'tip', amount: '5.55' }]);
    expect(scan.total).toBe(6105);
    expect(scan.difference).toBe(0);
    expect(interpretScan({ ...DINNER, total: '60.00', currency: 'XYZ' }, 'USD')).toMatchObject({ currency: 'USD', difference: 105 });
  });

  it('prices calls per model', () => {
    expect(costMicros('claude-sonnet-5-5', 1500, 400)).toBe(7000);
    expect(costMicros('claude-opus-5-5', 1500, 400)).toBe(14000);
    expect(costMicros('some-unknown-model', 1500, 400)).toBe(0);
  });
});

describe('receipt split', () => {
  it('is free without AI: type items, claim, share, split the rest, save as an itemized expense', async () => {
    const { a, b, c, group } = await setup();
    const created = await api(a, '/api/receipts', { json: { groupId: group.id } });
    expect(created.status).toBe(201);
    let r = created.body;
    expect(r.people.map((p: Json) => p.id).sort()).toEqual([a.id, b.id, c.id].sort());

    r = (
      await api(a, `/api/receipts/${r.id}`, {
        method: 'PATCH',
        json: {
          version: r.version,
          currency: 'USD',
          merchant: 'Pizza Place',
          items: [
            { name: 'Margherita', amount: '14.00' },
            { name: 'Diavola', amount: '16.00' },
            { name: 'Salad', amount: '9.00' },
          ],
          extras: [{ kind: 'tax', percent: '10' }],
        },
      })
    ).body;
    expect(r.status).toBe('claiming');
    expect(r.subtotal).toBe(3900);
    expect(r.grandTotal).toBe(4290);
    const [margherita, diavola, salad] = r.items;

    // Everyone claims on their own phone; Ben and Cy share the diavola; Ana paints the salad for Cy.
    await api(a, `/api/receipts/${r.id}/claims`, { method: 'PUT', json: { itemId: margherita.id, weight: '1' } });
    await api(b, `/api/receipts/${r.id}/claims`, { method: 'PUT', json: { itemId: diavola.id, weight: '1' } });
    await api(c, `/api/receipts/${r.id}/claims`, { method: 'PUT', json: { itemId: diavola.id, weight: '1' } });
    r = (await api(a, `/api/receipts/${r.id}/claims`, { method: 'PUT', json: { itemId: salad.id, userId: c.id, weight: '1' } })).body;
    expect(r.unclaimed).toBe(0);
    expect(r.exact).toBe(true);
    const share = (id: string) => r.shares.find((s: Json) => s.userId === id).total;
    expect(share(a.id)).toBe(1540); // 14.00 + 10%
    expect(share(b.id)).toBe(880); // 8.00 + 10%
    expect(share(c.id)).toBe(1870); // 8.00 + 9.00 + 10%
    expect(share(a.id) + share(b.id) + share(c.id)).toBe(4290);

    // Saving before everything is claimed is refused; here all is claimed.
    const saved = await api(a, `/api/receipts/${r.id}/save`, { json: { version: r.version } });
    expect(saved.status).toBe(201);
    const expense = (await api(b, `/api/expenses/${saved.body.expenseId}`)).body;
    expect(expense).toMatchObject({ description: 'Pizza Place', total: 4290, currency: 'USD' });
    expect(expense.shares.find((s: Json) => s.userId === b.id).owed).toBe(880);
    expect((await api(a, `/api/receipts/${r.id}`)).body.status).toBe('saved');
    // A saved receipt cannot change.
    expect((await api(a, `/api/receipts/${r.id}/claims`, { method: 'PUT', json: { itemId: salad.id, weight: null } })).status).toBe(409);
  });

  it('split the rest evenly, and refuses to save with unclaimed items', async () => {
    const { a, group } = await setup();
    let r = (await api(a, '/api/receipts', { json: { groupId: group.id, currency: 'USD' } })).body;
    r = (await api(a, `/api/receipts/${r.id}`, { method: 'PATCH', json: { version: r.version, items: [{ name: 'Nachos', amount: '12.00' }, { name: 'Wings', amount: '9.00' }] } })).body;
    await api(a, `/api/receipts/${r.id}/claims`, { method: 'PUT', json: { itemId: r.items[1].id, weight: '1' } });
    r = (await api(a, `/api/receipts/${r.id}`)).body;
    expect((await api(a, `/api/receipts/${r.id}/save`, { json: { version: r.version } })).body.error).toBe('unassigned_items');
    r = (await api(a, `/api/receipts/${r.id}/split-rest`, { json: {} })).body;
    expect(r.unclaimed).toBe(0);
    expect(r.items[0].claims).toHaveLength(3);
    expect(r.items[1].claims).toHaveLength(1);
  });

  it('keeps outsiders out', async () => {
    const { a, group } = await setup();
    const r = (await api(a, '/api/receipts', { json: { groupId: group.id } })).body;
    const outsider = await makeUser('Eve');
    expect((await api(outsider, `/api/receipts/${r.id}`)).status).toBe(404);
    expect((await api(outsider, `/api/receipts/${r.id}/claims`, { method: 'PUT', json: { itemId: 'x'.repeat(10), weight: '1' } })).status).toBe(404);
    expect((await api(outsider, '/api/receipts', { json: { groupId: group.id } })).status).toBe(404);
  });

  it('stores and serves the photo, and checks its type and size', async () => {
    const { a, b, group } = await setup();
    const r = (await api(a, '/api/receipts', { json: { groupId: group.id } })).body;
    expect((await upload(a, r.id)).body.hasImage).toBe(true);
    const image = await call(`/api/receipts/${r.id}/image`, { token: b.token });
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/png');
    const text = await api(a, `/api/receipts/${r.id}/image`, { method: 'PUT', body: 'hello', headers: { 'Content-Type': 'text/plain' } });
    expect(text.status).toBe(415);
  });
});

describe('AI scanning and Pro', () => {
  it('needs Pro (or a sponsor, or an own key)', async () => {
    const { a, group } = await setup();
    const r = (await api(a, '/api/receipts', { json: { groupId: group.id } })).body;
    await upload(a, r.id);
    const { calls } = mockAnthropic([DINNER]);
    const denied = await api(a, `/api/receipts/${r.id}/scan`, { json: {} });
    expect(denied.status).toBe(402);
    expect(denied.body.error).toBe('pro_required');
    expect(calls).toHaveLength(0);
    // A server with no AI key at all says so.
    expect((await api(a, `/api/receipts/${r.id}/scan`, { json: {}, env: { AI_API_KEY: undefined } })).body.error).toBe('needs_key');
  });

  it('reads the photo with Sonnet and fills in the items (Pro)', async () => {
    const { a, group } = await setup();
    await grantPro(a);
    const r = (await api(a, '/api/receipts', { json: { groupId: group.id } })).body;
    await upload(a, r.id);
    const { calls } = mockAnthropic([DINNER]);
    const scanned = await api(a, `/api/receipts/${r.id}/scan`, { json: {} });
    expect(scanned.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.model).toBe('claude-sonnet-5-5');
    expect(calls[0]!.body.output_config.format.type).toBe('json_schema');
    expect(calls[0]!.body.messages[0].content[0].type).toBe('image');
    expect(scanned.body).toMatchObject({ currency: 'EUR', merchant: 'Taberna do Bairro', receiptDate: '2026-11-28', reconciled: true, grandTotal: 6105 });
    expect(scanned.body.items.map((i: Json) => i.amount)).toEqual([1850, 2200, 1500]);

    const status = (await api(a, '/api/ai/status')).body;
    expect(status).toMatchObject({ pro: true, used: 1 });
    expect(status.spentMicros).toBe(7000);
  });

  it('retries with Opus when the lines do not add up, and keeps the closer answer', async () => {
    const { a, group } = await setup();
    await grantPro(a);
    const r = (await api(a, '/api/receipts', { json: { groupId: group.id } })).body;
    await upload(a, r.id);
    const wrong = { ...DINNER, items: DINNER.items.slice(0, 2) };
    const { calls } = mockAnthropic([wrong, DINNER]);
    const scanned = (await api(a, `/api/receipts/${r.id}/scan`, { json: {} })).body;
    expect(calls.map((c) => c.model)).toEqual(['claude-sonnet-5-5', 'claude-opus-5-5']);
    expect(scanned.items).toHaveLength(3);
    expect(scanned.reconciled).toBe(true);
    // The retry does not count against the quota.
    expect((await api(a, '/api/ai/status')).body.used).toBe(1);
  });

  it('one Pro member unlocks scanning for the group, charged to them', async () => {
    const { a, b, group } = await setup();
    await grantPro(a);
    const r = (await api(b, '/api/receipts', { json: { groupId: group.id } })).body;
    await upload(b, r.id);
    expect((await api(b, `/api/ai/status?groupId=${group.id}`)).body.availability).toEqual({ available: true, reason: null, via: 'sponsor' });
    mockAnthropic([DINNER]);
    expect((await api(b, `/api/receipts/${r.id}/scan`, { json: {} })).status).toBe(200);
    expect((await api(a, '/api/ai/status')).body.used).toBe(1);
    expect((await api(b, '/api/ai/status')).body.used).toBe(0);

    // Ana stops sharing: Ben cannot scan in this group any more.
    await api(a, `/api/ai/sponsor/${group.id}`, { method: 'PUT', json: { enabled: false } });
    expect((await api(b, `/api/ai/status?groupId=${group.id}`)).body.availability.reason).toBe('pro_required');
  });

  it('stops at the monthly quota', async () => {
    const { a, group } = await setup();
    await grantPro(a);
    const r = (await api(a, '/api/receipts', { json: { groupId: group.id } })).body;
    await upload(a, r.id);
    mockAnthropic([DINNER]);
    const env = { PRO_MONTHLY_SCANS: '1' };
    expect((await api(a, `/api/receipts/${r.id}/scan`, { json: {}, env })).status).toBe(200);
    const second = await api(a, `/api/receipts/${r.id}/scan`, { json: {}, env });
    expect(second.status).toBe(429);
    expect(second.body.error).toBe('scan_quota');
  });

  it('an own key works without Pro and is never returned', async () => {
    const { a, group } = await setup();
    const { calls } = mockAnthropic([{ ok: true }, DINNER]);
    const key = 'sk-ant-my-own-secret-key-123456789';
    const saved = await api(a, '/api/ai/key', { method: 'PUT', json: { provider: 'anthropic', apiKey: key } });
    expect(saved.status).toBe(200);
    expect(saved.body.hint).toBe('sk-ant…6789');
    const status = (await api(a, '/api/ai/status')).body;
    expect(JSON.stringify(status)).not.toContain(key);
    expect(status.availability.via).toBe('own');

    const r = (await api(a, '/api/receipts', { json: { groupId: group.id } })).body;
    await upload(a, r.id);
    expect((await api(a, `/api/receipts/${r.id}/scan`, { json: {} })).status).toBe(200);
    // Both calls (the key check and the scan) went out with the user's own key.
    expect(calls).toHaveLength(2);
    expect((await api(a, '/api/ai/status')).body.used).toBe(0);
  });

  it('assign in words fills claims for the lines mentioned', async () => {
    const { a, b, c, group } = await setup();
    await grantPro(a);
    let r = (await api(a, '/api/receipts', { json: { groupId: group.id, currency: 'USD' } })).body;
    r = (
      await api(a, `/api/receipts/${r.id}`, {
        method: 'PATCH',
        json: { version: r.version, items: [{ name: 'Nachos', amount: '12.00' }, { name: 'Burger', amount: '15.00' }, { name: 'Beer', amount: '7.00' }] },
      })
    ).body;
    const people: string[] = r.people.map((p: Json) => p.id);
    const n = (id: string) => people.indexOf(id) + 1;
    const { calls } = mockAnthropic([
      {
        assignments: [
          { line: 1, people: [n(a.id), n(b.id)] },
          { line: 2, people: [n(c.id)] },
          { line: 9, people: [1] },
        ],
      },
    ]);
    const done = (await api(a, `/api/receipts/${r.id}/assign`, { json: { text: 'Ben and I shared the nachos, Cy had the burger' } })).body;
    expect(calls[0]!.body.messages[0].content[0].text).toContain('(the speaker)');
    expect(done.assigned).toBe(2);
    expect(done.items[0].claims.map((x: Json) => x.userId).sort()).toEqual([a.id, b.id].sort());
    expect(done.items[1].claims.map((x: Json) => x.userId)).toEqual([c.id]);
    expect(done.items[2].claims).toEqual([]);
  });
});
