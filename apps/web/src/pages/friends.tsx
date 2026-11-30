import { Link } from '@tanstack/react-router';
import { Plus, Trash2, UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { PageHeader } from '../components/layout';
import { Avatar, BalanceText, Button, Dialog, Empty, ErrorNote, Input, PageLoading } from '../components/ui';
import { api } from '../lib/api';
import { messageFor } from '../lib/errors';
import { useT } from '../lib/i18n';
import { refreshAll, useFriends } from '../lib/query';

export function FriendsPage() {
  const t = useT();
  const friends = useFriends();
  const [adding, setAdding] = useState(false);
  const list = friends.data ?? [];
  return (
    <div>
      <PageHeader
        title={t('friends.title', 'Friends')}
        actions={
          <Button variant="primary" icon={<UserPlus className="size-4" />} onClick={() => setAdding(true)}>
            {t('friends.add', 'Add friends')}
          </Button>
        }
      />
      {friends.isPending ? (
        <PageLoading />
      ) : list.length === 0 ? (
        <Empty icon={<UserPlus className="size-10" />} title={t('friends.none', 'No friends yet')}>
          {t('friends.noneBody', 'Add a friend by email to split costs outside a group. People in your groups appear here too.')}
        </Empty>
      ) : (
        <ul className="divide-y divide-zinc-100 overflow-hidden rounded-2xl bg-white ring-1 ring-zinc-200/80 dark:divide-zinc-800 dark:bg-zinc-900 dark:ring-zinc-800">
          {list.map((f) => (
            <li key={f.id}>
              <Link to="/friends/$friendId" params={{ friendId: f.id }} className="flex items-center gap-3 px-3 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/60">
                <Avatar name={f.name} id={f.id} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{f.name}</span>
                  {f.isPlaceholder && <span className="block text-xs text-zinc-400">{f.email ? t('friends.invited', 'invited') : t('friends.noAccount', 'no account yet')}</span>}
                </span>
                <BalanceText amounts={f.balance} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {adding && <AddFriends onClose={() => setAdding(false)} />}
    </div>
  );
}

interface Row {
  key: number;
  name: string;
  email: string;
}

function AddFriends({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [rows, setRows] = useState<Row[]>([{ key: 1, name: '', email: '' }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const filled = rows.filter((r) => r.name.trim() || r.email.trim());
  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (filled.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      await api('/api/friends', {
        json: {
          people: filled.map((r) => (r.email.trim() ? { email: r.email.trim(), ...(r.name.trim() ? { name: r.name.trim() } : {}) } : { name: r.name.trim() })),
        },
      });
      await refreshAll();
      onClose();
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
      title={t('friends.add', 'Add friends')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button variant="primary" busy={busy} disabled={filled.length === 0} onClick={() => void submit()}>
            {t('friends.addN', 'Add {{n}}', { n: filled.length || '' })}
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => void submit(e)} className="space-y-2">
        <p className="text-sm text-zinc-500">{t('friends.addBody', 'Friends with an email get an invite. You can split with someone by name only, and add their email later.')}</p>
        {rows.map((r, index) => (
          <div key={r.key} className="flex gap-2">
            <Input value={r.name} onChange={(e) => setRows(rows.map((x, i) => (i === index ? { ...x, name: e.target.value } : x)))} placeholder={t('groups.memberName', 'Name')} autoFocus={index === 0} />
            <Input type="email" value={r.email} onChange={(e) => setRows(rows.map((x, i) => (i === index ? { ...x, email: e.target.value } : x)))} placeholder={t('friends.email', 'Email')} />
            <button type="button" aria-label={t('common.remove', 'Remove')} className="rounded-lg p-2 text-zinc-400 hover:text-red-600" onClick={() => setRows(rows.filter((_, i) => i !== index))}>
              <Trash2 className="size-4" />
            </button>
          </div>
        ))}
        <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setRows([...rows, { key: Date.now(), name: '', email: '' }])}>
          {t('friends.another', 'Another person')}
        </Button>
        <ErrorNote>{error}</ErrorNote>
        <button type="submit" className="hidden" />
      </form>
    </Dialog>
  );
}
