import { Link, useNavigate } from '@tanstack/react-router';
import { Download, FileUp, Upload } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { messageFor } from '../lib/errors';
import { money } from '../lib/format';
import { useT } from '../lib/i18n';
import { refreshAll } from '../lib/query';
import type { Group } from '../lib/types';
import { useToast } from './toast';
import { Avatar, Button, Dialog, ErrorNote, Field, Input, Select } from './ui';

async function readFile(file: File): Promise<string> {
  if (file.size > 5 * 1024 * 1024) throw new ApiError(413, 'file_too_large');
  return file.text();
}

function FilePicker({ accept, label, busy, onFile }: { accept: string; label: string; busy?: boolean; onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onFile(file);
          e.target.value = '';
        }}
      />
      <Button icon={<Upload className="size-4" />} busy={busy} onClick={() => input.current?.click()}>
        {label}
      </Button>
    </>
  );
}

// ------------------------------------------------------------ settings: backup, restore, Splitwise

interface SplitwisePreview {
  people: string[];
  expenses: number;
  payments: number;
  skipped: { line: number; reason: string }[];
  totals: { name: string; balance: { currency: string; amount: number }[] }[];
  first: string | null;
  last: string | null;
}

interface BackupFile {
  format: string;
  version: number;
  me: { key: string };
  groups: { name: string; expenses: unknown[] }[];
}

/** Settings: "Your data". Everything you put in, you can take out, and bring in from Splitwise. */
export function YourData() {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [splitwise, setSplitwise] = useState<{ text: string; filename: string; preview: SplitwisePreview } | null>(null);
  const [backup, setBackup] = useState<BackupFile | null>(null);

  const openSplitwise = async (file: File) => {
    setBusy('splitwise');
    setError(null);
    try {
      const text = await readFile(file);
      const preview = await api<SplitwisePreview>('/api/data/splitwise/preview', { body: new Blob([text], { type: 'text/csv' }) });
      setSplitwise({ text, filename: file.name, preview });
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  const openBackup = async (file: File) => {
    setBusy('restore');
    setError(null);
    try {
      const parsed = JSON.parse(await readFile(file)) as BackupFile;
      if (parsed.format !== 'opensplit-backup' || !Array.isArray(parsed.groups)) throw new ApiError(400, 'not_a_backup');
      setBackup(parsed);
    } catch (e) {
      setError(e instanceof SyntaxError ? messageFor(new ApiError(400, 'not_a_backup')) : messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  const done = async (groupId: string, imported: number) => {
    await refreshAll();
    toast.show(t('data.imported', 'Imported {{n}} expenses', { n: imported }));
    await navigate({ to: '/groups/$groupId', params: { groupId } });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <a href="/api/data/backup" download className="inline-flex">
          <Button icon={<Download className="size-4" />}>{t('data.backup', 'Download a backup (JSON)')}</Button>
        </a>
        <FilePicker accept="application/json,.json" label={t('data.restore', 'Restore a backup')} busy={busy === 'restore'} onFile={(f) => void openBackup(f)} />
        <FilePicker accept="text/csv,.csv" label={t('data.splitwise', 'Import from Splitwise')} busy={busy === 'splitwise'} onFile={(f) => void openSplitwise(f)} />
      </div>
      <p className="text-xs text-zinc-500">
        {t('data.splitwiseHint', 'In Splitwise, open a group, choose “Export as spreadsheet”, then pick that file here. Each import becomes a new group; nothing you have now changes.')}
      </p>
      <ErrorNote>{error}</ErrorNote>
      {splitwise && <SplitwiseDialog file={splitwise} onClose={() => setSplitwise(null)} onDone={done} />}
      {backup && <RestoreDialog backup={backup} onClose={() => setBackup(null)} onDone={done} />}
    </div>
  );
}

function SplitwiseDialog({
  file,
  onClose,
  onDone,
}: {
  file: { text: string; filename: string; preview: SplitwisePreview };
  onClose: () => void;
  onDone: (groupId: string, imported: number) => Promise<void>;
}) {
  const t = useT();
  const p = file.preview;
  const [me, setMe] = useState('');
  // "porto-trip_2026-11-30_export.csv" -> "porto trip". Remove the date before dashes become spaces.
  const [name, setName] = useState(
    file.filename
      .replace(/\.csv$/i, '')
      .replace(/\d{4}-\d{2}-\d{2}/g, '')
      .replace(/export/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Splitwise',
  );
  const [emails, setEmails] = useState<string[]>(() => p.people.map(() => ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams({ me, name, emails: emails.join(',') });
      const result = await api<{ groupId: string; imported: number }>(`/api/data/splitwise?${params}`, { body: new Blob([file.text], { type: 'text/csv' }) });
      onClose();
      await onDone(result.groupId, result.imported);
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={t('data.splitwiseTitle', 'Import from Splitwise')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button variant="primary" busy={busy} disabled={me === '' || !name.trim()} onClick={() => void run()}>
            {t('data.importN', 'Import {{n}} expenses', { n: p.expenses })}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          {t('data.splitwiseFound', '{{n}} expenses and payments from {{first}} to {{last}}.', { n: p.expenses, first: p.first ?? '?', last: p.last ?? '?' })}
          {p.skipped.length > 0 && ` ${t('data.skipped', '{{n}} lines could not be read and will be left out.', { n: p.skipped.length })}`}
        </p>
        <Field label={t('data.groupName', 'New group name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />}</Field>
        <div>
          <p className="mb-2 text-sm font-medium">{t('data.whoAreYou', 'Which one is you?')}</p>
          <ul className="divide-y divide-zinc-100 rounded-2xl ring-1 ring-zinc-200 dark:divide-zinc-800 dark:ring-zinc-800">
            {p.people.map((person, i) => {
              const total = p.totals[i]?.balance ?? [];
              return (
                <li key={i} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                  <label className="flex flex-1 items-center gap-2">
                    <input type="radio" name="splitwise-me" checked={me === String(i)} onChange={() => setMe(String(i))} className="accent-brand-500" />
                    <Avatar name={person} size="sm" />
                    <span className="font-medium">{person}</span>
                    <span className="text-xs text-zinc-500">{total.length === 0 ? t('data.settled', 'settled up') : total.map((b) => money(b.amount, b.currency)).join(', ')}</span>
                  </label>
                  {me !== String(i) && (
                    <Input
                      type="email"
                      aria-label={t('data.emailFor', 'Email for {{name}}', { name: person })}
                      placeholder={t('data.emailOptional', 'Email (optional)')}
                      value={emails[i] ?? ''}
                      onChange={(e) => setEmails(emails.map((x, j) => (j === i ? e.target.value : x)))}
                      className="w-56 py-1.5"
                    />
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-xs text-zinc-500">{t('data.emailHint', 'With an email, people who already use OpenSplit are linked, and others can claim their balance when they sign up.')}</p>
        </div>
        <ErrorNote>{error}</ErrorNote>
      </div>
    </Dialog>
  );
}

function RestoreDialog({ backup, onClose, onDone }: { backup: BackupFile; onClose: () => void; onDone: (groupId: string, imported: number) => Promise<void> }) {
  const t = useT();
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ groupId: string; imported: number }>('/api/data/restore', {
        json: { format: backup.format, version: backup.version, me: backup.me, group: backup.groups[index] },
      });
      onClose();
      await onDone(result.groupId, result.imported);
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
      title={t('data.restoreTitle', 'Restore a group')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button variant="primary" busy={busy} disabled={backup.groups.length === 0} onClick={() => void run()}>
            {t('data.restoreCta', 'Restore')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {backup.groups.length === 0 ? (
          <p className="text-sm text-zinc-500">{t('data.noGroups', 'This backup has no groups.')}</p>
        ) : (
          <Field label={t('data.whichGroup', 'Which group')}>
            {(id) => (
              <Select id={id} value={String(index)} onChange={(e) => setIndex(Number(e.target.value))}>
                {backup.groups.map((g, i) => (
                  <option key={i} value={i}>
                    {g.name} ({g.expenses.length})
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <p className="text-xs text-zinc-500">{t('data.restoreHint', 'The group comes back as a new group named “(restored)”. The group you have now is not changed.')}</p>
        <ErrorNote>{error}</ErrorNote>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------ group: import a card or bank statement

interface StatementLine {
  id: string;
  date: string;
  description: string;
  amount: string;
  currency: string | null;
  category: string;
}

/** Pick purchases from a card or bank statement and add them to the group, split equally. */
export function StatementImportDialog({ group, meId, onClose }: { group: Group; meId: string; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [lines, setLines] = useState<StatementLine[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [currency, setCurrency] = useState(group.defaultCurrency ?? 'USD');
  const [participants, setParticipants] = useState<Set<string>>(() => new Set(group.members.map((m) => m.id)));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const purchases = useMemo(() => (lines ?? []).filter((l) => l.amount.startsWith('-')), [lines]);

  const open = async (file: File) => {
    setBusy('read');
    setError(null);
    try {
      const text = await readFile(file);
      const params = new URLSearchParams({ filename: file.name, currency });
      const result = await api<{ transactions: StatementLine[] }>(`/api/data/statement/preview?${params}`, { body: new Blob([text], { type: 'text/plain' }) });
      setLines(result.transactions);
      setChosen(new Set());
      const found = result.transactions.find((l) => l.currency)?.currency;
      if (found) setCurrency(found);
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setBusy('save');
    setError(null);
    try {
      const transactions = purchases
        .filter((l) => chosen.has(l.id))
        .map((l) => ({ date: l.date, description: l.description.slice(0, 200), amount: l.amount, currency: l.currency ?? currency, category: l.category }));
      const result = await api<{ created: number; failed: unknown[] }>('/api/data/statement', { json: { groupId: group.id, participants: [...participants], transactions } });
      await refreshAll();
      toast.show(t('data.statementDone', 'Added {{n}} expenses', { n: result.created }));
      onClose();
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={t('data.statementTitle', 'Add from a card statement')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button variant="primary" busy={busy === 'save'} disabled={chosen.size === 0 || participants.size === 0} onClick={() => void save()}>
            {t('data.addN', 'Add {{n}} expenses', { n: chosen.size })}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!lines ? (
          <div className="space-y-3 text-sm">
            <p className="text-zinc-600 dark:text-zinc-300">
              {t('data.statementBody', 'Download a statement from your bank or card as CSV, OFX or QFX. Pick the purchases to share; each one is paid by you and split equally. The file stays private: only the lines you pick are saved.')}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <FilePicker accept=".csv,.ofx,.qfx,text/csv" label={t('data.chooseStatement', 'Choose a file')} busy={busy === 'read'} onFile={(f) => void open(f)} />
              <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500">
                <FileUp className="size-4" /> CSV · OFX · QFX
              </span>
            </div>
          </div>
        ) : purchases.length === 0 ? (
          <p className="text-sm text-zinc-500">{t('data.noPurchases', 'No purchases found in that file.')}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-zinc-500">{t('data.splitWith', 'Split with')}</span>
              {group.members.map((m) => (
                <label key={m.id} className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 ring-1 ring-zinc-200 dark:ring-zinc-700">
                  <input type="checkbox" checked={participants.has(m.id)} onChange={() => setParticipants(toggle(participants, m.id))} className="accent-brand-500" />
                  {m.id === meId ? t('common.you', 'You') : m.name.split(' ')[0]}
                </label>
              ))}
            </div>
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span>{t('data.purchasesFound', '{{n}} purchases', { n: purchases.length })}</span>
              <button type="button" className="text-brand-700 dark:text-brand-300 hover:underline" onClick={() => setChosen(chosen.size === purchases.length ? new Set() : new Set(purchases.map((l) => l.id)))}>
                {chosen.size === purchases.length ? t('data.none', 'Select none') : t('data.all', 'Select all')}
              </button>
            </div>
            <ul className="max-h-[50vh] divide-y divide-zinc-100 overflow-y-auto rounded-2xl ring-1 ring-zinc-200 dark:divide-zinc-800 dark:ring-zinc-800">
              {purchases.map((l) => (
                <li key={l.id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                    <input type="checkbox" checked={chosen.has(l.id)} onChange={() => setChosen(toggle(chosen, l.id))} className="accent-brand-500" />
                    <span className="w-24 shrink-0 text-xs text-zinc-500 tabular">{l.date}</span>
                    <span className="min-w-0 flex-1 truncate">{l.description}</span>
                    <span className="font-medium tabular">
                      {l.amount.replace(/^-/, '')} {l.currency ?? currency}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
        <ErrorNote>{error}</ErrorNote>
        <p className="text-xs text-zinc-400">
          <Link to="/settings" className="hover:underline">
            {t('data.moreImports', 'Moving from Splitwise? Import a whole group in Settings.')}
          </Link>
        </p>
      </div>
    </Dialog>
  );
}
