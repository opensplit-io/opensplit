import { Link } from '@tanstack/react-router';
import { HandCoins, Plus, Sparkles } from 'lucide-react';
import { useApp } from '../components/app-context';
import { PageHeader } from '../components/layout';
import { Avatar, BalanceText, Button, Card, cx, Empty, PageLoading } from '../components/ui';
import { money } from '../lib/format';
import { useT } from '../lib/i18n';
import { useBalances, useGroups } from '../lib/query';

export function DashboardPage() {
  const t = useT();
  const { addExpense, settleUp } = useApp();
  const balances = useBalances();
  const groups = useGroups();

  if (balances.isPending) return <PageLoading />;
  const data = balances.data ?? { totals: [], converted: null, friends: [], groups: [] };
  const owe = data.friends.filter((f) => f.balance.some((b) => b.amount < 0));
  const owed = data.friends.filter((f) => f.balance.some((b) => b.amount > 0));
  const settled = data.friends.length === 0;

  return (
    <div>
      <PageHeader
        title={t('dashboard.title', 'Dashboard')}
        actions={
          <>
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => addExpense()}>
              {t('expense.add', 'Add expense')}
            </Button>
            <Button variant="owe" icon={<HandCoins className="size-4" />} onClick={() => settleUp()}>
              {t('settle.title', 'Settle up')}
            </Button>
          </>
        }
      />

      <Card className="mb-6 grid grid-cols-3 divide-x divide-zinc-100 dark:divide-zinc-800">
        <Total label={t('dashboard.total', 'Total balance')} values={data.totals.map((x) => ({ currency: x.currency, amount: x.net }))} signed />
        <Total label={t('dashboard.youOwe', 'You owe')} values={data.totals.filter((x) => x.owe > 0).map((x) => ({ currency: x.currency, amount: -x.owe }))} />
        <Total label={t('dashboard.youAreOwed', 'You are owed')} values={data.totals.filter((x) => x.owed > 0).map((x) => ({ currency: x.currency, amount: x.owed }))} />
      </Card>
      {data.converted && (
        <p className="-mt-4 mb-6 px-1 text-xs text-zinc-500">
          {t('dashboard.converted', 'All together about {{amount}} in {{currency}}, at the exchange rates of {{date}}.', {
            amount: money(data.converted.net, data.converted.currency, { signed: true }),
            currency: data.converted.currency,
            date: data.converted.rateDate,
          })}
        </p>
      )}

      {settled ? (
        <Card>
          <Empty icon={<Sparkles className="size-10" />} title={t('dashboard.settled', 'You are all settled up')}>
            {groups.data?.length
              ? t('dashboard.settledBody', 'Nobody owes anybody. Add an expense when you next split something.')
              : t('dashboard.welcome', 'Start a group for a trip or your home, or add a friend, then add an expense.')}
            <div className="mt-4 flex justify-center gap-2">
              <Link to="/groups" className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-200">
                {t('dashboard.goGroups', 'Groups')}
              </Link>
              <span className="text-zinc-300">·</span>
              <Link to="/friends" className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-200">
                {t('dashboard.goFriends', 'Friends')}
              </Link>
            </div>
          </Empty>
        </Card>
      ) : (
        <div className="grid gap-6 md:grid-cols-2">
          <Column title={t('dashboard.oweTitle', 'You owe')} items={owe} sign={-1} />
          <Column title={t('dashboard.owedTitle', 'You are owed')} items={owed} sign={1} />
        </div>
      )}
    </div>
  );
}

function Total({ label, values, signed }: { label: string; values: { currency: string; amount: number }[]; signed?: boolean }) {
  const live = values.filter((v) => v.amount !== 0);
  return (
    <div className="px-3 py-4 text-center sm:px-5">
      <p className="text-xs text-zinc-500">{label}</p>
      {live.length === 0 ? (
        <p className="mt-1 text-lg font-semibold text-zinc-400 tabular">{money(0, 'USD').replace(/[^\d.,]/g, '') || '0'}</p>
      ) : (
        live.map((v) => (
          <p key={v.currency} className={cx('mt-1 text-lg font-semibold tabular sm:text-xl', v.amount > 0 ? 'text-owed' : 'text-owe')}>
            {money(signed ? v.amount : Math.abs(v.amount), v.currency, { signed })}
          </p>
        ))
      )}
    </div>
  );
}

function Column({
  title,
  items,
  sign,
}: {
  title: string;
  items: { user: { id: string; name: string }; balance: { currency: string; amount: number }[] }[];
  sign: 1 | -1;
}) {
  const t = useT();
  return (
    <section>
      <h2 className="mb-2 px-1 text-xs font-semibold tracking-wide text-zinc-500 uppercase">{title}</h2>
      {items.length === 0 ? (
        <p className="px-1 text-sm text-zinc-400">{sign > 0 ? t('dashboard.nobodyOwes', 'Nobody owes you') : t('dashboard.youOweNobody', 'You do not owe anyone')}</p>
      ) : (
        <ul className="divide-y divide-zinc-100 overflow-hidden rounded-2xl bg-white ring-1 ring-zinc-200/80 dark:divide-zinc-800 dark:bg-zinc-900 dark:ring-zinc-800">
          {items.map((item) => (
            <li key={item.user.id}>
              <Link
                to="/friends/$friendId"
                params={{ friendId: item.user.id }}
                className="flex items-center gap-3 px-3 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
              >
                <Avatar name={item.user.name} id={item.user.id} />
                <span className="flex-1 truncate text-sm font-medium">{item.user.name}</span>
                <BalanceText amounts={item.balance.filter((b) => Math.sign(b.amount) === sign)} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
