import { Activity as ActivityIcon } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { useApp } from '../components/app-context';
import { PageHeader } from '../components/layout';
import { useGroupNames } from '../components/people';
import { Avatar, cx, Empty, PageLoading } from '../components/ui';
import { activityText } from '../lib/activity-text';
import { api } from '../lib/api';
import { relativeTime } from '../lib/format';
import { useT } from '../lib/i18n';
import { queryClient, useActivity, usePeople } from '../lib/query';

const EXPENSE_KINDS = new Set(['expense_added', 'expense_updated', 'expense_restored', 'payment_added', 'payment_updated', 'payment_restored', 'comment_added']);

export function ActivityPage() {
  const t = useT();
  const { me, openExpense } = useApp();
  const activity = useActivity();
  const people = usePeople();
  const groups = useGroupNames();
  const names = useMemo(() => new Map([...people.values()].map((p) => [p.id, p.name])), [people]);
  const unread = activity.data?.unread ?? 0;

  // Opening the feed marks it read (the dots stay for this visit).
  useEffect(() => {
    if (unread === 0) return;
    const timer = setTimeout(() => {
      void api('/api/activity/read', { json: {} }).then(() => queryClient.invalidateQueries({ queryKey: ['activity'] }));
    }, 1500);
    return () => clearTimeout(timer);
  }, [unread]);

  if (activity.isPending) return <PageLoading />;
  const items = activity.data?.items ?? [];
  return (
    <div>
      <PageHeader title={t('activity.title', 'Recent activity')} />
      {items.length === 0 ? (
        <Empty icon={<ActivityIcon className="size-10" />} title={t('activity.none', 'Nothing has happened yet')}>
          {t('activity.noneBody', 'Expenses, payments, comments and group changes show up here.')}
        </Empty>
      ) : (
        <ul className="divide-y divide-zinc-100 overflow-hidden rounded-2xl bg-white ring-1 ring-zinc-200/80 dark:divide-zinc-800 dark:bg-zinc-900 dark:ring-zinc-800">
          {items.map((item) => {
            const line = activityText(item, me.id, names, groups);
            const clickable = EXPENSE_KINDS.has(item.kind) && item.subjectId;
            const body = (
              <>
                <span className="relative">
                  <Avatar name={item.actor?.name ?? '?'} id={item.actor?.id} />
                  {!item.read && <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-owe ring-2 ring-white dark:ring-zinc-900" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cx('block text-sm', !item.read && 'font-medium')}>{line.text}</span>
                  {line.detail && (
                    <span className={cx('block text-xs font-medium', line.detail.tone === 'owed' ? 'text-owed' : line.detail.tone === 'owe' ? 'text-owe' : 'text-zinc-500')}>
                      {line.detail.text}
                    </span>
                  )}
                  <span className="block text-xs text-zinc-400">{relativeTime(item.createdAt)}</span>
                </span>
              </>
            );
            return (
              <li key={item.id}>
                {clickable ? (
                  <button type="button" onClick={() => openExpense(item.subjectId!)} className="flex w-full items-start gap-3 px-3 py-3 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/60">
                    {body}
                  </button>
                ) : (
                  <div className="flex items-start gap-3 px-3 py-3">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
