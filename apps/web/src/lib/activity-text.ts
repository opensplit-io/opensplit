import { money } from './format';
import type { ActivityItem } from './types';

export interface ActivityLine {
  /** "You added "Dinner" in Lisbon trip." */
  text: string;
  /** "You get back $6.66" / "You owe $3.33" */
  detail?: { text: string; tone: 'owed' | 'owe' | 'neutral' };
}

/**
 * One feed line in plain words. `names` maps user ids to names; `groups` maps
 * group ids to names. The viewer is "You".
 */
export function activityText(
  item: ActivityItem,
  me: string,
  names: Map<string, string>,
  groups: Map<string, string>,
): ActivityLine {
  const actor = item.actor?.id === me ? 'You' : (item.actor?.name ?? 'Someone');
  const who = (id: string | undefined) => (id === me ? 'you' : (id && names.get(id)) || 'someone');
  const data = item.data ?? {};
  const group = item.groupId ? groups.get(item.groupId) ?? data.name : null;
  const inGroup = group ? ` in "${group}"` : '';
  const quoted = data.description ? `"${data.description}"` : 'an expense';

  const net: number | undefined = data.nets?.[me];
  const detail = (): ActivityLine['detail'] => {
    if (typeof net !== 'number' || !data.currency) return undefined;
    if (net > 0) return { text: `You get back ${money(net, data.currency)}`, tone: 'owed' };
    if (net < 0) return { text: `You owe ${money(-net, data.currency)}`, tone: 'owe' };
    return { text: 'You do not owe anything', tone: 'neutral' };
  };

  switch (item.kind) {
    case 'expense_added':
      return { text: `${actor} added ${quoted}${inGroup}.`, detail: detail() };
    case 'expense_updated':
      return { text: `${actor} updated ${quoted}${inGroup}.`, detail: detail() };
    case 'expense_deleted':
      return { text: `${actor} deleted ${quoted}${inGroup}.` };
    case 'expense_restored':
      return { text: `${actor} restored ${quoted}${inGroup}.`, detail: detail() };
    case 'payment_added':
    case 'payment_updated':
    case 'payment_deleted':
    case 'payment_restored': {
      const verb = { payment_added: 'recorded', payment_updated: 'updated', payment_deleted: 'deleted', payment_restored: 'restored' }[
        item.kind
      ];
      const amount = data.currency ? money(Math.abs(data.total ?? 0), data.currency) : '';
      const from = data.from === me ? 'You' : who(data.from);
      const fromText = from === 'you' ? 'You' : from[0]!.toUpperCase() + from.slice(1);
      return {
        text: `${actor} ${verb} a payment: ${fromText} paid ${who(data.to)} ${amount}${inGroup}.`,
        detail: item.kind === 'payment_deleted' ? undefined : detail(),
      };
    }
    case 'comment_added':
      return { text: `${actor} commented on ${quoted}: "${data.comment ?? ''}"` };
    case 'group_created':
      return { text: `${actor} created the group "${group ?? data.name ?? ''}".` };
    case 'group_updated': {
      if (data.simplifyDebts === true) return { text: `${actor} turned on "simplify debts"${inGroup}.` };
      if (data.simplifyDebts === false) return { text: `${actor} turned off "simplify debts"${inGroup}.` };
      if (data.name) return { text: `${actor} renamed the group to "${data.name}".` };
      if (Array.isArray(data.fields) && data.fields.includes('whiteboard')) return { text: `${actor} updated the whiteboard${inGroup}.` };
      return { text: `${actor} updated the settings${inGroup}.` };
    }
    case 'group_deleted':
      return { text: `${actor} deleted the group "${group ?? data.name ?? ''}".` };
    case 'group_restored':
      return { text: `${actor} restored the group "${group ?? data.name ?? ''}".` };
    case 'member_added': {
      const list = (data.members ?? []).map((m: { id: string; name: string }) => (m.id === me ? 'you' : m.name)).join(', ');
      return { text: `${actor} added ${list}${inGroup}.` };
    }
    case 'member_removed':
      return { text: `${actor} removed ${who(item.subjectId ?? undefined)}${inGroup}.` };
    case 'member_left':
      return { text: `${actor} left${inGroup}.` };
    case 'member_joined':
      return { text: `${actor} joined${inGroup} with an invite link.` };
    case 'friend_added': {
      const list = (data.friends ?? []).map((f: { id: string; name: string }) => (f.id === me ? 'you' : f.name)).join(', ');
      return { text: `${actor} added ${list} as a friend.` };
    }
    case 'reminder_sent':
      return { text: `${actor} sent ${who(item.subjectId ?? undefined)} a reminder to settle up.` };
    default:
      return { text: `${actor} made a change${inGroup}.` };
  }
}
