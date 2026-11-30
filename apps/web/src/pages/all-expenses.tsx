import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ExpenseList } from '../components/expense-list';
import { PageHeader } from '../components/layout';
import { useGroupNames } from '../components/people';
import { Input, PageLoading } from '../components/ui';
import { useT } from '../lib/i18n';
import { useAllExpenses, usePeople } from '../lib/query';

/** Every expense and payment the viewer can see, with a quick filter. */
export function AllExpensesPage() {
  const t = useT();
  const expenses = useAllExpenses();
  const people = usePeople();
  const groups = useGroupNames();
  const [filter, setFilter] = useState('');
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const list = expenses.data ?? [];
    if (!q) return list;
    return list.filter(
      (e) =>
        e.description.toLowerCase().includes(q) ||
        (e.notes ?? '').toLowerCase().includes(q) ||
        (e.groupId && (groups.get(e.groupId) ?? '').toLowerCase().includes(q)),
    );
  }, [expenses.data, filter, groups]);
  return (
    <div>
      <PageHeader title={t('all.title', 'All expenses')} />
      <div className="relative mb-4">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-zinc-400" />
        <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t('all.filter', 'Filter by description, note or group')} className="pl-9" />
      </div>
      {expenses.isPending ? <PageLoading /> : <ExpenseList expenses={shown} people={people} groupNames={groups} emptyTitle={filter ? t('all.noMatch', 'Nothing matches') : undefined} />}
    </div>
  );
}
