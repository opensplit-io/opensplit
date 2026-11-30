import { describe, expect, it } from 'vitest';
import { getCategory, guessCategory, matchPerson, parseQuickAdd, paymentLinks, supports } from '../src/index';

const people = [
  { id: 'sam', name: 'Sam Lee' },
  { id: 'ana', name: 'Ana Lopez' },
  { id: 'anabel', name: 'Anabel Price' },
  { id: 'jo', name: 'José Ruiz' },
];

describe('quick add', () => {
  it('reads description, amount and people', () => {
    expect(parseQuickAdd('Dinner 84.20 with Sam and Ana Lopez', people)).toEqual({
      description: 'Dinner',
      amount: '84.20',
      withIds: ['sam', 'ana'],
      payerId: null,
      unknown: [],
      category: 'dining',
    });
  });

  it('reads a payer, a currency sign and a comma decimal', () => {
    const r = parseQuickAdd('Sam paid €30,50 for taxi with José', people);
    expect(r).toMatchObject({ description: 'Taxi', amount: '30.50', payerId: 'sam', withIds: ['jo'], category: 'taxi' });
  });

  it('keeps names it cannot match, and an ambiguous first name stays unknown', () => {
    const r = parseQuickAdd('groceries 12 with Ana, Kim', people);
    expect(r.withIds).toEqual(['ana']);
    expect(r.unknown).toEqual(['Kim']);
    expect(matchPerson('an', people)).toBeNull();
  });

  it('works without an amount or people', () => {
    expect(parseQuickAdd('Movie night', people)).toMatchObject({ description: 'Movie night', amount: null, withIds: [] });
  });
});

describe('categories', () => {
  it('falls back to general and guesses from words', () => {
    expect(getCategory('nope').id).toBe('general');
    expect(guessCategory('Uber to the airport')).toBe('taxi');
    expect(guessCategory('Stuff')).toBe('general');
  });
});

describe('payment links', () => {
  it('builds links only for apps that take the currency', () => {
    const links = paymentLinks({ venmo: '@sam-lee', paypal: 'samlee', monzo: 'sam' }, 2550, 'USD', 'Dinner');
    expect(links.map((l) => l.app)).toEqual(['venmo', 'paypal']);
    expect(links[0]!.webUrl).toBe('https://venmo.com/sam-lee?txn=pay&amount=25.50&note=Dinner');
    expect(links[1]!.webUrl).toBe('https://paypal.me/samlee/25.50USD');
    expect(supports('monzo', 'GBP')).toBe(true);
  });

  it('drops unsafe characters from handles', () => {
    const [link] = paymentLinks({ cashapp: '$sam"><script>' }, 100, 'USD', '');
    expect(link!.webUrl).toBe('https://cash.app/$samscript/1.00');
  });
});
