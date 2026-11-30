import { formatAmount, getCategory, isCurrency } from '@opensplit/core';
import { and, eq, gt, inArray, isNull, lt, ne } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Env } from '../env';
import { chunks } from '../lib/batch';
import type { Db } from '../lib/db';
import { emailTransport, type EmailMessage } from '../lib/email';
import { renderEmail } from '../lib/email-layout';
import { summarize } from '../lib/ledger';
import { loadUsers } from '../lib/people';
import { eventForActivity, prefsFor } from '../lib/prefs';
import { spendingStats } from '../lib/stats';

/**
 * Email. OpenSplit does not send one email per expense: Resend's free plan
 * allows 100 emails a day, and a busy group would burn that in an hour. A
 * daily digest per person lists what happened that they have not seen yet,
 * filtered by their notification settings.
 */

const DAY = 24 * 60 * 60 * 1000;
const MAX_LINES = 20;

function amountText(minor: number, currency: string): string {
  return isCurrency(currency) ? `${formatAmount(Math.abs(minor), currency)} ${currency}` : String(Math.abs(minor));
}

interface DigestActivity {
  kind: string;
  actorId: string;
  groupId: string | null;
  data: Record<string, unknown> | null;
}

/** One line for an email, from the person's side ("you owe 10.00 USD"). */
export function digestLine(a: DigestActivity, me: string, names: Map<string, string>, groups: Map<string, string>): { text: string; tone?: 'owed' | 'owe' } {
  const actor = a.actorId === me ? 'You' : (names.get(a.actorId) ?? 'Someone');
  const data = a.data ?? {};
  const where = a.groupId && groups.get(a.groupId) ? ` in "${groups.get(a.groupId)}"` : '';
  const what = typeof data.description === 'string' ? `"${data.description}"` : 'an expense';
  const nets = (data.nets ?? {}) as Record<string, number>;
  const net = nets[me];
  const currency = typeof data.currency === 'string' ? data.currency : '';
  const tail = typeof net === 'number' && net !== 0 && currency ? (net > 0 ? `: you get back ${amountText(net, currency)}` : `: you owe ${amountText(net, currency)}`) : '';
  const tone = typeof net === 'number' && net !== 0 ? (net > 0 ? ('owed' as const) : ('owe' as const)) : undefined;
  const line = (text: string) => (tone ? { text, tone } : { text });
  switch (a.kind) {
    case 'expense_added':
      return line(`${actor} added ${what}${where}${tail}`);
    case 'expense_updated':
      return line(`${actor} changed ${what}${where}${tail}`);
    case 'expense_deleted':
      return { text: `${actor} deleted ${what}${where}` };
    case 'expense_restored':
      return line(`${actor} restored ${what}${where}${tail}`);
    case 'payment_added':
      return line(`${actor} recorded a payment of ${amountText(Number(data.total ?? 0), currency)}${where}`);
    case 'comment_added':
      return { text: `${actor} commented on ${what}: "${String(data.comment ?? '').slice(0, 120)}"` };
    case 'member_added':
    case 'group_created':
      return { text: `${actor} added you to "${String(data.name ?? groups.get(a.groupId ?? '') ?? 'a group')}"` };
    case 'friend_added':
      return { text: `${actor} added you as a friend` };
    default:
      return { text: `${actor} made a change${where}` };
  }
}

export interface DigestResult {
  users: number;
  sent: number;
}

/** The daily digest: for each person with a verified email, the unread activity since their last digest. */
export async function runDigest(db: Db, env: Env, origin: string, now = Date.now()): Promise<DigestResult> {
  // People with unread activity from others since their last digest (or the last day).
  const candidates = await db
    .selectDistinct({ userId: schema.activityRecipients.userId })
    .from(schema.activityRecipients)
    .innerJoin(schema.activities, eq(schema.activities.id, schema.activityRecipients.activityId))
    .where(and(isNull(schema.activityRecipients.readAt), gt(schema.activities.createdAt, now - 2 * DAY), ne(schema.activities.actorId, schema.activityRecipients.userId)))
    .all();
  const users = await loadUsers(
    db,
    candidates.map((c) => c.userId),
  );
  const eligible = [...users.values()].filter((u) => u.email && u.emailVerified && !u.isPlaceholder && !u.deletedAt && (u.digestSentAt ?? 0) < now - DAY + 60 * 60 * 1000);
  if (eligible.length === 0) return { users: 0, sent: 0 };
  const prefs = await prefsFor(
    db,
    eligible.map((u) => u.id),
  );
  const transport = emailTransport(env);
  let sent = 0;

  for (const user of eligible) {
    const since = Math.max(user.digestSentAt ?? 0, now - DAY);
    const rows = await db
      .select({ activity: schema.activities })
      .from(schema.activityRecipients)
      .innerJoin(schema.activities, eq(schema.activities.id, schema.activityRecipients.activityId))
      .where(
        and(
          eq(schema.activityRecipients.userId, user.id),
          isNull(schema.activityRecipients.readAt),
          gt(schema.activities.createdAt, since),
          lt(schema.activities.createdAt, now + 1),
          ne(schema.activities.actorId, user.id),
        ),
      )
      .all();
    const wanted = rows
      .map((r) => r.activity)
      .filter((a) => {
        const event = eventForActivity(a.kind);
        return event !== null && prefs.get(user.id)?.get(event)?.email !== false;
      })
      .sort((a, b) => a.createdAt - b.createdAt);
    if (wanted.length === 0) continue;

    const names = new Map([...(await loadUsers(db, wanted.map((a) => a.actorId))).values()].map((u) => [u.id, u.name]));
    const groupIds = [...new Set(wanted.map((a) => a.groupId).filter((g): g is string => g !== null))];
    const groups = new Map<string, string>();
    for (const part of chunks(groupIds)) {
      for (const g of await db.select({ id: schema.groups.id, name: schema.groups.name }).from(schema.groups).where(inArray(schema.groups.id, part)).all()) groups.set(g.id, g.name);
    }
    const lines = wanted.slice(0, MAX_LINES).map((a) => digestLine({ ...a, data: a.data ? (JSON.parse(a.data) as Record<string, unknown>) : null }, user.id, names, groups));
    if (wanted.length > MAX_LINES) lines.push({ text: `…and ${wanted.length - MAX_LINES} more.` });
    const body = renderEmail({
      title: wanted.length === 1 ? 'One update on OpenSplit' : `${wanted.length} updates on OpenSplit`,
      lines: [{ text: `Hi ${user.name.split(' ')[0]}, here is what happened since you last looked:` }, ...lines],
      button: { label: 'Open OpenSplit', url: `${origin}/activity` },
    });
    const message: EmailMessage = { to: user.email!, subject: lines.length === 1 ? lines[0]!.text.slice(0, 90) : `${wanted.length} updates on OpenSplit`, ...body };
    try {
      await transport.send(message);
      sent += 1;
    } catch (error) {
      console.error('digest_failed', error instanceof Error ? error.message : 'unknown');
      continue;
    }
    await db.update(schema.users).set({ digestSentAt: now }).where(eq(schema.users.id, user.id)).run();
  }
  return { users: eligible.length, sent };
}

/** The month before `today` as "YYYY-MM", with its first and last day. */
export function previousMonth(today: string): { key: string; from: string; to: string } {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const year = m === 1 ? y - 1 : y;
  const month = m === 1 ? 12 : m - 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const key = `${year}-${String(month).padStart(2, '0')}`;
  return { key, from: `${key}-01`, to: `${key}-${String(last).padStart(2, '0')}` };
}

/**
 * Monthly summary (off by default; people turn it on in settings): what they
 * spent last month by category, and where their balances stand.
 */
export async function runMonthlySummary(db: Db, env: Env, origin: string, today: string): Promise<DigestResult> {
  const month = previousMonth(today);
  const wantIt = await db
    .select({ userId: schema.notificationPrefs.userId })
    .from(schema.notificationPrefs)
    .where(and(eq(schema.notificationPrefs.event, 'monthly_summary'), eq(schema.notificationPrefs.email, true)))
    .all();
  const users = [...(await loadUsers(db, wantIt.map((r) => r.userId))).values()].filter(
    (u) => u.email && u.emailVerified && !u.isPlaceholder && !u.deletedAt && u.summarySentFor !== month.key,
  );
  const transport = emailTransport(env);
  let sent = 0;
  for (const user of users) {
    const [stats, summary] = await Promise.all([spendingStats(db, user.id, { from: month.from, to: month.to }), summarize(db, user.id)]);
    const lines: { text: string; tone?: 'owed' | 'owe' | 'muted' }[] = [];
    if (stats.length === 0) lines.push({ text: 'You had no shared expenses last month.', tone: 'muted' });
    for (const s of stats) {
      lines.push({ text: `Your share of ${s.count} expenses: ${amountText(s.share, s.currency)} (you paid ${amountText(s.paid, s.currency)}).` });
      for (const c of s.byCategory.slice(0, 5)) lines.push({ text: `  ${getCategory(c.key).label}: ${amountText(c.amount, s.currency)}`, tone: 'muted' });
    }
    for (const t of summary.totals) {
      if (t.net > 0) lines.push({ text: `Overall you are owed ${amountText(t.net, t.currency)}.`, tone: 'owed' });
      else if (t.net < 0) lines.push({ text: `Overall you owe ${amountText(t.net, t.currency)}.`, tone: 'owe' });
    }
    const body = renderEmail({ title: `Your ${month.key} on OpenSplit`, lines, button: { label: 'See your charts', url: `${origin}/charts` } });
    try {
      await transport.send({ to: user.email!, subject: `Your ${month.key} on OpenSplit`, ...body });
      sent += 1;
      await db.update(schema.users).set({ summarySentFor: month.key }).where(eq(schema.users.id, user.id)).run();
    } catch (error) {
      console.error('summary_failed', error instanceof Error ? error.message : 'unknown');
    }
  }
  return { users: users.length, sent };
}
