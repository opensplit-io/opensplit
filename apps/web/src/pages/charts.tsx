import { getCategory } from '@opensplit/core';
import { useQuery } from '@tanstack/react-query';
import { BarChart3 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { PageHeader } from '../components/layout';
import { useGroupNames } from '../components/people';
import { Card, cx, Empty, PageLoading, Segmented, Select } from '../components/ui';
import { api } from '../lib/api';
import { money, monthLabel } from '../lib/format';
import { useT } from '../lib/i18n';
import { useGroups } from '../lib/query';

interface Bucket {
  key: string;
  amount: number;
}

interface CurrencyStats {
  currency: string;
  share: number;
  paid: number;
  count: number;
  byCategory: Bucket[];
  byMonth: Bucket[];
  byGroup: { groupId: string | null; amount: number }[];
}

type Range = 'month' | 'year' | 'all';

function rangeDates(range: Range): { from?: string; to?: string } {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  if (range === 'month') return { from: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01` };
  if (range === 'year') return { from: `${now.getFullYear()}-01-01` };
  return {};
}

/** Where your money goes: your share of expenses (not what you paid) by category, month and group. */
export function ChartsPage() {
  const t = useT();
  const [range, setRange] = useState<Range>('year');
  const [groupId, setGroupId] = useState('');
  const groups = useGroups().data ?? [];
  const groupNames = useGroupNames();
  const params = new URLSearchParams({ ...rangeDates(range), ...(groupId ? { groupId } : {}) });
  const stats = useQuery({
    queryKey: ['stats', range, groupId],
    queryFn: async () => (await api<{ currencies: CurrencyStats[] }>(`/api/stats?${params}`)).currencies,
  });
  const [currency, setCurrency] = useState<string | null>(null);
  const list = stats.data ?? [];
  const current = list.find((c) => c.currency === currency) ?? list[0];

  return (
    <div>
      <PageHeader title={t('charts.title', 'Charts')} subtitle={t('charts.subtitle', 'Your share of each expense, so you see what you really spent.')} />
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <Segmented
          value={range}
          onChange={setRange}
          options={[
            { value: 'month', label: t('charts.month', 'This month') },
            { value: 'year', label: t('charts.year', 'This year') },
            { value: 'all', label: t('charts.all', 'All time') },
          ]}
        />
        <Select aria-label={t('charts.group', 'Group')} value={groupId} onChange={(e) => setGroupId(e.target.value)} className="w-auto">
          <option value="">{t('charts.allGroups', 'All groups and friends')}</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </Select>
        {list.length > 1 && (
          <Select aria-label={t('expense.currency', 'Currency')} value={current?.currency ?? ''} onChange={(e) => setCurrency(e.target.value)} className="w-28">
            {list.map((c) => (
              <option key={c.currency} value={c.currency}>
                {c.currency}
              </option>
            ))}
          </Select>
        )}
      </div>

      {stats.isPending ? (
        <PageLoading />
      ) : !current ? (
        <Empty icon={<BarChart3 className="size-10" />} title={t('charts.none', 'Nothing to chart yet')}>
          {t('charts.noneBody', 'Add a few expenses and this page shows where the money goes.')}
        </Empty>
      ) : (
        <div className="space-y-6">
          <Card className="grid grid-cols-3 divide-x divide-zinc-100 dark:divide-zinc-800">
            <Stat label={t('charts.yourShare', 'Your share')} value={money(current.share, current.currency)} />
            <Stat label={t('charts.youPaid', 'You paid')} value={money(current.paid, current.currency)} />
            <Stat label={t('charts.expenses', 'Expenses')} value={String(current.count)} />
          </Card>
          <Bars
            title={t('charts.byCategory', 'By category')}
            currency={current.currency}
            rows={current.byCategory.map((b) => {
              const category = getCategory(b.key);
              return { key: b.key, label: `${category.emoji} ${category.label}`, amount: b.amount };
            })}
          />
          <Bars
            title={t('charts.byMonth', 'By month')}
            currency={current.currency}
            rows={current.byMonth.map((b) => ({ key: b.key, label: monthLabel(`${b.key}-01`), amount: b.amount }))}
          />
          {!groupId && current.byGroup.length > 1 && (
            <Bars
              title={t('charts.byGroup', 'By group')}
              currency={current.currency}
              rows={current.byGroup.map((g) => ({
                key: g.groupId ?? 'none',
                label: g.groupId ? (groupNames.get(g.groupId) ?? t('charts.oldGroup', 'A group you left')) : t('charts.noGroup', 'Not in a group'),
                amount: g.amount,
              }))}
            />
          )}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-3 py-4 text-center">
      <p className="text-xs text-zinc-500">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular">{value}</p>
    </div>
  );
}

function Bars({ title, currency, rows }: { title: string; currency: string; rows: { key: string; label: string; amount: number }[] }) {
  const max = useMemo(() => Math.max(1, ...rows.map((r) => r.amount)), [rows]);
  const total = rows.reduce((sum, r) => sum + r.amount, 0);
  if (rows.length === 0) return null;
  return (
    <section>
      <h2 className="mb-2 px-1 text-xs font-semibold tracking-wide text-zinc-500 uppercase">{title}</h2>
      <Card className="space-y-2.5 p-4">
        {rows.map((r) => (
          <div key={r.key} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-sm">
            <span className="truncate">{r.label}</span>
            <span className="h-2.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800" aria-hidden>
              <span className={cx('block h-full rounded-full bg-brand-500')} style={{ width: `${Math.max(2, (r.amount / max) * 100)}%` }} />
            </span>
            <span className="w-28 text-right tabular">
              {money(r.amount, currency)}
              <span className="ml-1 text-xs text-zinc-400">{total > 0 ? `${Math.round((r.amount / total) * 100)}%` : ''}</span>
            </span>
          </div>
        ))}
      </Card>
    </section>
  );
}
