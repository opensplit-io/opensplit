import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ExpenseList } from '../components/expense-list';
import { PageHeader } from '../components/layout';
import { useGroupNames } from '../components/people';
import { Input, PageLoading } from '../components/ui';
import { useT } from '../lib/i18n';
import { useAllExpenses, usePeople } from '../lib/query';

/** Every expense and payment the viewer can see, with search across descriptions, notes and comments. */
export function AllExpensesPage() {
  const t = useT();
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  // Ask the server a moment after typing stops, not on every key.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);
  const expenses = useAllExpenses(query);
  const people = usePeople();
  const groups = useGroupNames();
  return (
    <div>
      <PageHeader title={t('all.title', 'All expenses')} />
      <div className="relative mb-4">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-zinc-400" />
        <Input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('all.filter', 'Search descriptions, notes and comments')}
          aria-label={t('all.search', 'Search expenses')}
          className="pl-9"
        />
      </div>
      {expenses.isPending ? (
        <PageLoading />
      ) : (
        <ExpenseList
          expenses={expenses.data ?? []}
          people={people}
          groupNames={groups}
          emptyTitle={query ? t('all.noMatch', 'Nothing matches “{{q}}”', { q: query }) : undefined}
        />
      )}
    </div>
  );
}
