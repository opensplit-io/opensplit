import { CURRENCIES } from '@opensplit/core';
import { Link, useNavigate } from '@tanstack/react-router';
import { Home, Plane, Plus, Trash2, Users, Heart, Shapes } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { PageHeader } from '../components/layout';
import { BalanceText, Button, Dialog, Empty, ErrorNote, Field, Input, PageLoading, Segmented, Select, Toggle } from '../components/ui';
import { api } from '../lib/api';
import { messageFor } from '../lib/errors';
import { useT } from '../lib/i18n';
import { refreshAll, useGroups } from '../lib/query';
import type { DefaultSplit, Group, GroupType } from '../lib/types';

export const GROUP_ICONS: Record<GroupType, ReactNode> = {
  home: <Home className="size-5" />,
  trip: <Plane className="size-5" />,
  couple: <Heart className="size-5" />,
  other: <Shapes className="size-5" />,
};

export function GroupsPage() {
  const t = useT();
  const groups = useGroups();
  const [creating, setCreating] = useState(false);
  return (
    <div>
      <PageHeader
        title={t('groups.title', 'Groups')}
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
            {t('groups.new', 'New group')}
          </Button>
        }
      />
      {groups.isPending ? (
        <PageLoading />
      ) : (groups.data ?? []).length === 0 ? (
        <Empty icon={<Users className="size-10" />} title={t('groups.none', 'No groups yet')}>
          {t('groups.noneBody', 'A group keeps the expenses of a home, a trip or a couple together, and can simplify who pays whom.')}
        </Empty>
      ) : (
        <ul className="divide-y divide-zinc-100 overflow-hidden rounded-2xl bg-white ring-1 ring-zinc-200/80 dark:divide-zinc-800 dark:bg-zinc-900 dark:ring-zinc-800">
          {groups.data!.map((g) => (
            <li key={g.id}>
              <Link to="/groups/$groupId" params={{ groupId: g.id }} className="flex items-center gap-3 px-3 py-3.5 hover:bg-zinc-50 dark:hover:bg-zinc-800/60">
                <span className="flex size-11 items-center justify-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200">{GROUP_ICONS[g.type]}</span>
                <span className="flex-1 truncate font-medium">{g.name}</span>
                <BalanceText amounts={g.balance} owedLabel={t('groups.youAreOwed', 'you are owed')} oweLabel={t('groups.youOwe', 'you owe')} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {creating && <GroupForm onClose={() => setCreating(false)} />}
    </div>
  );
}

interface MemberRow {
  key: number;
  name: string;
  email: string;
}

/** Create a group, or edit its settings when `group` is given. */
export function GroupForm({ group, onClose }: { group?: Group; onClose: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const [name, setName] = useState(group?.name ?? '');
  const [type, setType] = useState<GroupType>(group?.type ?? 'trip');
  const [simplify, setSimplify] = useState(group?.simplifyDebts ?? true);
  const [currency, setCurrency] = useState(group?.defaultCurrency ?? '');
  const [members, setMembers] = useState<MemberRow[]>(group ? [] : [{ key: 1, name: '', email: '' }]);
  const [splitKind, setSplitKind] = useState<'none' | DefaultSplit['kind']>(group?.defaultSplit?.kind ?? 'none');
  const [splitValues, setSplitValues] = useState<Record<string, string>>(group?.defaultSplit?.values ?? {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const people = members
        .filter((m) => m.name.trim() || m.email.trim())
        .map((m) => (m.email.trim() ? { email: m.email.trim(), ...(m.name.trim() ? { name: m.name.trim() } : {}) } : { name: m.name.trim() }));
      if (group) {
        const defaultSplit =
          splitKind === 'none'
            ? null
            : {
                kind: splitKind,
                values: Object.fromEntries(
                  Object.entries(splitValues)
                    .map(([user, value]): [string, string] => [user, value.trim().replace(',', '.')])
                    .filter(([user, value]) => value !== '' && group.members.some((m) => m.id === user)),
                ),
              };
        await api(`/api/groups/${group.id}`, {
          method: 'PATCH',
          json: { name: name.trim(), type, simplifyDebts: simplify, defaultCurrency: currency || null, defaultSplit },
        });
        await refreshAll();
        onClose();
      } else {
        const created = await api<Group>('/api/groups', {
          json: { name: name.trim(), type, simplifyDebts: simplify, defaultCurrency: currency || null, members: people },
        });
        await refreshAll();
        onClose();
        await navigate({ to: '/groups/$groupId', params: { groupId: created.id } });
      }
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
      title={group ? t('groups.settings', 'Group settings') : t('groups.new', 'New group')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button variant="primary" busy={busy} onClick={(e) => void submit(e as unknown as FormEvent)} disabled={!name.trim()}>
            {group ? t('common.save', 'Save') : t('groups.create', 'Create group')}
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <Field label={t('groups.name', 'Group name')}>{(id) => <Input id={id} autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t('groups.namePlaceholder', 'Lisbon trip')} maxLength={100} />}</Field>
        <div className="space-y-1.5">
          <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t('groups.type', 'Type')}</p>
          <Segmented
            value={type}
            onChange={setType}
            options={[
              { value: 'home', label: t('groups.home', 'Home') },
              { value: 'trip', label: t('groups.trip', 'Trip') },
              { value: 'couple', label: t('groups.couple', 'Couple') },
              { value: 'other', label: t('groups.other', 'Other') },
            ]}
          />
        </div>
        <div className="flex items-start justify-between gap-4 rounded-2xl bg-zinc-50 p-3 dark:bg-zinc-800/50">
          <div>
            <p className="text-sm font-medium">{t('groups.simplify', 'Simplify debts')}</p>
            <p className="text-xs text-zinc-500">{t('groups.simplifyBody', 'Combine debts so fewer payments settle the group. Nobody pays more in total.')}</p>
          </div>
          <Toggle checked={simplify} onChange={setSimplify} label={t('groups.simplify', 'Simplify debts')} />
        </div>
        <Field label={t('groups.currency', 'Default currency')}>
          {(id) => (
            <Select id={id} value={currency} onChange={(e) => setCurrency(e.target.value)}>
              <option value="">{t('groups.currencyMine', 'Each person’s own default')}</option>
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} ({c.symbol})
                </option>
              ))}
            </Select>
          )}
        </Field>
        {group && (
          <div className="space-y-2 rounded-2xl bg-zinc-50 p-3 dark:bg-zinc-800/50">
            <p className="text-sm font-medium">{t('groups.defaultSplit', 'Default split for new expenses')}</p>
            <p className="text-xs text-zinc-500">{t('groups.defaultSplitBody', 'For example rent 60/40, or one person who counts as two. You can still change it on each expense.')}</p>
            <Segmented
              value={splitKind}
              onChange={setSplitKind}
              options={[
                { value: 'none', label: t('groups.splitNone', 'Equally') },
                { value: 'percent', label: '%' },
                { value: 'shares', label: t('groups.splitShares', 'Shares') },
              ]}
            />
            {splitKind !== 'none' && splitKind !== 'equal' && (
              <div className="grid gap-2 sm:grid-cols-2">
                {group.members.map((m) => (
                  <label key={m.id} className="flex items-center gap-2 text-sm">
                    <span className="flex-1 truncate">{m.name}</span>
                    <Input
                      inputMode="decimal"
                      value={splitValues[m.id] ?? ''}
                      onChange={(e) => setSplitValues({ ...splitValues, [m.id]: e.target.value })}
                      placeholder={splitKind === 'shares' ? '1' : '0'}
                      aria-label={m.name}
                      className="w-24 py-1.5 text-right tabular"
                    />
                    <span className="w-10 text-xs text-zinc-400">{splitKind === 'percent' ? '%' : t('split.sharesUnit', 'shares')}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
        {!group && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t('groups.members', 'Members')}</p>
            <p className="text-xs text-zinc-500">{t('groups.membersBody', 'Add a name, an email, or both. People with an email get an invite.')}</p>
            {members.map((m, index) => (
              <div key={m.key} className="flex gap-2">
                <Input value={m.name} onChange={(e) => setMembers(members.map((x, i) => (i === index ? { ...x, name: e.target.value } : x)))} placeholder={t('groups.memberName', 'Name')} />
                <Input type="email" value={m.email} onChange={(e) => setMembers(members.map((x, i) => (i === index ? { ...x, email: e.target.value } : x)))} placeholder={t('groups.memberEmail', 'Email (optional)')} />
                <button type="button" aria-label={t('common.remove', 'Remove')} className="rounded-lg p-2 text-zinc-400 hover:text-red-600" onClick={() => setMembers(members.filter((_, i) => i !== index))}>
                  <Trash2 className="size-4" />
                </button>
              </div>
            ))}
            <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setMembers([...members, { key: Date.now(), name: '', email: '' }])}>
              {t('groups.addPerson', 'Add a person')}
            </Button>
          </div>
        )}
        <ErrorNote>{error}</ErrorNote>
        <button type="submit" className="hidden" />
      </form>
    </Dialog>
  );
}
