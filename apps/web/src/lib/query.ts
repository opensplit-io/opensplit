import { QueryClient, useQuery } from '@tanstack/react-query';
import { api, ApiError } from './api';
import type {
  ActivityItem,
  AdminCustomers,
  AiStatus,
  Balances,
  Receipt,
  Comment,
  Expense,
  Friend,
  Group,
  GroupSummary,
  HistoryEntry,
  Billing,
  Me,
  Providers,
  User,
} from './types';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      // A 4xx will not get better by asking again.
      retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
    },
  },
});

/** After any write: refetch what is on screen. The data is small, so this is simpler than fine-grained keys. */
export function refreshAll(): Promise<void> {
  return queryClient.invalidateQueries();
}

export const useProviders = () =>
  useQuery({ queryKey: ['providers'], queryFn: () => api<Providers>('/api/auth/providers'), staleTime: Infinity });

export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/api/me'), retry: false });

export const useBalances = () => useQuery({ queryKey: ['balances'], queryFn: () => api<Balances>('/api/balances') });

export const useGroups = () =>
  useQuery({
    queryKey: ['groups'],
    queryFn: async () => (await api<{ groups: GroupSummary[] }>('/api/groups')).groups,
  });

/** One group. An empty id means "no group" and asks the server nothing. */
export const useGroup = (id: string) =>
  useQuery({ queryKey: ['group', id], queryFn: () => api<Group>(`/api/groups/${encodeURIComponent(id)}`), enabled: id !== '' });

export const useGroupExpenses = (id: string, deleted = false) =>
  useQuery({
    queryKey: ['expenses', id, deleted],
    queryFn: async () =>
      (await api<{ expenses: Expense[] }>(`/api/groups/${encodeURIComponent(id)}/expenses?limit=200${deleted ? '&deleted=1' : ''}`))
        .expenses,
  });

/** Every expense the viewer can see; with `q`, only those whose description, notes or comments match. */
export const useAllExpenses = (q = '') =>
  useQuery({
    queryKey: ['expenses', 'all', q],
    queryFn: async () =>
      (await api<{ expenses: Expense[] }>(`/api/expenses?limit=200${q ? `&q=${encodeURIComponent(q)}` : ''}`)).expenses,
    placeholderData: (previous) => previous,
  });

export const useFriends = () =>
  useQuery({ queryKey: ['friends'], queryFn: async () => (await api<{ friends: Friend[] }>('/api/friends')).friends });

export interface FriendDetail {
  friend: User;
  balance: { currency: string; amount: number }[];
  groups: { groupId: string | null; currency: string; amount: number }[];
  expenses: Expense[];
}

export const useFriend = (id: string) =>
  useQuery({
    queryKey: ['friend', id],
    queryFn: () => api<FriendDetail>(`/api/friends/${encodeURIComponent(id)}?limit=200`),
  });

export const useExpense = (id: string | null) =>
  useQuery({
    queryKey: ['expense', id],
    queryFn: () => api<Expense>(`/api/expenses/${encodeURIComponent(id!)}`),
    enabled: id !== null,
  });

export const useComments = (id: string) =>
  useQuery({
    queryKey: ['comments', id],
    queryFn: async () => (await api<{ comments: Comment[] }>(`/api/expenses/${encodeURIComponent(id)}/comments`)).comments,
  });

export const useHistory = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: ['history', id],
    queryFn: async () => (await api<{ history: HistoryEntry[] }>(`/api/expenses/${encodeURIComponent(id)}/history`)).history,
    enabled,
  });

export const useReceipt = (id: string) =>
  useQuery({ queryKey: ['receipt', id], queryFn: () => api<Receipt>(`/api/receipts/${encodeURIComponent(id)}`) });

/** Open (unsaved) receipts, for one group or all of the user's. */
export const useOpenReceipts = (groupId: string | null) =>
  useQuery({
    queryKey: ['receipts', groupId],
    queryFn: async () => (await api<{ receipts: Receipt[] }>(`/api/receipts${groupId ? `?groupId=${encodeURIComponent(groupId)}` : ''}`)).receipts,
  });

/** Receipt credits and whether AI can be used in this group (or outside groups). */
export const useAiStatus = (groupId: string | null) =>
  useQuery({
    queryKey: ['ai', groupId],
    queryFn: () => api<AiStatus>(`/api/ai/status${groupId ? `?groupId=${encodeURIComponent(groupId)}` : ''}`),
  });

/** Receipt credits: the balance, purchase history, and whether web checkout is available. */
export const useBilling = () => useQuery({ queryKey: ['billing'], queryFn: () => api<Billing>('/api/billing') });

/** Admin panel: every customer with their credits. Only admins get an answer (others: 404). */
export const useAdminCustomers = (enabled: boolean) =>
  useQuery({ queryKey: ['admin', 'customers'], queryFn: () => api<AdminCustomers>('/api/admin/customers'), enabled });

export const useActivity = () =>
  useQuery({
    queryKey: ['activity'],
    queryFn: () => api<{ unread: number; items: ActivityItem[] }>('/api/activity?limit=100'),
  });

/**
 * Everyone the signed-in user knows (friends, plus people in their groups),
 * by id. Used to show names for user ids in expenses and the feed.
 */
export function usePeople(): Map<string, User> {
  const me = useMe().data;
  const friends = useFriends().data;
  const map = new Map<string, User>();
  for (const f of friends ?? []) map.set(f.id, f);
  if (me) {
    map.set(me.id, {
      id: me.id,
      name: me.name,
      email: me.email,
      avatarKey: me.avatarKey,
      isPlaceholder: false,
      paymentHandles: me.paymentHandles,
    });
  }
  return map;
}
