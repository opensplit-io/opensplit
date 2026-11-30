import { and, eq, isNull } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import * as schema from '../db/schema';
import type { Db } from '../lib/db';
import { newId } from '../lib/ids';
import { cleanName, nameFromEmail } from './users';

export interface VerifiedIdentity {
  provider: 'apple' | 'google';
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

/**
 * Find or create the user for a verified Apple or Google identity.
 *
 * 1. A known identity signs in its user.
 * 2. `linkUserId` (a signed-in user linking a provider) attaches the identity.
 * 3. A verified email that matches a placeholder claims the placeholder.
 * 4. A verified email that matches a real user links to that user, unless the
 *    user turned on "recovery only with Apple or Google" (then 409).
 * 5. Otherwise a new user is created.
 */
export async function resolveIdentity(
  db: Db,
  identity: VerifiedIdentity,
  linkUserId: string | null = null,
): Promise<string> {
  const now = Date.now();
  const name = cleanName(identity.name);
  const known = await db
    .select({ userId: schema.identities.userId })
    .from(schema.identities)
    .innerJoin(schema.users, eq(schema.users.id, schema.identities.userId))
    .where(
      and(
        eq(schema.identities.provider, identity.provider),
        eq(schema.identities.subject, identity.subject),
        isNull(schema.users.deletedAt),
      ),
    )
    .get();
  if (known) {
    if (linkUserId && known.userId !== linkUserId) throw new HTTPException(409, { message: 'identity_in_use' });
    return known.userId;
  }

  const addIdentity = (userId: string) =>
    db.insert(schema.identities).values({
      id: newId(),
      userId,
      provider: identity.provider,
      subject: identity.subject,
      email: identity.email,
      createdAt: now,
    });

  if (linkUserId) {
    await addIdentity(linkUserId);
    return linkUserId;
  }

  const email = identity.email && identity.emailVerified ? identity.email.toLowerCase() : null;
  if (email) {
    const existing = await db.select().from(schema.users).where(eq(schema.users.email, email)).get();
    if (existing && !existing.deletedAt) {
      if (existing.isPlaceholder) {
        await db.batch([
          db
            .update(schema.users)
            .set({
              isPlaceholder: false,
              emailVerified: true,
              ...(name ? { name } : {}),
              updatedAt: now,
            })
            .where(eq(schema.users.id, existing.id)),
          addIdentity(existing.id),
        ]);
        return existing.id;
      }
      if (existing.emailRecoveryDisabled) throw new HTTPException(409, { message: 'link_required' });
      await addIdentity(existing.id);
      return existing.id;
    }
  }

  const userId = newId();
  await db.batch([
    db.insert(schema.users).values({
      id: userId,
      // An unverified address is not stored as the account email.
      email,
      emailVerified: email !== null,
      name: name ?? nameFromEmail(identity.email),
      createdAt: now,
      updatedAt: now,
    }),
    addIdentity(userId),
  ]);
  return userId;
}
