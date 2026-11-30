import { MoneyError } from './errors';

/** Splitwise's repeat options. */
export type Repeat = 'once' | 'weekly' | 'fortnightly' | 'monthly' | 'yearly';

/** A calendar day as "YYYY-MM-DD". No time zone: the day the user picked. */
export type CalendarDate = string;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

interface Ymd {
  y: number;
  m: number; // 1-12
  d: number; // 1-31
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function parseDate(text: CalendarDate): Ymd {
  const match = DATE_RE.exec(text);
  if (!match) throw new MoneyError('bad_date', text);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) throw new MoneyError('bad_date', text);
  return { y, m, d };
}

export function formatDate({ y, m, d }: Ymd): CalendarDate {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function addDays(date: Ymd, days: number): Ymd {
  const t = new Date(Date.UTC(date.y, date.m - 1, date.d + days));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/**
 * The n-th occurrence of a repeating expense (n = 0 is the start date).
 *
 * Monthly and yearly repeats stay anchored to the start day and clamp to the
 * last day of shorter months: a repeat that starts on Jan 31 falls on Feb 28
 * (or 29), then Mar 31 again, never drifting to the 28th.
 */
export function occurrence(start: CalendarDate, repeat: Repeat, n: number): CalendarDate {
  if (!Number.isInteger(n) || n < 0) throw new MoneyError('bad_date', `occurrence ${n}`);
  const s = parseDate(start);
  if (n === 0) return formatDate(s);
  switch (repeat) {
    case 'once':
      throw new MoneyError('bad_date', 'a one-time expense has no next date');
    case 'weekly':
      return formatDate(addDays(s, 7 * n));
    case 'fortnightly':
      return formatDate(addDays(s, 14 * n));
    case 'monthly': {
      const index = s.m - 1 + n;
      const y = s.y + Math.floor(index / 12);
      const m = (index % 12) + 1;
      return formatDate({ y, m, d: Math.min(s.d, daysInMonth(y, m)) });
    }
    case 'yearly': {
      const y = s.y + n;
      return formatDate({ y, m: s.m, d: Math.min(s.d, daysInMonth(y, s.m)) });
    }
  }
}

/**
 * All occurrences after `after` (exclusive) up to and including `until`.
 * The recurring-expense cron uses this to create the expenses that are due.
 * `limit` guards against a runaway loop when a start date is far in the past.
 */
export function occurrencesBetween(
  start: CalendarDate,
  repeat: Repeat,
  after: CalendarDate,
  until: CalendarDate,
  limit = 1000,
): CalendarDate[] {
  parseDate(after);
  parseDate(until);
  const out: CalendarDate[] = [];
  if (repeat === 'once') {
    if (start > after && start <= until) out.push(start);
    return out;
  }
  for (let n = 0; n < limit; n++) {
    const date = occurrence(start, repeat, n);
    if (date > until) break;
    if (date > after) out.push(date);
  }
  return out;
}
