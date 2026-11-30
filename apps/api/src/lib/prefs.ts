import { eq, inArray } from 'drizzle-orm';
import * as schema from '../db/schema';
import { chunks } from './batch';
import type { Db } from './db';

/** Events a user can get email or push for. */
export const NOTIFICATION_EVENTS = [
  'expense_added',
  'expense_updated',
  'comment_added',
  'payment_added',
  'added_to_group',
  'friend_added',
  'reminder',
  'monthly_summary',
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

/** On by default, except these (they can be noisy). */
const OFF_BY_DEFAULT = new Set<NotificationEvent>(['expense_updated', 'monthly_summary']);

export interface Pref {
  event: NotificationEvent;
  email: boolean;
  push: boolean;
}

export function defaultPref(event: NotificationEvent): Pref {
  const on = !OFF_BY_DEFAULT.has(event);
  return { event, email: on, push: on };
}

/** Which feed activity counts as which notification event (null: never notified). */
export function eventForActivity(kind: string): NotificationEvent | null {
  switch (kind) {
    case 'expense_added':
      return 'expense_added';
    case 'expense_updated':
    case 'expense_deleted':
    case 'expense_restored':
      return 'expense_updated';
    case 'comment_added':
      return 'comment_added';
    case 'payment_added':
    case 'payment_updated':
    case 'payment_deleted':
    case 'payment_restored':
      return 'payment_added';
    case 'member_added':
    case 'group_created':
      return 'added_to_group';
    case 'friend_added':
      return 'friend_added';
    default:
      return null;
  }
}

/** Every user's preferences (stored rows over the defaults). */
export async function prefsFor(db: Db, userIds: readonly string[]): Promise<Map<string, Map<NotificationEvent, Pref>>> {
  const out = new Map<string, Map<NotificationEvent, Pref>>();
  for (const id of userIds) out.set(id, new Map(NOTIFICATION_EVENTS.map((e) => [e, defaultPref(e)])));
  for (const part of chunks([...new Set(userIds)])) {
    const rows = await db.select().from(schema.notificationPrefs).where(inArray(schema.notificationPrefs.userId, part)).all();
    for (const row of rows) {
      const event = row.event as NotificationEvent;
      out.get(row.userId)?.set(event, { event, email: row.email, push: row.push });
    }
  }
  return out;
}

export async function prefsOf(db: Db, userId: string): Promise<Pref[]> {
  const rows = await db.select().from(schema.notificationPrefs).where(eq(schema.notificationPrefs.userId, userId)).all();
  const stored = new Map(rows.map((r) => [r.event, r]));
  return NOTIFICATION_EVENTS.map((event) => {
    const row = stored.get(event);
    return row ? { event, email: row.email, push: row.push } : defaultPref(event);
  });
}
