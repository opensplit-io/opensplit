import { guessCategory } from './categories';

/**
 * One-line quick add: "Dinner 84.20 with Sam and Ana" or
 * "Sam paid 30 for taxi". The apps show the result in the full form before
 * anything is saved, so a wrong guess costs one tap.
 */
export interface QuickAddPerson {
  id: string;
  name: string;
}

export interface QuickAddResult {
  description: string;
  /** Decimal string as typed ("84.20"), or null if no amount was found. */
  amount: string | null;
  /** People named after "with". The viewer is always included by the form. */
  withIds: string[];
  /** Someone named as the payer ("Sam paid ..."); null means "you". */
  payerId: string | null;
  /** Names after "with" that matched nobody. */
  unknown: string[];
  category: string;
}

const AMOUNT = /(?:^|\s)[$€£¥]?\s?(\d+(?:[.,]\d{1,3})?)(?=\s|$)/;

function normalize(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Match a typed name to a person: full name, then first name, then prefix. */
export function matchPerson(word: string, people: readonly QuickAddPerson[]): QuickAddPerson | null {
  const w = normalize(word);
  if (!w) return null;
  const full = people.filter((p) => normalize(p.name) === w);
  if (full.length === 1) return full[0]!;
  const first = people.filter((p) => normalize(p.name).split(/\s+/)[0] === w);
  if (first.length === 1) return first[0]!;
  const prefix = people.filter((p) => normalize(p.name).startsWith(w));
  if (prefix.length === 1) return prefix[0]!;
  return null;
}

export function parseQuickAdd(text: string, people: readonly QuickAddPerson[]): QuickAddResult {
  let rest = ` ${text.trim()} `;
  let payerId: string | null = null;

  // "Sam paid 30 for taxi" / "Sam paid for taxi 30"
  const paid = /^\s*(.+?)\s+paid\s+/i.exec(rest);
  if (paid) {
    const who = paid[1]!.trim();
    if (!/^(i|me)$/i.test(who)) payerId = matchPerson(who, people)?.id ?? null;
    if (payerId || /^(i|me)$/i.test(who)) rest = ` ${rest.slice(paid[0].length)} `;
  }

  let amount: string | null = null;
  const money = AMOUNT.exec(rest);
  if (money) {
    amount = money[1]!.replace(',', '.');
    rest = rest.slice(0, money.index) + ' ' + rest.slice(money.index + money[0].length);
  }

  const withIds: string[] = [];
  const unknown: string[] = [];
  const withMatch = /\s(?:with|w\/)\s+(.+)$/i.exec(rest);
  if (withMatch) {
    rest = rest.slice(0, withMatch.index);
    for (const part of withMatch[1]!.split(/\s*(?:,|&|\band\b|\+)\s*/i)) {
      const name = part.trim();
      if (!name) continue;
      const person = matchPerson(name, people);
      if (person) {
        if (!withIds.includes(person.id)) withIds.push(person.id);
      } else unknown.push(name);
    }
  }

  const description = rest
    .replace(/^\s*for\s+/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cleanDescription = description ? description[0]!.toUpperCase() + description.slice(1) : '';
  return { description: cleanDescription, amount, withIds, payerId, unknown, category: guessCategory(cleanDescription) };
}
