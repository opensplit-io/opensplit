import { netBalances } from '@opensplit/core';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import * as schema from '../db/schema';
import type { Db } from './db';
import { amountsFor, groupDebts, groupEntries } from './ledger';
import { loadUsers, publicUser } from './people';

export type GroupRow = typeof schema.groups.$inferSelect;

/**
 * A group's default split for new expenses: for example "rent is 60/40" in a
 * couple, or "Sam counts as 2 shares" on a trip. People not listed get the
 * neutral value (equal: in; percent: 0; shares: 1).
 */
export const defaultSplitSchema = z.object({
  kind: z.enum(['equal', 'percent', 'shares']),
  values: z.record(z.string().max(64), z.string().max(20)).default({}),
});
export type DefaultSplit = z.infer<typeof defaultSplitSchema>;

export function parseDefaultSplit(raw: string | null): DefaultSplit | null {
  if (!raw) return null;
  const parsed = defaultSplitSchema.safeParse(JSON.parse(raw));
  return parsed.success ? parsed.data : null;
}

export async function loadGroup(db: Db, id: string): Promise<GroupRow | null> {
  return (await db.select().from(schema.groups).where(eq(schema.groups.id, id)).get()) ?? null;
}

/**
 * A group as the apps show it: settings, current members with their balance,
 * people who left but still have a balance, and who pays whom (simplified or
 * expense by expense, by the group's setting).
 */
export async function groupPayload(db: Db, group: GroupRow) {
  const members = await db
    .select({ user: schema.users })
    .from(schema.groupMembers)
    .innerJoin(schema.users, eq(schema.users.id, schema.groupMembers.userId))
    .where(and(eq(schema.groupMembers.groupId, group.id), isNull(schema.groupMembers.leftAt)))
    .orderBy(asc(schema.groupMembers.joinedAt), asc(schema.users.name))
    .all();
  const entries = await groupEntries(db, group.id);
  const balances = netBalances(entries);
  const memberIds = new Set(members.map((m) => m.user.id));
  const formerIds = [...new Set(balances.map((b) => b.user))].filter((id) => !memberIds.has(id));
  const former = await loadUsers(db, formerIds);

  return {
    id: group.id,
    name: group.name,
    type: group.type,
    simplifyDebts: group.simplifyDebts,
    whiteboard: group.whiteboard,
    coverKey: group.coverKey,
    defaultCurrency: group.defaultCurrency,
    defaultSplit: parseDefaultSplit(group.defaultSplit),
    createdBy: group.createdBy,
    version: group.version,
    createdAt: group.createdAt,
    updatedAt: group.updatedAt,
    deletedAt: group.deletedAt,
    members: members.map(({ user }) => ({ ...publicUser(user), balance: amountsFor(balances, user.id) })),
    formerMembers: [...former.values()].map((user) => ({ ...publicUser(user), balance: amountsFor(balances, user.id) })),
    debts: groupDebts(entries, group.simplifyDebts),
  };
}
