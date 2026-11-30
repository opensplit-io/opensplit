import { occurrencesBetween, type ExpenseInput, type Repeat } from '@opensplit/core';
import { and, eq, isNull, ne } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Env } from '../env';
import { runBatch, type Stmt } from '../lib/batch';
import type { Db } from '../lib/db';
import { activityData, compute, ledgerStmts } from '../lib/expenses';
import { newId } from '../lib/ids';
import { activityStmts, changeStmts, groupMemberIds, pingUsers, scopesFor } from '../lib/records';

/** At most this many copies of one expense per run, so an old start date cannot flood a ledger. */
const MAX_COPIES_PER_RUN = 12;
const MAX_SOURCES_PER_RUN = 500;

export interface RecurringResult {
  sources: number;
  created: number;
}

/**
 * Repeating expenses. The expense the user saved is the first occurrence;
 * each later occurrence that is due (on or before `today`) becomes its own
 * expense, a copy with repeat "once" and repeatSourceId pointing back. The
 * source remembers the last date it was copied for, so a run never makes the
 * same copy twice. Deleting the source stops the repeats.
 */
export async function runRecurring(db: Db, env: Env, today: string): Promise<RecurringResult> {
  const sources = await db
    .select()
    .from(schema.expenses)
    .where(and(ne(schema.expenses.repeat, 'once'), isNull(schema.expenses.deletedAt), isNull(schema.expenses.repeatSourceId), eq(schema.expenses.isPayment, false)))
    .limit(MAX_SOURCES_PER_RUN)
    .all();

  let created = 0;
  const touched = new Set<string>();
  for (const source of sources) {
    if (source.groupId) {
      const group = await db.select({ deletedAt: schema.groups.deletedAt }).from(schema.groups).where(eq(schema.groups.id, source.groupId)).get();
      if (!group || group.deletedAt) continue;
    }
    const after = source.repeatLastDate ?? source.date;
    const due = occurrencesBetween(source.date, source.repeat as Repeat, after, today).slice(0, MAX_COPIES_PER_RUN);
    if (due.length === 0) continue;

    const input = JSON.parse(source.input) as ExpenseInput;
    const result = compute(input);
    const people = result.lines.map((l) => l.user);
    const recipients = source.groupId ? [...new Set([...(await groupMemberIds(db, source.groupId)), ...people])] : people;
    const now = Date.now();
    const stmts: Stmt[] = [];
    for (const date of due) {
      const id = newId();
      stmts.push(
        db.insert(schema.expenses).values({
          id,
          groupId: source.groupId,
          description: source.description,
          currency: source.currency,
          total: result.total,
          date,
          category: source.category,
          notes: source.notes,
          isPayment: false,
          splitKind: source.splitKind,
          input: source.input,
          repeat: 'once',
          repeatSourceId: source.id,
          createdBy: source.createdBy,
          createdAt: now,
          updatedAt: now,
        }),
        ...ledgerStmts(db, id, result.lines, input),
        ...changeStmts(db, scopesFor(source.groupId, people), 'expense', id),
        ...activityStmts(db, {
          kind: 'expense_added',
          actorId: source.createdBy,
          groupId: source.groupId,
          subjectId: id,
          data: { ...activityData({ ...source, total: result.total }, result.lines), repeated: true },
          recipients,
        }),
      );
    }
    stmts.push(db.update(schema.expenses).set({ repeatLastDate: due.at(-1)! }).where(eq(schema.expenses.id, source.id)));
    await runBatch(db, stmts);
    created += due.length;
    for (const id of recipients) touched.add(id);
  }
  await pingUsers(env, [...touched]);
  return { sources: sources.length, created };
}
