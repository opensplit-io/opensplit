import { getCategory } from '@opensplit/core';
import { Receipt } from 'lucide-react';
import { money, monthLabel, shortDate } from '../lib/format';
import { useT } from '../lib/i18n';
import type { Expense, PaymentInput, User } from '../lib/types';
import { useApp } from './app-context';
import { shortName } from './people';
import { cx, Empty } from './ui';

/**
 * Expenses grouped by month, newest first, each with what the viewer paid and
 * what they lent or borrowed. A row opens the expense detail.
 */
export function ExpenseList({
  expenses,
  people,
  groupNames,
  emptyTitle,
  emptyBody,
}: {
  expenses: Expense[];
  people: Map<string, User>;
  groupNames?: Map<string, string>;
  emptyTitle?: string;
  emptyBody?: string;
}) {
  const t = useT();
  const { me, openExpense } = useApp();
  if (expenses.length === 0) {
    return (
      <Empty icon={<Receipt className="size-10" />} title={emptyTitle ?? t('expenses.none', 'No expenses yet')}>
        {emptyBody ?? t('expenses.noneBody', 'Add an expense with the + button, or press N.')}
      </Empty>
    );
  }
  const months: { key: string; items: Expense[] }[] = [];
  for (const e of expenses) {
    const key = e.date.slice(0, 7);
    const last = months.at(-1);
    if (last?.key === key) last.items.push(e);
    else months.push({ key, items: [e] });
  }
  return (
    <div className="space-y-5">
      {months.map((month) => (
        <section key={month.key}>
          <h3 className="mb-1.5 px-1 text-xs font-semibold tracking-wide text-zinc-500 uppercase">{monthLabel(`${month.key}-01`)}</h3>
          <ul className="divide-y divide-zinc-100 overflow-hidden rounded-2xl bg-white ring-1 ring-zinc-200/80 dark:divide-zinc-800 dark:bg-zinc-900 dark:ring-zinc-800">
            {month.items.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => openExpense(e.id)} className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/60">
                  <Row expense={e} people={people} meId={me.id} groupName={groupNames && e.groupId ? groupNames.get(e.groupId) : undefined} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Row({ expense: e, people, meId, groupName }: { expense: Expense; people: Map<string, User>; meId: string; groupName: string | undefined }) {
  const t = useT();
  const mine = e.shares.find((s) => s.userId === meId);
  const net = mine?.net ?? 0;
  const day = shortDate(e.date).split(' ');

  if (e.isPayment) {
    const input = e.input as PaymentInput;
    return (
      <>
        <DateBadge day={day} />
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-lg dark:bg-brand-500/15">💸</span>
        <span className="min-w-0 flex-1 text-sm">
          <span className="block truncate font-medium">
            {t('payment.line', '{{from}} paid {{to}}', {
              from: shortName(people.get(input.from), meId, t('common.you', 'You')),
              to: shortName(people.get(input.to), meId, t('common.youLower', 'you')),
            })}
          </span>
          {groupName && <span className="block truncate text-xs text-zinc-500">{groupName}</span>}
        </span>
        <span className="text-right text-sm font-semibold tabular">{money(e.total, e.currency)}</span>
      </>
    );
  }

  const payers = e.shares.filter((s) => s.paid > 0);
  const payerText =
    payers.length === 1
      ? t('expense.paidLine', '{{name}} paid {{amount}}', {
          name: shortName(people.get(payers[0]!.userId), meId, t('common.you', 'You')),
          amount: money(e.total, e.currency),
        })
      : t('expense.paidMany', '{{n}} people paid {{amount}}', { n: payers.length, amount: money(e.total, e.currency) });

  return (
    <>
      <DateBadge day={day} />
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-lg dark:bg-zinc-800">{getCategory(e.category).emoji}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{e.description}</span>
        <span className="block truncate text-xs text-zinc-500">
          {payerText}
          {groupName && ` · ${groupName}`}
        </span>
      </span>
      <span className="text-right">
        {!mine ? (
          <span className="text-xs text-zinc-400">{t('expense.notInvolved', 'not involved')}</span>
        ) : net === 0 ? (
          <span className="text-xs text-zinc-400">{t('expense.noBalance', 'no balance')}</span>
        ) : (
          <>
            <span className={cx('block text-[11px]', net > 0 ? 'text-owed' : 'text-owe')}>{net > 0 ? t('expense.youLent', 'you lent') : t('expense.youBorrowed', 'you borrowed')}</span>
            <span className={cx('block text-sm font-semibold tabular', net > 0 ? 'text-owed' : 'text-owe')}>{money(Math.abs(net), e.currency)}</span>
          </>
        )}
      </span>
    </>
  );
}

function DateBadge({ day }: { day: string[] }) {
  return (
    <span className="hidden w-9 shrink-0 text-center leading-tight text-zinc-500 sm:block">
      <span className="block text-[10px] uppercase">{day[0]}</span>
      <span className="block text-base font-semibold text-zinc-700 dark:text-zinc-200">{day[1]}</span>
    </span>
  );
}
