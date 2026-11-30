import { useMemo } from 'react';
import { useFriends, useGroup, useGroups, useMe } from '../lib/query';
import type { User } from '../lib/types';

/**
 * The people an expense can include: the group's members for a group expense,
 * or the viewer and their friends for a non-group expense.
 */
export function useCandidates(groupId: string | null): { people: User[]; loading: boolean } {
  const me = useMe().data;
  const friends = useFriends();
  const group = useGroup(groupId ?? '');
  const groupQuery = groupId ? group : null;
  return useMemo(() => {
    if (!me) return { people: [], loading: true };
    const self: User = { id: me.id, name: me.name, email: me.email, avatarKey: me.avatarKey, isPlaceholder: false, paymentHandles: me.paymentHandles };
    if (groupId) {
      if (!groupQuery?.data) return { people: [self], loading: true };
      const members = groupQuery.data.members.filter((m) => m.id !== me.id);
      return { people: [self, ...members], loading: false };
    }
    const list = (friends.data ?? []).filter((f) => f.isFriend);
    return { people: [self, ...list], loading: friends.isPending };
  }, [me, groupId, groupQuery?.data, friends.data, friends.isPending]);
}

/** Group id -> name for everything the viewer is in. */
export function useGroupNames(): Map<string, string> {
  const groups = useGroups().data;
  return useMemo(() => new Map((groups ?? []).map((g) => [g.id, g.name])), [groups]);
}

/** "You" for the viewer, the first name otherwise. */
export function shortName(user: Pick<User, 'id' | 'name'> | undefined, meId: string, you = 'You'): string {
  if (!user) return '?';
  if (user.id === meId) return you;
  return user.name.split(/\s+/)[0] ?? user.name;
}
