import { ChevronDown, ChevronsUpDown, ChevronUp, Gift, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useApp } from '../components/app-context';
import { PageHeader } from '../components/layout';
import { useToast } from '../components/toast';
import { Button, Card, cx, Dialog, Empty, ErrorNote, Input, PageLoading } from '../components/ui';
import { defaultDir, filterCustomers, sortCustomers, type SortDir, type SortKey } from '../lib/admin-sort';
import { api } from '../lib/api';
import { messageFor } from '../lib/errors';
import { money } from '../lib/format';
import { useT } from '../lib/i18n';
import { queryClient, useAdminCustomers } from '../lib/query';
import type { AdminCustomer, Pack } from '../lib/types';
import { NotFoundPage } from './not-found';

/** Millionths of a dollar, as dollars with cents (or a tenth of a cent when tiny). */
function aiCost(micros: number): string {
  if (micros === 0) return '–';
  const dollars = micros / 1_000_000;
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: dollars < 1 ? 3 : 2 }).format(dollars);
}

function day(ms: number | null): string {
  return ms === null ? '–' : new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * The operator's admin panel: every customer, what they paid, what they
 * used and what is left, and a free pack for people who helped.
 * Only admins (ADMIN_EMAILS on the server) see it; for anyone else it is a 404.
 */
export function AdminPage() {
  const { me } = useApp();
  if (!me.isAdmin) return <NotFoundPage />;
  return <AdminPanel />;
}

function AdminPanel() {
  const t = useT();
  const query = useAdminCustomers(true);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: 'createdAt', dir: 'desc' });
  const [gift, setGift] = useState<AdminCustomer | null>(null);

  const rows = useMemo(
    () => sortCustomers(filterCustomers(query.data?.customers ?? [], search), sort.key, sort.dir),
    [query.data, search, sort],
  );

  if (query.isPending) return <PageLoading />;
  if (query.error) return <ErrorNote>{messageFor(query.error)}</ErrorNote>;
  const { totals, pack } = query.data;

  const onSort = (key: SortKey) =>
    setSort((current) => (current.key === key ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: defaultDir(key) }));

  const columns: { key: SortKey; label: string; numeric?: boolean }[] = [
    { key: 'name', label: t('admin.customer', 'Customer') },
    { key: 'createdAt', label: t('admin.joined', 'Joined') },
    { key: 'topUps', label: t('admin.topUps', 'Top-ups'), numeric: true },
    { key: 'paidCents', label: t('admin.paid', 'Paid'), numeric: true },
    { key: 'lastTopUpAt', label: t('admin.lastTopUp', 'Last top-up') },
    { key: 'freePacks', label: t('admin.freePacks', 'Free packs'), numeric: true },
    { key: 'creditsUsed', label: t('admin.used', 'Receipts used'), numeric: true },
    { key: 'aiCostMicros', label: t('admin.aiCost', 'AI cost'), numeric: true },
    { key: 'balance', label: t('admin.balance', 'Credits left'), numeric: true },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title={t('admin.title', 'Customers')} subtitle={t('admin.subtitle', 'Receipt credits for every account. Only admins can see this page.')} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={t('admin.statCustomers', 'Customers')} value={String(totals.customers)} note={t('admin.statPaying', '{{n}} paying', { n: totals.paying })} />
        <Stat label={t('admin.statPaid', 'Paid (list price)')} value={money(totals.paidCents, 'USD')} />
        <Stat label={t('admin.statAiCost', 'AI cost')} value={aiCost(totals.aiCostMicros)} note={t('admin.statUsed', '{{n}} receipts', { n: totals.creditsUsed })} />
        <Stat label={t('admin.statOutstanding', 'Credits left')} value={String(totals.outstandingCredits)} />
      </div>

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-zinc-400" />
        <Input
          type="search"
          aria-label={t('admin.search', 'Search by name or email')}
          placeholder={t('admin.search', 'Search by name or email')}
          className="pl-9"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <Card className="overflow-x-auto">
        {rows.length === 0 ? (
          <Empty title={search ? t('admin.noMatch', 'No customer matches that search') : t('admin.none', 'No customers yet')} />
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-zinc-100 text-xs text-zinc-500 dark:border-zinc-800">
              <tr>
                {columns.map((col) => {
                  const active = sort.key === col.key;
                  const Icon = !active ? ChevronsUpDown : sort.dir === 'asc' ? ChevronUp : ChevronDown;
                  return (
                    <th
                      key={col.key}
                      scope="col"
                      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      className={cx('px-3 py-2 font-medium whitespace-nowrap', col.numeric ? 'text-right' : 'text-left')}
                    >
                      <button
                        type="button"
                        onClick={() => onSort(col.key)}
                        className={cx(
                          'inline-flex items-center gap-1 rounded hover:text-zinc-900 dark:hover:text-zinc-100',
                          col.numeric && 'flex-row-reverse',
                          active && 'text-zinc-900 dark:text-zinc-100',
                        )}
                      >
                        {col.label}
                        <Icon className={cx('size-3.5', !active && 'opacity-40')} />
                      </button>
                    </th>
                  );
                })}
                <th scope="col" className="px-3 py-2">
                  <span className="sr-only">{t('admin.actions', 'Actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {rows.map((row) => (
                <tr key={row.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
                  <td className="max-w-64 px-3 py-2">
                    <div className="truncate font-medium">{row.name}</div>
                    <div className="truncate text-xs text-zinc-500">{row.email ?? '–'}</div>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-zinc-500">{day(row.createdAt)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {row.topUps}
                    {row.refunds > 0 && <span className="ml-1 text-xs text-owe">{t('admin.refunded', '({{n}} refunded)', { n: row.refunds })}</span>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{row.paidCents > 0 ? money(row.paidCents, 'USD') : '–'}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-zinc-500">{day(row.lastTopUpAt)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{row.freePacks || '–'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{row.creditsUsed}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{aiCost(row.aiCostMicros)}</td>
                  <td className={cx('px-3 py-2 text-right font-semibold tabular-nums', row.balance <= 0 && 'text-owe')}>{row.balance}</td>
                  <td className="px-3 py-2 text-right">
                    <Button size="sm" variant="ghost" icon={<Gift className="size-4" />} onClick={() => setGift(row)}>
                      {t('admin.give', 'Give pack')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <p className="text-xs text-zinc-500">
        {t(
          'admin.note',
          'Paid is packs bought minus packs refunded, at the {{price}} list price, before store fees. AI cost is what the server key spent on receipts charged to that person.',
          { price: pack.price },
        )}
      </p>

      {gift && <GiftDialog customer={gift} pack={pack} onClose={() => setGift(null)} />}
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <Card className="px-4 py-3">
      <p className="text-xs text-zinc-500">{label}</p>
      <p className="text-xl font-semibold tabular-nums">{value}</p>
      {note && <p className="text-xs text-zinc-500">{note}</p>}
    </Card>
  );
}

function GiftDialog({ customer, pack, onClose }: { customer: AdminCustomer; pack: Pack; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One id for this dialog: a double click or a retry after a network error counts once.
  const [requestId] = useState(() => crypto.randomUUID());

  const give = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ granted: boolean; balance: number }>(`/api/admin/customers/${encodeURIComponent(customer.id)}/free-pack`, {
        json: { requestId },
      });
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
      toast.show(
        t('admin.given', '{{name}} now has {{n}} credits', { name: customer.name, n: result.balance }),
      );
      onClose();
    } catch (e) {
      setError(messageFor(e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('admin.giveTitle', 'Give a free pack')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button variant="primary" busy={busy} icon={<Gift className="size-4" />} onClick={() => void give()}>
            {t('admin.giveConfirm', 'Give {{credits}} credits', { credits: pack.credits })}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p>
          {t('admin.giveBody', 'Give {{name}} a free {{price}} pack: {{credits}} receipt credits. They see it as free credits in Settings.', {
            name: customer.name,
            price: pack.price,
            credits: pack.credits,
          })}
        </p>
        <p className="text-zinc-500">
          {customer.email ?? '–'} · {t('admin.balanceNow', '{{n}} credits now', { n: customer.balance })}
        </p>
        <ErrorNote>{error}</ErrorNote>
      </div>
    </Dialog>
  );
}
