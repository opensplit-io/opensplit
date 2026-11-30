import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enqueue, flushOutbox, isOffline, memoryStore, setOutboxStore } from './outbox';
import { ApiError } from './api';

vi.mock('./query', () => ({ refreshAll: vi.fn(async () => undefined) }));

const store = memoryStore();

function reply(status: number, body: unknown = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(() => setOutboxStore(store));
afterEach(async () => {
  for (const item of await store.all()) await store.remove(item.id);
  vi.restoreAllMocks();
});

describe('outbox', () => {
  it('knows an offline error from a refusal', () => {
    expect(isOffline(new ApiError(0, 'offline'))).toBe(true);
    expect(isOffline(new ApiError(400, 'bad_request'))).toBe(false);
  });

  it('sends queued items in order with their client ids, and stops while offline', async () => {
    await enqueue({ id: 'aaaaaaaaaaaaaaaa1', path: '/api/expenses', body: { description: 'Taxi' }, label: 'Taxi' });
    await enqueue({ id: 'aaaaaaaaaaaaaaaa2', path: '/api/payments', body: { amount: '5.00' }, label: '5.00' });

    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    let result = await flushOutbox();
    expect(result).toMatchObject({ sent: 0, stopped: true });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await store.all()).toHaveLength(2);

    const sent: unknown[] = [];
    fetch.mockImplementation(async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)));
      return reply(201);
    });
    result = await flushOutbox();
    expect(result).toMatchObject({ sent: 2, stopped: false, rejected: [] });
    expect(sent).toEqual([
      { description: 'Taxi', id: 'aaaaaaaaaaaaaaaa1' },
      { amount: '5.00', id: 'aaaaaaaaaaaaaaaa2' },
    ]);
    expect(await store.all()).toHaveLength(0);
  });

  it('drops an item the server refuses for good, and keeps going', async () => {
    await enqueue({ id: 'bbbbbbbbbbbbbbbb1', path: '/api/expenses', body: {}, label: 'Old group' });
    await enqueue({ id: 'bbbbbbbbbbbbbbbb2', path: '/api/expenses', body: {}, label: 'Fine' });
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(reply(404, { error: 'not_found' }))
      .mockResolvedValueOnce(reply(201));
    const result = await flushOutbox();
    expect(result.sent).toBe(1);
    expect(result.rejected.map((r) => [r.item.label, r.code])).toEqual([['Old group', 'not_found']]);
    expect(await store.all()).toHaveLength(0);
  });

  it('keeps an item when the server has a problem, to try again later', async () => {
    await enqueue({ id: 'cccccccccccccccc1', path: '/api/expenses', body: {}, label: 'Later' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(reply(503, { error: 'unavailable' }));
    const result = await flushOutbox();
    expect(result).toMatchObject({ sent: 0, stopped: true });
    expect(await store.all()).toHaveLength(1);
  });
});
