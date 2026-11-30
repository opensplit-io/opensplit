import { netBalances } from '@opensplit/core';
import { and, asc, eq, isNull } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Db } from './db';
import { amountsFor, groupDebts, groupEntries } from './ledger';
import { loadUsers, publicUser } from './people';

export type GroupRow = typeof schema.groups.$inferSelect;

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
