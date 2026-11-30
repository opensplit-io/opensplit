import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { ArrowLeft, BellRing, Download, HandCoins, Plus, UserMinus } from 'lucide-react';
import { useState } from 'react';
import { useApp } from '../components/app-context';
import { ExpenseList } from '../components/expense-list';
import { PageHeader } from '../components/layout';
import { useGroupNames } from '../components/people';
import { useToast } from '../components/toast';
import { Avatar, Button, Card, ErrorNote, PageLoading } from '../components/ui';
import { api } from '../lib/api';
import { messageFor } from '../lib/errors';
import { money } from '../lib/format';
import { useT } from '../lib/i18n';
import { refreshAll, useFriend } from '../lib/query';
import type { User } from '../lib/types';

export function FriendPage() {
  const t = useT();
  const { friendId } = useParams({ from: '/app/friends/$friendId' });
  const { me, addExpense, settleUp } = useApp();
  const navigate = useNavigate();
  const toast = useToast();
  const query = useFriend(friendId);
  const groupNames = useGroupNames();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (query.isPending) return <PageLoading />;
  if (!query.data) {
    return (
      <div className="py-10 text-center">
        <ErrorNote>{messageFor(query.error)}</ErrorNote>
        <Link to="/friends" className="mt-4 inline-block text-sm text-brand-700 dark:text-brand-300 hover:underline">
          {t('friend.back', 'Back to friends')}
        </Link>
      </div>
    );
  }
  const { friend, balance, groups, expenses } = query.data;
  const self: User = { id: me.id, name: me.name, email: me.email, avatarKey: me.avatarKey, isPlaceholder: false, paymentHandles: me.paymentHandles };
  const people = new Map<string, User>([
    [me.id, self],
    [friend.id, friend],
  ]);
  const owesMe = balance.some((b) => b.amount > 0);
  const settled = balance.every((b) => b.amount === 0);

  const remind = async () => {
    setBusy('remind');
    setError(null);
    try {
      await api(`/api/friends/${friend.id}/remind`, { json: {} });
      toast.show(t('friend.reminded', 'Reminder sent to {{name}}', { name: friend.name }));
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('remove');
    setError(null);
    try {
      await api(`/api/friends/${friend.id}`, { method: 'DELETE' });
      await refreshAll();
      toast.show(t('friend.removed', 'Removed {{name}} from your friends', { name: friend.name }));
      await navigate({ to: '/friends' });
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <PageHeader
        leading={
          <>
            <Link to="/friends" aria-label={t('friend.back', 'Back to friends')} className="rounded-full p-1.5 text-zinc-500 hover:bg-zinc-100 md:hidden dark:hover:bg-zinc-800">
              <ArrowLeft className="size-5" />
            </Link>
            <Avatar name={friend.name} id={friend.id} size="lg" />
          </>
        }
        title={friend.name}
        subtitle={
          settled ? (
            t('friend.settled', 'You are settled up')
          ) : (
            <span className="flex flex-col">
              {balance
                .filter((b) => b.amount !== 0)
                .map((b) => (
                  <span key={b.currency} className={b.amount > 0 ? 'text-owed' : 'text-owe'}>
                    {b.amount > 0
                      ? t('friend.owesYou', '{{name}} owes you {{amount}}', { name: friend.name.split(' ')[0], amount: money(b.amount, b.currency) })
                      : t('friend.youOwe', 'You owe {{name}} {{amount}}', { name: friend.name.split(' ')[0], amount: money(-b.amount, b.currency) })}
                  </span>
                ))}
            </span>
          )
        }
        actions={
          <>
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => addExpense({ friendId: friend.id })}>
              {t('expense.add', 'Add expense')}
            </Button>
            <Button variant="owe" icon={<HandCoins className="size-4" />} onClick={() => settleUp({ friendId: friend.id })} disabled={settled}>
              {t('settle.title', 'Settle up')}
            </Button>
            {owesMe && friend.email && (
              <Button icon={<BellRing className="size-4" />} busy={busy === 'remind'} onClick={() => void remind()}>
                {t('friend.remind', 'Remind')}
              </Button>
            )}
          </>
        }
      />
      <ErrorNote>{error}</ErrorNote>

      {groups.filter((g) => g.amount !== 0).length > 1 && (
        <Card className="mb-5 p-3">
          <p className="mb-2 text-xs font-semibold tracking-wide text-zinc-500 uppercase">{t('friend.byGroup', 'By group')}</p>
          <ul className="space-y-1 text-sm">
            {groups
              .filter((g) => g.amount !== 0)
              .map((g, index) => (
                <li key={index} className="flex justify-between">
                  <span>{g.groupId ? (groupNames.get(g.groupId) ?? t('friend.oldGroup', 'A group you left')) : t('friend.noGroup', 'Not in a group')}</span>
                  <span className={g.amount > 0 ? 'text-owed tabular' : 'text-owe tabular'}>{money(g.amount, g.currency, { signed: true })}</span>
                </li>
              ))}
          </ul>
        </Card>
      )}

      <ExpenseList expenses={expenses} people={people} groupNames={groupNames} emptyTitle={t('friend.noExpenses', 'Nothing shared with {{name}} yet', { name: friend.name.split(' ')[0] })} />

      <div className="mt-8 flex flex-wrap gap-4 text-sm">
        <a href={`/api/friends/${friend.id}/export.csv`} download className="inline-flex items-center gap-1.5 font-medium text-brand-700 hover:underline dark:text-brand-200">
          <Download className="size-4" />
          {t('group.export', 'Export as spreadsheet (CSV)')}
        </a>
        <button
          type="button"
          disabled={!settled || busy === 'remove'}
          title={settled ? undefined : t('friend.settleFirst', 'Settle up before you remove a friend')}
          onClick={() => void remove()}
          className="inline-flex items-center gap-1.5 text-zinc-500 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <UserMinus className="size-4" />
          {t('friend.remove', 'Remove friend')}
        </button>
      </div>
    </div>
  );
}
