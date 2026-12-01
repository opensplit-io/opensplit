import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { ArrowLeft, Copy, Download, FileUp, HandCoins, Link2, LogOut, Plus, ReceiptText, Settings, Trash2, UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useApp } from '../components/app-context';
import { StatementImportDialog } from '../components/data-import';
import { ExpenseList } from '../components/expense-list';
import { PageHeader } from '../components/layout';
import { useToast } from '../components/toast';
import { Avatar, BalanceText, Button, Card, Dialog, ErrorNote, IconButton, Input, PageLoading, Segmented, Textarea, Toggle } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { messageFor } from '../lib/errors';
import { money } from '../lib/format';
import { useT } from '../lib/i18n';
import { queryClient, refreshAll, useAiStatus, useGroup, useGroupExpenses, useOpenReceipts } from '../lib/query';
import type { Group, Receipt, User } from '../lib/types';
import { GROUP_ICONS, GroupForm } from './groups';

type Tab = 'expenses' | 'balances' | 'whiteboard' | 'deleted';

export function GroupPage() {
  const t = useT();
  const { groupId } = useParams({ from: '/app/groups/$groupId' });
  const { me, addExpense, settleUp } = useApp();
  const group = useGroup(groupId);
  const expenses = useGroupExpenses(groupId);
  const [tab, setTab] = useState<Tab>('expenses');
  const [dialog, setDialog] = useState<'settings' | 'members' | 'invite' | null>(null);
  const openReceipts = useOpenReceipts(groupId);
  const navigate = useNavigate();
  const [startingReceipt, setStartingReceipt] = useState(false);
  const startReceipt = async () => {
    setStartingReceipt(true);
    try {
      const receipt = await api<Receipt>('/api/receipts', { json: { groupId } });
      await navigate({ to: '/receipts/$receiptId', params: { receiptId: receipt.id } });
    } finally {
      setStartingReceipt(false);
    }
  };

  if (group.isPending) return <PageLoading />;
  if (!group.data) {
    return (
      <div className="py-10 text-center">
        <ErrorNote>{group.error instanceof ApiError && group.error.status === 404 ? t('group.gone', 'This group does not exist, or you are no longer in it.') : messageFor(group.error)}</ErrorNote>
        <Link to="/groups" className="mt-4 inline-block text-sm text-brand-700 dark:text-brand-300 hover:underline">
          {t('group.back', 'Back to groups')}
        </Link>
      </div>
    );
  }
  const g = group.data;
  const people = new Map<string, User>([...g.members, ...g.formerMembers].map((m) => [m.id, m]));
  const mine = g.members.find((m) => m.id === me.id)?.balance ?? [];

  return (
    <div>
      <PageHeader
        leading={
          <Link to="/groups" aria-label={t('group.back', 'Back to groups')} className="rounded-full p-1.5 text-zinc-500 hover:bg-zinc-100 md:hidden dark:hover:bg-zinc-800">
            <ArrowLeft className="size-5" />
          </Link>
        }
        title={
          <span className="flex items-center gap-2">
            <span className="text-brand-700 dark:text-brand-200">{GROUP_ICONS[g.type]}</span>
            {g.name}
          </span>
        }
        subtitle={
          mine.length === 0 ? (
            t('group.settled', 'You are settled up in this group')
          ) : (
            <span className="flex flex-wrap gap-x-2">
              {mine.map((b) => (
                <span key={b.currency} className={b.amount > 0 ? 'text-owed' : 'text-owe'}>
                  {b.amount > 0 ? t('group.youAreOwed', 'You are owed {{amount}}', { amount: money(b.amount, b.currency) }) : t('group.youOwe', 'You owe {{amount}}', { amount: money(-b.amount, b.currency) })}
                </span>
              ))}
            </span>
          )
        }
        actions={
          <>
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => addExpense({ groupId })}>
              {t('expense.add', 'Add expense')}
            </Button>
            <Button variant="owe" icon={<HandCoins className="size-4" />} onClick={() => settleUp({ groupId })}>
              {t('settle.title', 'Settle up')}
            </Button>
            <Button icon={<ReceiptText className="size-4" />} busy={startingReceipt} onClick={() => void startReceipt()}>
              {t('receipt.start', 'Split a receipt')}
            </Button>
            <IconButton label={t('group.members', 'Members')} onClick={() => setDialog('members')}>
              <UserPlus className="size-5" />
            </IconButton>
            <IconButton label={t('groups.settings', 'Group settings')} onClick={() => setDialog('settings')}>
              <Settings className="size-5" />
            </IconButton>
          </>
        }
      />

      {(openReceipts.data ?? []).length > 0 && (
        <div className="mb-4 space-y-2">
          {openReceipts.data!.map((receipt) => (
            <Link
              key={receipt.id}
              to="/receipts/$receiptId"
              params={{ receiptId: receipt.id }}
              className="flex items-center gap-3 rounded-2xl bg-brand-50 px-3 py-2.5 text-sm ring-1 ring-brand-500/20 hover:bg-brand-100 dark:bg-brand-500/10 dark:hover:bg-brand-500/15"
            >
              <ReceiptText className="size-5 text-brand-700 dark:text-brand-200" />
              <span className="flex-1">
                <span className="font-medium">{receipt.merchant ?? t('receipt.title', 'Split a receipt')}</span>
                <span className="text-zinc-500">
                  {' · '}
                  {receipt.items.length > 0
                    ? receipt.unclaimed > 0
                      ? t('receipt.openLeft', 'claiming, {{amount}} left', { amount: money(receipt.unclaimed, receipt.currency) })
                      : t('receipt.openReady', 'ready to save')
                    : t('receipt.openEmpty', 'no items yet')}
                </span>
              </span>
              <span className="text-xs font-medium text-brand-700 dark:text-brand-200">{t('receipt.open', 'Open')}</span>
            </Link>
          ))}
        </div>
      )}

      <Segmented
        className="mb-4"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'expenses', label: t('group.tabExpenses', 'Expenses') },
          { value: 'balances', label: t('group.tabBalances', 'Balances') },
          { value: 'whiteboard', label: t('group.tabWhiteboard', 'Whiteboard') },
          { value: 'deleted', label: t('group.tabDeleted', 'Deleted') },
        ]}
      />

      {tab === 'expenses' &&
        (expenses.isPending ? (
          <PageLoading />
        ) : (
          <ExpenseList
            expenses={expenses.data ?? []}
            people={people}
            emptyTitle={t('group.noExpenses', 'No expenses in this group yet')}
            emptyBody={g.members.length < 2 ? t('group.addPeopleFirst', 'Add the people you share costs with first (the person icon above), then add an expense.') : undefined}
          />
        ))}
      {tab === 'balances' && <Balances group={g} meId={me.id} />}
      {tab === 'whiteboard' && <Whiteboard group={g} />}
      {tab === 'deleted' && <Deleted groupId={groupId} people={people} />}

      {dialog === 'settings' && <SettingsDialog group={g} onClose={() => setDialog(null)} />}
      {dialog === 'members' && <MembersDialog group={g} meId={me.id} onClose={() => setDialog(null)} onInvite={() => setDialog('invite')} />}
      {dialog === 'invite' && <InviteDialog group={g} onClose={() => setDialog(null)} />}
    </div>
  );
}

function Balances({ group, meId }: { group: Group; meId: string }) {
  const t = useT();
  const [importing, setImporting] = useState(false);
  const people = new Map([...group.members, ...group.formerMembers].map((m) => [m.id, m]));
  const name = (id: string) => (id === meId ? t('common.you', 'You') : (people.get(id)?.name ?? '?'));
  return (
    <div className="space-y-6">
      <Card>
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {group.members.map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-3 py-3">
              <Avatar name={m.name} id={m.id} />
              <span className="flex-1 text-sm font-medium">
                {m.id === meId ? t('common.you', 'You') : m.name}
                {m.isPlaceholder && <span className="ml-2 text-xs font-normal text-zinc-400">{t('group.invited', 'not signed up yet')}</span>}
              </span>
              <BalanceText amounts={m.balance} owedLabel={t('group.getsBack', 'gets back')} oweLabel={t('group.owes', 'owes')} />
            </li>
          ))}
        </ul>
      </Card>
      <section>
        <h2 className="mb-2 px-1 text-xs font-semibold tracking-wide text-zinc-500 uppercase">
          {group.simplifyDebts ? t('group.suggested', 'Suggested payments (simplified)') : t('group.suggestedPlain', 'Suggested payments')}
        </h2>
        {group.debts.length === 0 ? (
          <p className="px-1 text-sm text-zinc-500">{t('group.allSettled', 'Everyone is settled up.')}</p>
        ) : (
          <Card>
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {group.debts.map((d, index) => (
                <li key={index} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                  <span className="flex-1">{t('group.debtLine', '{{from}} pays {{to}}', { from: name(d.from), to: name(d.to) })}</span>
                  <span className="font-semibold tabular">{money(d.amount, d.currency)}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>
      <ShareCreditsToggle groupId={group.id} />
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        <a
          href={`/api/groups/${group.id}/export.csv`}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline dark:text-brand-200"
          download
        >
          <Download className="size-4" />
          {t('group.export', 'Export as spreadsheet (CSV)')}
        </a>
        <button
          type="button"
          onClick={() => setImporting(true)}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline dark:text-brand-200"
        >
          <FileUp className="size-4" />
          {t('group.importStatement', 'Add from a card statement')}
        </button>
      </div>
      {importing && <StatementImportDialog group={group} meId={meId} onClose={() => setImporting(false)} />}
    </div>
  );
}

/** Let the other members of this group use my receipt credits (off unless turned on). */
function ShareCreditsToggle({ groupId }: { groupId: string }) {
  const t = useT();
  const ai = useAiStatus(groupId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Shown to anyone with credits, and to anyone already sharing (so they can turn it off).
  if (!ai.data || ai.data.sharing == null || (ai.data.credits <= 0 && !ai.data.sharing)) return null;
  const change = async (on: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/ai/sponsor/${groupId}`, { method: 'PUT', json: { enabled: on } });
      await queryClient.invalidateQueries({ queryKey: ['ai'] });
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="p-3">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium">{t('group.shareCredits', 'Share my receipt credits with this group')}</p>
          <p className="text-xs text-zinc-500">
            {t('group.shareCreditsBody', 'When someone here is out of credits, their receipt scans use yours. One credit per receipt. You have {{count}}.', { count: ai.data.credits })}
          </p>
        </div>
        <Toggle checked={ai.data.sharing} disabled={busy} onChange={(on) => void change(on)} label={t('group.shareCredits', 'Share my receipt credits with this group')} />
      </div>
      <ErrorNote>{error}</ErrorNote>
    </Card>
  );
}

function Whiteboard({ group }: { group: Group }) {
  const t = useT();
  const toast = useToast();
  const [text, setText] = useState(group.whiteboard ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = text !== (group.whiteboard ?? '');
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/groups/${group.id}`, { method: 'PATCH', json: { whiteboard: text || null } });
      await refreshAll();
      toast.show(t('group.whiteboardSaved', 'Whiteboard saved'));
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-zinc-500">{t('group.whiteboardBody', 'Shared notes for everyone in the group: the Wi-Fi password, the house rules, the trip plan.')}</p>
      <Textarea value={text} onChange={(e) => setText(e.target.value)} className="min-h-64 font-mono text-[13px]" maxLength={10000} />
      <ErrorNote>{error}</ErrorNote>
      <Button variant="primary" busy={busy} disabled={!dirty} onClick={() => void save()}>
        {t('common.save', 'Save')}
      </Button>
    </div>
  );
}

function Deleted({ groupId, people }: { groupId: string; people: Map<string, User> }) {
  const t = useT();
  const deleted = useGroupExpenses(groupId, true);
  if (deleted.isPending) return <PageLoading />;
  return (
    <ExpenseList
      expenses={deleted.data ?? []}
      people={people}
      emptyTitle={t('group.noDeleted', 'Nothing deleted')}
      emptyBody={t('group.noDeletedBody', 'Deleted expenses stay here, so anyone in the group can restore them.')}
    />
  );
}

function SettingsDialog({ group, onClose }: { group: Group; onClose: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!confirm) {
    return (
      <>
        <GroupForm group={group} onClose={onClose} />
        <div className="fixed inset-x-0 bottom-4 z-[55] flex justify-center sm:bottom-8">
          <Button variant="ghost" className="bg-white text-red-600 shadow ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-700" icon={<Trash2 className="size-4" />} onClick={() => setConfirm(true)}>
            {t('group.delete', 'Delete group')}
          </Button>
        </div>
      </>
    );
  }
  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/groups/${group.id}`, { method: 'DELETE' });
      await refreshAll();
      onClose();
      toast.show(t('group.deleted', 'Deleted “{{name}}”', { name: group.name }), {
        action: {
          label: t('common.undo', 'Undo'),
          run: async () => {
            await api(`/api/groups/${group.id}/restore`, { json: {} });
            await refreshAll();
          },
        },
      });
      await navigate({ to: '/groups' });
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('group.deleteTitle', 'Delete “{{name}}”?', { name: group.name })}
      footer={
        <>
          <Button variant="ghost" onClick={() => setConfirm(false)}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button variant="danger" busy={busy} onClick={() => void remove()}>
            {t('group.delete', 'Delete group')}
          </Button>
        </>
      }
    >
      <p className="text-sm text-zinc-600 dark:text-zinc-300">
        {t('group.deleteBody', 'The group and its expenses disappear for every member. Its balances stop counting. Any member can undo this right after.')}
      </p>
      <ErrorNote>{error}</ErrorNote>
    </Dialog>
  );
}

function MembersDialog({ group, meId, onClose, onInvite }: { group: Group; meId: string; onClose: () => void; onInvite: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const toast = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() && !email.trim()) return;
    setBusy('add');
    setError(null);
    try {
      const person = email.trim() ? { email: email.trim(), ...(name.trim() ? { name: name.trim() } : {}) } : { name: name.trim() };
      await api(`/api/groups/${group.id}/members`, { json: { people: [person] } });
      setName('');
      setEmail('');
      await refreshAll();
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (userId: string) => {
    setBusy(userId);
    setError(null);
    try {
      await api(`/api/groups/${group.id}/members/${userId}`, { method: 'DELETE' });
      await refreshAll();
      if (userId === meId) {
        onClose();
        toast.show(t('group.left', 'You left “{{name}}”', { name: group.name }));
        await navigate({ to: '/groups' });
      }
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'not_settled' ? t('group.notSettled', 'Only people who are settled up in this group can leave or be removed.') : messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open onClose={onClose} title={t('group.members', 'Members')}>
      <div className="space-y-4">
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {group.members.map((m) => {
            const settled = m.balance.every((b) => b.amount === 0);
            return (
              <li key={m.id} className="flex items-center gap-3 py-2.5">
                <Avatar name={m.name} id={m.id} />
                <span className="flex-1 text-sm">
                  <span className="font-medium">{m.id === meId ? t('common.you', 'You') : m.name}</span>
                  {m.email && <span className="block text-xs text-zinc-500">{m.email}</span>}
                </span>
                {m.id === meId ? (
                  <Button size="sm" variant="ghost" icon={<LogOut className="size-4" />} busy={busy === m.id} disabled={!settled} title={settled ? undefined : t('group.settleFirst', 'Settle up first')} onClick={() => void remove(m.id)}>
                    {t('group.leave', 'Leave')}
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" busy={busy === m.id} disabled={!settled} title={settled ? undefined : t('group.settleFirst', 'Settle up first')} onClick={() => void remove(m.id)}>
                    {t('common.remove', 'Remove')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        <form onSubmit={(e) => void add(e)} className="space-y-2 rounded-2xl bg-zinc-50 p-3 dark:bg-zinc-800/50">
          <p className="text-sm font-medium">{t('group.addMember', 'Add someone')}</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('groups.memberName', 'Name')} />
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('groups.memberEmail', 'Email (optional)')} />
            <Button type="submit" busy={busy === 'add'} disabled={!name.trim() && !email.trim()}>
              {t('common.add', 'Add')}
            </Button>
          </div>
        </form>
        <Button variant="secondary" className="w-full" icon={<Link2 className="size-4" />} onClick={onInvite}>
          {t('group.inviteLink', 'Invite with a link')}
        </Button>
        <ErrorNote>{error}</ErrorNote>
      </div>
    </Dialog>
  );
}

function InviteDialog({ group, onClose }: { group: Group; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const make = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ url: string }>(`/api/groups/${group.id}/invite`, { json: {} });
      setLink(result.url);
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async () => {
    setBusy(true);
    try {
      await api(`/api/groups/${group.id}/invite`, { method: 'DELETE' });
      setLink(null);
      toast.show(t('group.linkOff', 'Invite link turned off'));
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={t('group.inviteLink', 'Invite with a link')}>
      <div className="space-y-4">
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          {t('group.inviteBody', 'Anyone with the link can join “{{name}}” for 30 days. Making a new link turns the old one off.', { name: group.name })}
        </p>
        {link ? (
          <div className="flex gap-2">
            <Input readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
            <Button
              icon={<Copy className="size-4" />}
              onClick={() => {
                void navigator.clipboard.writeText(link);
                toast.show(t('group.copied', 'Link copied'));
              }}
            >
              {t('common.copy', 'Copy')}
            </Button>
          </div>
        ) : null}
        <div className="flex gap-2">
          <Button variant="primary" busy={busy} onClick={() => void make()}>
            {link ? t('group.newLink', 'Make a new link') : t('group.makeLink', 'Make a link')}
          </Button>
          {link && (
            <Button variant="ghost" busy={busy} onClick={() => void revoke()}>
              {t('group.turnOff', 'Turn link off')}
            </Button>
          )}
        </div>
        <ErrorNote>{error}</ErrorNote>
      </div>
    </Dialog>
  );
}
