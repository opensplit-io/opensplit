import { convertedInput, getCategory } from '@opensplit/core';
import { ArrowRightLeft, History, MessageSquare, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import { messageFor } from '../lib/errors';
import { money, relativeTime, shortDate } from '../lib/format';
import { useT } from '../lib/i18n';
import { refreshAll, useComments, useExpense, useHistory, usePeople } from '../lib/query';
import type { Expense, HistoryEntry, PaymentInput, User } from '../lib/types';
import { useApp } from './app-context';
import { shortName, useGroupNames } from './people';
import { useToast } from './toast';
import { Avatar, Button, cx, Dialog, ErrorNote, Input, PageLoading } from './ui';

const REPEAT_LABELS: Record<Expense['repeat'], string> = {
  once: '',
  weekly: 'Repeats every week',
  fortnightly: 'Repeats every 2 weeks',
  monthly: 'Repeats every month',
  yearly: 'Repeats every year',
};

export function ExpenseDetail({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: (id: string) => void }) {
  const t = useT();
  const { me } = useApp();
  const toast = useToast();
  const query = useExpense(id);
  const people = usePeople();
  const groups = useGroupNames();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const expense = query.data;
  const title = expense?.isPayment ? t('payment.title', 'Payment') : t('expense.details', 'Expense');

  const remove = async () => {
    if (!expense) return;
    setBusy('delete');
    setError(null);
    try {
      await api(`/api/expenses/${expense.id}`, { method: 'DELETE' });
      await refreshAll();
      toast.show(expense.isPayment ? t('payment.deleted', 'Payment deleted') : t('expense.deleted', 'Deleted “{{name}}”', { name: expense.description }), {
        action: {
          label: t('common.undo', 'Undo'),
          run: async () => {
            await api(`/api/expenses/${expense.id}/restore`, { json: {} });
            await refreshAll();
          },
        },
      });
      onClose();
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  /**
   * Move the expense into the viewer's default currency at today's rate. The
   * shares keep their proportions (core convertedInput) and the note records
   * the original amount, so nothing is lost.
   */
  const convert = async () => {
    if (!expense) return;
    setBusy('convert');
    setError(null);
    try {
      const to = me.defaultCurrency;
      const rate = await api<{ rate: string; date: string }>(`/api/fx/rate?from=${expense.currency}&to=${to}`);
      const input = convertedInput(
        expense.shares.map((s) => ({ user: s.userId, paid: s.paid, owed: s.owed })),
        expense.currency,
        to,
        rate.rate,
      );
      const note = t('expense.convertedNote', 'Converted from {{amount}} at 1 {{from}} = {{rate}} {{to}} ({{date}}).', {
        amount: money(expense.total, expense.currency),
        from: expense.currency,
        rate: rate.rate,
        to,
        date: rate.date,
      });
      await api(`/api/expenses/${expense.id}`, {
        method: 'PATCH',
        json: { version: expense.version, input, notes: [expense.notes, note].filter(Boolean).join('\n') },
      });
      await refreshAll();
      toast.show(t('expense.convertedDone', 'Converted to {{currency}}', { currency: to }));
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  const restore = async () => {
    if (!expense) return;
    setBusy('restore');
    try {
      await api(`/api/expenses/${expense.id}/restore`, { json: {} });
      await refreshAll();
      toast.show(t('expense.restored', 'Restored'));
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  const footer = expense && (
    <>
      {expense.deletedAt ? (
        <Button variant="primary" icon={<RotateCcw className="size-4" />} busy={busy === 'restore'} onClick={() => void restore()}>
          {t('expense.restore', 'Restore')}
        </Button>
      ) : (
        <>
          <Button variant="ghost" className="mr-auto text-red-600 dark:text-red-400" icon={<Trash2 className="size-4" />} busy={busy === 'delete'} onClick={() => void remove()}>
            {t('common.delete', 'Delete')}
          </Button>
          {!expense.isPayment && expense.currency !== me.defaultCurrency && (
            <Button icon={<ArrowRightLeft className="size-4" />} busy={busy === 'convert'} onClick={() => void convert()}>
              {t('expense.convertTo', 'Convert to {{currency}}', { currency: me.defaultCurrency })}
            </Button>
          )}
          {!expense.isPayment && (
            <Button variant="primary" icon={<Pencil className="size-4" />} onClick={() => onEdit(expense.id)}>
              {t('common.edit', 'Edit')}
            </Button>
          )}
        </>
      )}
    </>
  );

  return (
    <Dialog open onClose={onClose} title={title} footer={footer}>
      {query.isPending ? (
        <PageLoading />
      ) : !expense ? (
        <ErrorNote>{messageFor(query.error)}</ErrorNote>
      ) : (
        <div className="space-y-5">
          <Summary expense={expense} people={people} meId={me.id} groupName={expense.groupId ? groups.get(expense.groupId) : undefined} />
          {expense.deletedAt && (
            <p className="rounded-xl bg-zinc-100 px-3 py-2 text-sm text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              {t('expense.isDeleted', 'This was deleted {{when}}. Restore it to count it again.', { when: relativeTime(expense.deletedAt) })}
            </p>
          )}
          <Shares expense={expense} people={people} meId={me.id} />
          {expense.notes && (
            <div className="rounded-xl bg-amber-50/70 px-3 py-2 text-sm whitespace-pre-wrap text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">{expense.notes}</div>
          )}
          <p className="text-xs text-zinc-500">
            {t('expense.addedBy', 'Added by {{name}} {{when}}', {
              name: shortName(people.get(expense.createdBy), me.id, t('common.you', 'you')),
              when: relativeTime(expense.createdAt),
            })}
            {expense.updatedBy &&
              expense.version > 1 &&
              ` · ${t('expense.updatedBy', 'updated by {{name}} {{when}}', {
                name: shortName(people.get(expense.updatedBy), me.id, t('common.you', 'you')),
                when: relativeTime(expense.updatedAt),
              })}`}
            {expense.version > 1 && (
              <button type="button" className="ml-2 inline-flex items-center gap-1 text-brand-600 hover:underline dark:text-brand-200" onClick={() => setShowHistory((v) => !v)}>
                <History className="size-3.5" />
                {showHistory ? t('expense.hideHistory', 'Hide history') : t('expense.showHistory', 'Edit history')}
              </button>
            )}
          </p>
          {showHistory && <HistoryList id={expense.id} people={people} meId={me.id} />}
          <ErrorNote>{error}</ErrorNote>
          <Comments id={expense.id} meId={me.id} />
        </div>
      )}
    </Dialog>
  );
}

function Summary({ expense, people, meId, groupName }: { expense: Expense; people: Map<string, User>; meId: string; groupName: string | undefined }) {
  const t = useT();
  const category = getCategory(expense.isPayment ? 'payment' : expense.category);
  if (expense.isPayment) {
    const input = expense.input as PaymentInput;
    return (
      <div className="flex items-center gap-4">
        <span className="flex size-14 items-center justify-center rounded-2xl bg-brand-50 text-2xl dark:bg-brand-500/15">💸</span>
        <div>
          <p className="text-lg font-semibold">
            {t('payment.line', '{{from}} paid {{to}}', {
              from: shortName(people.get(input.from), meId, t('common.you', 'You')),
              to: shortName(people.get(input.to), meId, t('common.youLower', 'you')),
            })}
          </p>
          <p className="text-2xl font-bold tabular">{money(expense.total, expense.currency)}</p>
          <p className="text-sm text-zinc-500">
            {shortDate(expense.date)}
            {groupName && ` · ${groupName}`}
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-4">
      <span className="flex size-14 items-center justify-center rounded-2xl bg-zinc-100 text-2xl dark:bg-zinc-800">{category.emoji}</span>
      <div className="min-w-0">
        <p className="truncate text-lg font-semibold">{expense.description}</p>
        <p className="text-2xl font-bold tabular">{money(expense.total, expense.currency)}</p>
        <p className="text-sm text-zinc-500">
          {shortDate(expense.date)} · {category.label}
          {groupName && ` · ${groupName}`}
          {expense.repeat !== 'once' && ` · ${t(`repeat.label.${expense.repeat}`, REPEAT_LABELS[expense.repeat])}`}
        </p>
      </div>
    </div>
  );
}

function Shares({ expense, people, meId }: { expense: Expense; people: Map<string, User>; meId: string }) {
  const t = useT();
  const cur = expense.currency;
  const name = (id: string) => people.get(id)?.name ?? t('common.someone', 'Someone');
  return (
    <div className="space-y-3">
      <ul className="space-y-2">
        {expense.shares.map((s) => (
          <li key={s.userId} className="flex items-center gap-3 text-sm">
            <Avatar name={name(s.userId)} id={s.userId} size="sm" />
            <span className="flex-1">
              <span className="font-medium">{s.userId === meId ? t('common.you', 'You') : name(s.userId)}</span>
              {s.paid > 0 && <span className="text-zinc-500"> {t('expense.paidAmount', 'paid {{amount}}', { amount: money(s.paid, cur) })}</span>}
              {s.owed > 0 && (
                <span className="text-zinc-500">
                  {s.paid > 0 ? ' · ' : ' '}
                  {t('expense.owesAmount', 'owes {{amount}}', { amount: money(s.owed, cur) })}
                </span>
              )}
            </span>
            <span className={cx('font-semibold tabular', s.net > 0 ? 'text-owed' : s.net < 0 ? 'text-owe' : 'text-zinc-400')}>
              {s.net === 0 ? '—' : money(s.net, cur, { signed: true })}
            </span>
          </li>
        ))}
      </ul>
      {expense.items.length > 0 && (
        <details className="rounded-xl bg-zinc-50 px-3 py-2 text-sm dark:bg-zinc-800/50">
          <summary className="cursor-pointer text-zinc-600 dark:text-zinc-300">{t('expense.items', '{{n}} items', { n: expense.items.length })}</summary>
          <ul className="mt-2 space-y-1">
            {expense.items.map((item, index) => (
              <li key={index} className="flex justify-between gap-3">
                <span className="truncate">
                  {item.name || t('split.itemN', 'Item {{n}}', { n: index + 1 })}
                  <span className="text-zinc-500"> · {item.claims.map((c) => (c.user === meId ? t('common.you', 'You') : name(c.user).split(' ')[0])).join(', ')}</span>
                </span>
                <span className="tabular">{money(item.amount, cur)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function HistoryList({ id, people, meId }: { id: string; people: Map<string, User>; meId: string }) {
  const t = useT();
  const history = useHistory(id, true);
  if (history.isPending) return <PageLoading />;
  if (!history.data?.length) return null;
  const actionText = (entry: HistoryEntry) =>
    entry.action === 'deleted' ? t('history.deleted', 'deleted it') : entry.action === 'restored' ? t('history.restored', 'restored it') : t('history.updated', 'changed it');
  return (
    <ol className="space-y-2 border-l-2 border-zinc-200 pl-4 text-sm dark:border-zinc-700">
      {history.data.map((entry) => (
        <li key={entry.version}>
          <p>
            <span className="font-medium">{shortName(entry.changedBy ?? undefined, meId, t('common.you', 'You'))}</span> {actionText(entry)}{' '}
            <span className="text-zinc-500">{relativeTime(entry.createdAt)}</span>
          </p>
          <p className="text-xs text-zinc-500">
            {t('history.before', 'Before: “{{name}}”, {{amount}}, {{date}}', {
              name: entry.before.description,
              amount: money(entry.before.total, entry.before.currency),
              date: shortDate(entry.before.date),
            })}
          </p>
        </li>
      ))}
    </ol>
  );
}

function Comments({ id, meId }: { id: string; meId: string }) {
  const t = useT();
  const comments = useComments(id);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/expenses/${id}/comments`, { json: { body: text.trim() } });
      setText('');
      await refreshAll();
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (commentId: string) => {
    try {
      await api(`/api/comments/${commentId}`, { method: 'DELETE' });
      await refreshAll();
    } catch (e) {
      setError(messageFor(e));
    }
  };
  return (
    <div className="space-y-3 border-t border-zinc-100 pt-4 dark:border-zinc-800">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold">
        <MessageSquare className="size-4" />
        {t('comments.title', 'Comments')}
      </h3>
      {(comments.data ?? []).map((c) => (
        <div key={c.id} className="flex gap-2.5 text-sm">
          <Avatar name={c.user?.name ?? '?'} id={c.user?.id} size="sm" />
          <div className="min-w-0 flex-1">
            <p>
              <span className="font-medium">{c.user?.id === meId ? t('common.you', 'You') : (c.user?.name ?? t('common.someone', 'Someone'))}</span>{' '}
              <span className="text-xs text-zinc-500">{relativeTime(c.createdAt)}</span>
              {c.user?.id === meId && (
                <button type="button" className="ml-2 text-xs text-zinc-400 hover:text-red-600" onClick={() => void remove(c.id)}>
                  {t('common.delete', 'Delete')}
                </button>
              )}
            </p>
            <p className="whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">{c.body}</p>
          </div>
        </div>
      ))}
      <form onSubmit={(e) => void send(e)} className="flex gap-2">
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={t('comments.placeholder', 'Add a comment')} maxLength={2000} />
        <Button type="submit" busy={busy} disabled={!text.trim()}>
          {t('comments.send', 'Post')}
        </Button>
      </form>
      <ErrorNote>{error}</ErrorNote>
    </div>
  );
}
