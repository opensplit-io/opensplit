import { and, eq, inArray, isNull } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { normalizeEmail } from '../auth/codes';
import { cleanName, nameFromEmail, parseHandles, type PaymentHandles, type UserRow } from '../auth/users';
import * as schema from '../db/schema';
import { chunks, insertRows, type Stmt } from './batch';
import type { Db } from './db';
import { friendPair } from './access';
import { newId } from './ids';

/** What other people may see about a user. */
export interface PublicUser {
  id: string;
  name: string;
  email: string | null;
  avatarKey: string | null;
  isPlaceholder: boolean;
  /** Where to pay this person (shown to friends for settle up links). */
  paymentHandles: PaymentHandles;
}

export function publicUser(user: UserRow): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    avatarKey: user.avatarKey,
    isPlaceholder: user.isPlaceholder,
    paymentHandles: parseHandles(user.paymentHandles),
  };
}

export async function loadUsers(db: Db, ids: readonly string[]): Promise<Map<string, UserRow>> {
  const unique = [...new Set(ids)];
  const out = new Map<string, UserRow>();
  for (const part of chunks(unique)) {
    const rows = await db.select().from(schema.users).where(inArray(schema.users.id, part)).all();
    for (const row of rows) out.set(row.id, row);
  }
  return out;
}

/** A person to add to a group or as a friend: an existing friend, an email, or just a name. */
export type PersonRef = { userId: string } | { email: string; name?: string | undefined } | { name: string };

export const personRefSchema = z.union([
  z.object({ userId: z.string().min(1).max(64) }),
  z.object({ email: z.string().max(320), name: z.string().max(200).optional() }),
  z.object({ name: z.string().min(1).max(200) }),
]);

export interface ResolvedPerson {
  userId: string;
  /** A placeholder created by this request (insert statement included in `stmts`). */
  created: boolean;
  /** Not signed up yet (new or existing placeholder): gets an invite email when it has an address. */
  isPlaceholder: boolean;
  email: string | null;
  name: string;
}

/**
 * Turn person references into user ids. Unknown emails and bare names become
 * placeholder users, inserted in the returned statements (run them in the same
 * batch as whatever uses the ids). A referenced user id must be a friend of the
 * actor, so nobody can add strangers by guessing ids.
 */
export async function resolvePeople(
  db: Db,
  actorId: string,
  refs: readonly PersonRef[],
): Promise<{ people: ResolvedPerson[]; stmts: Stmt[] }> {
  const now = Date.now();
  const people: ResolvedPerson[] = [];
  const stmts: Stmt[] = [];
  const byEmail = new Map<string, ResolvedPerson>();
  const seen = new Set<string>();

  const push = (person: ResolvedPerson) => {
    if (seen.has(person.userId)) return;
    seen.add(person.userId);
    people.push(person);
  };

  for (const ref of refs) {
    if ('userId' in ref) {
      if (ref.userId === actorId) continue;
      const [a, b] = friendPair(actorId, ref.userId);
      const row = await db
        .select({ user: schema.users })
        .from(schema.friendships)
        .innerJoin(schema.users, eq(schema.users.id, ref.userId))
        .where(and(eq(schema.friendships.userA, a), eq(schema.friendships.userB, b), isNull(schema.friendships.deletedAt)))
        .get();
      if (!row || row.user.deletedAt) throw new HTTPException(400, { message: 'not_a_friend' });
      push({
        userId: row.user.id,
        created: false,
        isPlaceholder: row.user.isPlaceholder,
        email: row.user.email,
        name: row.user.name,
      });
    } else if ('email' in ref) {
      const email = normalizeEmail(ref.email);
      const known = byEmail.get(email);
      if (known) continue;
      const user = await db.select().from(schema.users).where(eq(schema.users.email, email)).get();
      let person: ResolvedPerson;
      if (user && !user.deletedAt) {
        if (user.id === actorId) continue;
        person = { userId: user.id, created: false, isPlaceholder: user.isPlaceholder, email, name: user.name };
      } else if (user) {
        throw new HTTPException(409, { message: 'email_unavailable' });
      } else {
        const id = newId();
        const name = cleanName(ref.name) ?? nameFromEmail(email);
        stmts.push(
          db.insert(schema.users).values({ id, email, name, isPlaceholder: true, createdAt: now, updatedAt: now }),
        );
        person = { userId: id, created: true, isPlaceholder: true, email, name };
      }
      byEmail.set(email, person);
      push(person);
    } else {
      const name = cleanName(ref.name);
      if (!name) throw new HTTPException(400, { message: 'bad_request' });
      const id = newId();
      stmts.push(db.insert(schema.users).values({ id, name, isPlaceholder: true, createdAt: now, updatedAt: now }));
      push({ userId: id, created: true, isPlaceholder: true, email: null, name });
    }
  }
  return { people, stmts };
}

/** Make (or revive) friendships for every pair. */
export function friendshipStmts(db: Db, pairs: readonly [string, string][]): Stmt[] {
  const now = Date.now();
  const rows = new Map<string, { userA: string; userB: string; createdAt: number }>();
  for (const [x, y] of pairs) {
    if (x === y) continue;
    const [userA, userB] = friendPair(x, y);
    rows.set(`${userA}:${userB}`, { userA, userB, createdAt: now });
  }
  return insertRows(db, schema.friendships, [...rows.values()], (q) =>
    q.onConflictDoUpdate({ target: [schema.friendships.userA, schema.friendships.userB], set: { deletedAt: null } }),
  );
}

/** Add (or re-add) members to a group, and make every new member a friend of every current member. */
export async function addMemberStmts(db: Db, groupId: string, userIds: readonly string[]): Promise<Stmt[]> {
  if (userIds.length === 0) return [];
  const now = Date.now();
  const current = await db
    .select({ userId: schema.groupMembers.userId })
    .from(schema.groupMembers)
    .where(and(eq(schema.groupMembers.groupId, groupId), isNull(schema.groupMembers.leftAt)))
    .all();
  const everyone = [...new Set([...current.map((r) => r.userId), ...userIds])];
  const pairs: [string, string][] = [];
  for (const added of userIds) for (const other of everyone) pairs.push([added, other]);
  return [
    ...insertRows(
      db,
      schema.groupMembers,
      userIds.map((userId) => ({ groupId, userId, joinedAt: now, leftAt: null })),
      (q) =>
        q.onConflictDoUpdate({
          target: [schema.groupMembers.groupId, schema.groupMembers.userId],
          set: { leftAt: null, joinedAt: now },
        }),
    ),
    ...friendshipStmts(db, pairs),
  ];
}

/** Current group ids of a user. */
export async function myGroupIds(db: Db, userId: string): Promise<string[]> {
  const rows = await db
    .select({ id: schema.groupMembers.groupId })
    .from(schema.groupMembers)
    .innerJoin(schema.groups, eq(schema.groups.id, schema.groupMembers.groupId))
    .where(and(eq(schema.groupMembers.userId, userId), isNull(schema.groupMembers.leftAt), isNull(schema.groups.deletedAt)))
    .all();
  return rows.map((r) => r.id);
}
