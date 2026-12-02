import { describe, expect, it } from 'vitest';
import { defaultDir, filterCustomers, sortCustomers } from './admin-sort';
import type { AdminCustomer } from './types';

function row(id: string, overrides: Partial<AdminCustomer> = {}): AdminCustomer {
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    createdAt: 0,
    topUps: 0,
    refunds: 0,
    paidCents: 0,
    topUpCredits: 0,
    freePacks: 0,
    freeCredits: 0,
    creditsUsed: 0,
    aiCalls: 0,
    aiCostMicros: 0,
    balance: 0,
    lastTopUpAt: null,
    ...overrides,
  };
}

const ids = (rows: AdminCustomer[]) => rows.map((r) => r.id);

describe('sortCustomers', () => {
  it('sorts numbers both ways', () => {
    const rows = [row('a', { balance: 5 }), row('b', { balance: -2 }), row('c', { balance: 40 })];
    expect(ids(sortCustomers(rows, 'balance', 'desc'))).toEqual(['c', 'a', 'b']);
    expect(ids(sortCustomers(rows, 'balance', 'asc'))).toEqual(['b', 'a', 'c']);
  });

  it('sorts names without regard to case, and falls back to the email', () => {
    const rows = [row('1', { name: 'bob' }), row('2', { name: 'Ann' }), row('3', { name: '', email: 'carl@x.io' })];
    expect(ids(sortCustomers(rows, 'name', 'asc'))).toEqual(['2', '1', '3']);
  });

  it('keeps the original order for ties', () => {
    const rows = [row('a', { topUps: 1 }), row('b', { topUps: 1 }), row('c', { topUps: 2 })];
    expect(ids(sortCustomers(rows, 'topUps', 'desc'))).toEqual(['c', 'a', 'b']);
    expect(ids(sortCustomers(rows, 'topUps', 'asc'))).toEqual(['a', 'b', 'c']);
  });

  it('puts customers with no top-up last, either way', () => {
    const rows = [row('none'), row('old', { lastTopUpAt: 1 }), row('new', { lastTopUpAt: 2 })];
    expect(ids(sortCustomers(rows, 'lastTopUpAt', 'desc'))).toEqual(['new', 'old', 'none']);
    expect(ids(sortCustomers(rows, 'lastTopUpAt', 'asc'))).toEqual(['old', 'new', 'none']);
  });

  it('does not change the input', () => {
    const rows = [row('a', { balance: 1 }), row('b', { balance: 2 })];
    sortCustomers(rows, 'balance', 'desc');
    expect(ids(rows)).toEqual(['a', 'b']);
  });

  it('starts names A to Z and numbers biggest first', () => {
    expect(defaultDir('name')).toBe('asc');
    expect(defaultDir('paidCents')).toBe('desc');
  });
});

describe('filterCustomers', () => {
  it('matches name or email, ignoring case', () => {
    const rows = [row('a', { name: 'Ana Lima' }), row('b', { name: 'Bo', email: 'ANA@corp.io' }), row('c', { name: 'Cy' })];
    expect(ids(filterCustomers(rows, ' ana '))).toEqual(['a', 'b']);
    expect(ids(filterCustomers(rows, ''))).toEqual(['a', 'b', 'c']);
  });
});
