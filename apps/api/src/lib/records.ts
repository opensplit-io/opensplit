import { and, eq, isNull, or } from 'drizzle-orm';
import type { Context } from 'hono';
import type { AppEnv } from '../app-env';
import * as schema from '../db/schema';
import type { Env } from '../env';
import { insertRows, type Stmt } from './batch';
import type { Db } from './db';
import { newId } from './ids';

/**
 * Every write records:
 * - `changes` rows, so clients can pull "everything after seq N" (sync), and
 * - an `activities` row with its recipients (the activity feed),
 * then pings the live rooms so open clients refresh in about a second.
 */

export type Scope = { type: 'group' | 'user'; id: string };

function dedupe(scopes: Scope[]): Scope[] {
  const seen = new Set<string>();
  return scopes.filter((s) => {
    const key = `${s.type}:${s.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** A group's writes go to the group scope; a non-group write goes to each person's own scope. */
export function scopesFor(groupId: string | null, users: readonly string[]): Scope[] {
  return groupId ? [{ type: 'group', id: groupId }] : users.map((id) => ({ type: 'user' as const, id }));
}

export function changeStmts(
  db: Db,
  scopes: Scope[],
  entity: string,
  entityId: string,
  op: 'upsert' | 'delete' = 'upsert',
): Stmt[] {
  const now = Date.now();
  return insertRows(
    db,
    schema.changes,
    dedupe(scopes).map((s) => ({ scopeType: s.type, scopeId: s.id, entity, entityId, op, createdAt: now })),
  );
}

export interface ActivityInput {
  kind: string;
  actorId: string;
  groupId: string | null;
  subjectId?: string | null;
  data?: unknown;
  recipients: readonly string[];
}

/** The actor's own copy is marked read, so your own actions are never "unread". */
export function activityStmts(db: Db, input: ActivityInput): Stmt[] {
  const id = newId();
  const now = Date.now();
  const recipients = [...new Set([...input.recipients, input.actorId])];
  return [
    db.insert(schema.activities).values({
      id,
      groupId: input.groupId,
      actorId: input.actorId,
      kind: input.kind,
      subjectId: input.subjectId ?? null,
      data: input.data === undefined ? null : JSON.stringify(input.data),
      createdAt: now,
    }),
    ...insertRows(
      db,
      schema.activityRecipients,
      recipients.map((userId) => ({ activityId: id, userId, readAt: userId === input.actorId ? now : null })),
    ),
  ];
}

export async function groupMemberIds(db: Db, groupId: string): Promise<string[]> {
  const rows = await db
    .select({ userId: schema.groupMembers.userId })
    .from(schema.groupMembers)
    .where(and(eq(schema.groupMembers.groupId, groupId), isNull(schema.groupMembers.leftAt)))
    .all();
  return rows.map((r) => r.userId);
}

export async function friendIds(db: Db, userId: string): Promise<string[]> {
  const rows = await db
    .select({ a: schema.friendships.userA, b: schema.friendships.userB })
    .from(schema.friendships)
    .where(
      and(
        or(eq(schema.friendships.userA, userId), eq(schema.friendships.userB, userId)),
        isNull(schema.friendships.deletedAt),
      ),
    )
    .all();
  return rows.map((r) => (r.a === userId ? r.b : r.a));
}

/**
 * Ping the live room of every affected user (best effort: a failed ping never
 * fails the write). Each signed-in client keeps one socket open to its own
 * user room, so one ping per person reaches every device they use.
 */
export function notify(c: Context<AppEnv>, userIds: readonly string[]): void {
  const work = pingUsers(c.env, userIds);
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    void work;
  }
}

/** The same ping without a request (scheduled jobs). */
export async function pingUsers(env: Env, userIds: readonly string[]): Promise<void> {
  const namespace = env.LIVE;
  if (!namespace) return;
  await Promise.all(
    [...new Set(userIds)].map(async (id) => {
      try {
        await namespace.getByName(`user:${id}`).notify({ type: 'changed' });
      } catch {
        // The client also pulls /api/sync on focus, so a missed ping only delays an update.
      }
    }),
  );
}
