import { parseQuickAdd } from '@opensplit/core';
import { useNavigate } from '@tanstack/react-router';
import { Plus, Search, User, Users } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { money } from '../lib/format';
import { useT } from '../lib/i18n';
import { useAllExpenses, useFriends, useGroups } from '../lib/query';
import { useApp } from './app-context';
import { cx } from './ui';

interface Entry {
  key: string;
  icon: ReactNode;
  label: ReactNode;
  hint?: string;
  run: () => void;
}

/**
 * Cmd-K: type to find a group, friend or expense, or type a whole expense
 * ("Dinner 84.20 with Sam") and press Enter to open it in the form.
 */
export function CommandMenu({ onClose }: { onClose: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const { addExpense, openExpense } = useApp();
  const groups = useGroups().data ?? [];
  const friends = useFriends().data ?? [];
  const expenses = useAllExpenses().data ?? [];
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  const entries = useMemo<Entry[]>(() => {
    const q = text.trim().toLowerCase();
    const out: Entry[] = [];
    const parsed = q ? parseQuickAdd(text, friends) : null;
    if (parsed?.amount) {
      out.push({
        key: 'quick',
        icon: <Plus className="size-4 text-brand-700 dark:text-brand-300" />,
        label: (
          <span>
            {t('command.add', 'Add')} <b>{parsed.description || t('command.expense', 'expense')}</b> · {parsed.amount}
            {parsed.withIds.length > 0 && ` · ${t('command.with', 'with')} ${parsed.withIds.map((id) => friends.find((f) => f.id === id)?.name.split(' ')[0]).join(', ')}`}
          </span>
        ),
        hint: '↵',
        run: () => addExpense({ text }),
      });
    } else {
      out.push({ key: 'new', icon: <Plus className="size-4 text-brand-700 dark:text-brand-300" />, label: t('command.newExpense', 'Add an expense'), hint: 'N', run: () => addExpense({ text }) });
    }
    if (q) {
      for (const g of groups.filter((g) => g.name.toLowerCase().includes(q)).slice(0, 5)) {
        out.push({ key: `g-${g.id}`, icon: <Users className="size-4" />, label: g.name, hint: t('command.group', 'Group'), run: () => void navigate({ to: '/groups/$groupId', params: { groupId: g.id } }) });
      }
      for (const f of friends.filter((f) => f.name.toLowerCase().includes(q)).slice(0, 5)) {
        out.push({ key: `f-${f.id}`, icon: <User className="size-4" />, label: f.name, hint: t('command.friend', 'Friend'), run: () => void navigate({ to: '/friends/$friendId', params: { friendId: f.id } }) });
      }
      for (const e of expenses.filter((e) => e.description.toLowerCase().includes(q) || (e.notes ?? '').toLowerCase().includes(q)).slice(0, 8)) {
        out.push({
          key: `e-${e.id}`,
          icon: <Search className="size-4" />,
          label: (
            <span>
              {e.description} <span className="text-zinc-500">· {money(e.total, e.currency)}</span>
            </span>
          ),
          hint: e.date,
          run: () => openExpense(e.id),
        });
      }
    }
    return out;
  }, [text, groups, friends, expenses, t, addExpense, openExpense, navigate]);

  useEffect(() => setActive(0), [text]);

  const choose = (entry: Entry | undefined) => {
    if (!entry) return;
    onClose();
    entry.run();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]">
      <div className="absolute inset-0 bg-zinc-950/40 backdrop-blur-[2px]" onClick={onClose} aria-hidden />
      <div role="dialog" aria-modal="true" aria-label={t('command.title', 'Search or quick add')} className="relative w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-zinc-900">
        <div className="flex items-center gap-3 border-b border-zinc-100 px-4 dark:border-zinc-800">
          <Search className="size-5 text-zinc-400" />
          <input
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((i) => Math.min(i + 1, entries.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((i) => Math.max(i - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                choose(entries[active]);
              }
            }}
            placeholder={t('command.placeholder', 'Try “Dinner 84.20 with Sam” or search')}
            className="h-14 flex-1 bg-transparent text-base outline-none placeholder:text-zinc-400"
          />
        </div>
        <ul className="max-h-80 overflow-y-auto p-2">
          {entries.map((entry, index) => (
            <li key={entry.key}>
              <button
                type="button"
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(entry)}
                className={cx('flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm', index === active && 'bg-zinc-100 dark:bg-zinc-800')}
              >
                {entry.icon}
                <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                {entry.hint && <span className="text-xs text-zinc-400">{entry.hint}</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
