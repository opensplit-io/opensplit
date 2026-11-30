import { and, eq, isNull, or } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { HTTPException } from 'hono/http-exception';
import * as schema from '../db/schema';

type Db = DrizzleD1Database<typeof schema>;

/**
 * The one shared access check. Every route that reads or writes group or
 * friendship data calls one of these first. A non-member gets 404, not 403,
 * so the API does not reveal whether a group or expense exists.
 */
export async function requireGroupMember(db: Db, groupId: string, userId: string): Promise<void> {
  const row = await db
    .select({ userId: schema.groupMembers.userId })
    .from(schema.groupMembers)
    .innerJoin(schema.groups, eq(schema.groups.id, schema.groupMembers.groupId))
    .where(
      and(
        eq(schema.groupMembers.groupId, groupId),
        eq(schema.groupMembers.userId, userId),
        isNull(schema.groupMembers.leftAt),
        isNull(schema.groups.deletedAt),
      ),
    )
    .get();
  if (!row) throw new HTTPException(404, { message: 'not_found' });
}

/** Ordered pair key for the friendships table (user_a < user_b). */
export function friendPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

export async function areFriends(db: Db, a: string, b: string): Promise<boolean> {
  const [userA, userB] = friendPair(a, b);
  const row = await db
    .select({ a: schema.friendships.userA })
    .from(schema.friendships)
    .where(
      and(eq(schema.friendships.userA, userA), eq(schema.friendships.userB, userB), isNull(schema.friendships.deletedAt)),
    )
    .get();
  return row !== undefined;
}

/**
 * Access to one expense: a group expense needs group membership; a non-group
 * expense needs the user to be one of its people (a share row).
 */
export async function requireExpenseAccess(db: Db, expenseId: string, userId: string): Promise<typeof schema.expenses.$inferSelect> {
  const expense = await db.select().from(schema.expenses).where(eq(schema.expenses.id, expenseId)).get();
  if (!expense) throw new HTTPException(404, { message: 'not_found' });
  if (expense.groupId) {
    await requireGroupMember(db, expense.groupId, userId);
    return expense;
  }
  const share = await db
    .select({ userId: schema.expenseShares.userId })
    .from(schema.expenseShares)
    .where(and(eq(schema.expenseShares.expenseId, expenseId), eq(schema.expenseShares.userId, userId)))
    .get();
  if (!share) throw new HTTPException(404, { message: 'not_found' });
  return expense;
}

export { or };
