import { CURRENCIES, formatAmount, parseAmount } from '@opensplit/core';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { ArrowLeft, Camera, Copy, CreditCard, MessageCircle, Mic, Pencil, Plus, QrCode, Sparkles, Square, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { renderSVG } from 'uqr';
import { useApp } from '../components/app-context';
import { PageHeader } from '../components/layout';
import { useToast } from '../components/toast';
import { Avatar, Button, Card, cx, Dialog, ErrorNote, Field, Input, PageLoading, Select, Textarea } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { startTopUp } from '../lib/billing';
import { codeMessage, messageFor } from '../lib/errors';
import { money, today } from '../lib/format';
import { applyToField, useDictation } from '../lib/dictation';
import { useT } from '../lib/i18n';
import { prepareImage } from '../lib/image';
import { queryClient, refreshAll, useAiStatus, useBilling, useReceipt } from '../lib/query';
import type { Receipt, ReceiptExtra, User } from '../lib/types';

/** A nod to the Japan trip. The names must match the people on the receipt. */
const WORDS_PLACEHOLDER = 'e.g. Sara had oolong tea, Ray had oil noodles, Kevin had a beer, Chad had the hot potato, Dan had a yuzu cocktail';

/**
 * Split a receipt. Everyone in the group can open this page on their own
 * phone (share the link or the QR code) and tap what they had; the page
 * updates live. One person can also claim for others: pick a person at the top,
 * then tap items ("paint mode"). AI can read the photo and turn
 * "Ben and I shared the nachos" into claims; typing the items is always free.
 */
export function ReceiptPage() {
  const t = useT();
  const { receiptId } = useParams({ from: '/app/receipts/$receiptId' });
  const query = useReceipt(receiptId);
  if (query.isPending) return <PageLoading />;
  if (!query.data) {
    return (
      <div className="py-10 text-center">
        <ErrorNote>{messageFor(query.error)}</ErrorNote>
        <Link to="/" className="mt-4 inline-block text-sm text-brand-700 dark:text-brand-300 hover:underline">
          {t('receipt.home', 'Go to the dashboard')}
        </Link>
      </div>
    );
  }
  return <ReceiptView receipt={query.data} />;
}

function ReceiptView({ receipt: r }: { receipt: Receipt }) {
  const t = useT();
  const { me, openExpense } = useApp();
  const toast = useToast();
  const navigate = useNavigate();
  const ai = useAiStatus(r.groupId);
  const [active, setActive] = useState(me.id);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'edit' | 'share' | 'save' | null>(null);
  const [words, setWords] = useState('');
  const dictation = useDictation();
  const wordsField = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  /** Dictate into the words field: at its cursor, or over its selection, like the iPhone keyboard. */
  const startDictation = () => {
    const field = wordsField.current;
    dictation.start({
      text: words,
      selectionStart: field?.selectionStart ?? words.length,
      selectionEnd: field?.selectionEnd ?? words.length,
      apply: (change) => applyToField(wordsField.current, setWords, change),
    });
  };
  /** While dictating, an edit or a cursor move tells dictation where the next words go. */
  const wordsEdited = (field: HTMLTextAreaElement) => {
    if (dictation.listening) dictation.userEdited(field.value, field.selectionStart, field.selectionEnd);
  };
  const people = useMemo(() => new Map(r.people.map((p) => [p.id, p])), [r.people]);
  const name = (id: string) => (id === me.id ? t('common.you', 'You') : (people.get(id)?.name.split(' ')[0] ?? '?'));
  const saved = r.status === 'saved';
  const aiOk = ai.data?.availability.available ?? false;
  const outOfCredits = !aiOk && ai.data?.availability.reason === 'credits_required';
  // Web top-ups need Stripe on this server; otherwise the apps sell the pack.
  const canBuy = useBilling().data?.stripe.available ?? false;
  /** Buy the pack, then come back to this receipt to sort it. */
  const topUp = async () => {
    setBusy('topup');
    setError(null);
    try {
      await startTopUp(`/receipts/${r.id}`);
    } catch (e) {
      setError(messageFor(e));
      setBusy(null);
    }
  };

  /** Run a call that returns the receipt, and show the new state at once. */
  const run = async (key: string, task: () => Promise<Receipt | null | void>, done?: string) => {
    setBusy(key);
    setError(null);
    try {
      const next = await task();
      if (next && typeof next === 'object' && 'items' in next) queryClient.setQueryData(['receipt', r.id], next);
      else await queryClient.invalidateQueries({ queryKey: ['receipt', r.id] });
      if (done) toast.show(done);
    } catch (e) {
      setError(messageFor(e));
      if (e instanceof ApiError && e.code === 'version_conflict') await queryClient.invalidateQueries({ queryKey: ['receipt', r.id] });
    } finally {
      setBusy(null);
    }
  };

  const tapItem = (item: Receipt['items'][number]) => {
    if (saved) return;
    const mine = item.claims.find((c) => c.userId === active);
    const units = mine ? Number(mine.weight) : 0;
    // One tap claims; for "3 beers" each tap adds one more, up to the count, then removes.
    const next = !mine ? '1' : item.quantity > 1 && units < item.quantity ? String(units + 1) : null;
    void run('claim', () => api<Receipt>(`/api/receipts/${r.id}/claims`, { method: 'PUT', json: { itemId: item.id, userId: active, weight: next } }));
  };

  const onPhoto = (file: File | undefined) => {
    if (!file) return;
    void run('upload', async () => {
      let blob: Blob;
      try {
        blob = await prepareImage(file);
      } catch {
        throw new ApiError(0, 'bad_image_type');
      }
      const next = await api<Receipt>(`/api/receipts/${r.id}/image`, { method: 'PUT', body: blob, contentType: blob.type || 'image/jpeg' });
      queryClient.setQueryData(['receipt', r.id], next);
      // Read it right away when AI is on and nothing was typed yet.
      if (aiOk && next.items.length === 0) {
        setBusy('scan');
        return api<Receipt>(`/api/receipts/${r.id}/scan`, { json: {} });
      }
      return next;
    });
  };

  const scan = () => void run('scan', () => api<Receipt>(`/api/receipts/${r.id}/scan`, { json: {} }), t('receipt.scanned', 'Receipt read. Check the items.'));

  const assign = (event: FormEvent) => {
    event.preventDefault();
    if (words.trim().length < 3) return;
    dictation.stop();
    void run('assign', async () => {
      const next = await api<Receipt & { assigned: number }>(`/api/receipts/${r.id}/assign`, { json: { text: words.trim() } });
      toast.show(t('receipt.assigned', 'Assigned {{n}} items', { n: next.assigned }));
      setWords('');
      return next;
    });
  };

  const remove = () =>
    void run('delete', async () => {
      await api(`/api/receipts/${r.id}`, { method: 'DELETE' });
      await refreshAll();
      await navigate(r.groupId ? { to: '/groups/$groupId', params: { groupId: r.groupId } } : { to: '/' });
      toast.show(t('receipt.deleted', 'Receipt deleted'));
    });

  const claimedShare = r.subtotal > 0 ? 1 - r.unclaimed / r.subtotal : 0;
  const mismatch = r.printedTotal !== null && r.items.length > 0 && r.printedTotal !== r.grandTotal;

  return (
    <div className="pb-28">
      <PageHeader
        leading={
          r.groupId ? (
            <Link to="/groups/$groupId" params={{ groupId: r.groupId }} aria-label={t('receipt.back', 'Back')} className="rounded-full p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800">
              <ArrowLeft className="size-5" />
            </Link>
          ) : undefined
        }
        title={r.merchant ?? t('receipt.title', 'Split a receipt')}
        subtitle={
          r.items.length > 0
            ? t('receipt.summary', '{{n}} items · total {{total}}', { n: r.items.length, total: money(r.grandTotal, r.currency) })
            : t('receipt.start', 'Add a photo, or type the items.')
        }
        actions={
          <>
            {!saved && r.items.length > 0 && (
              <Button icon={<QrCode className="size-4" />} onClick={() => setDialog('share')}>
                {t('receipt.share', 'Share')}
              </Button>
            )}
            {!saved && (
              <Button icon={<Pencil className="size-4" />} onClick={() => setDialog('edit')}>
                {r.items.length > 0 ? t('receipt.editItems', 'Edit items') : t('receipt.typeItems', 'Type items')}
              </Button>
            )}
          </>
        }
      />

      {saved && r.expenseId && (
        <Card className="mb-4 flex items-center justify-between gap-3 p-4 text-sm">
          <span>{t('receipt.savedNote', 'This receipt is saved as an expense.')}</span>
          <Button size="sm" onClick={() => openExpense(r.expenseId!)}>
            {t('receipt.openExpense', 'Open the expense')}
          </Button>
        </Card>
      )}

      {/* The photo and AI. */}
      {!saved && (
        <Card className="mb-4 flex flex-wrap items-center gap-3 p-3">
          {r.hasImage ? (
            <a href={`/api/receipts/${r.id}/image?v=${r.version}`} target="_blank" rel="noreferrer" className="shrink-0">
              <img src={`/api/receipts/${r.id}/image`} alt={t('receipt.photo', 'Receipt photo')} className="size-16 rounded-lg object-cover ring-1 ring-zinc-200 dark:ring-zinc-700" />
            </a>
          ) : (
            <span className="flex size-16 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-400 dark:bg-zinc-800">
              <Camera className="size-7" />
            </span>
          )}
          <div className="min-w-0 flex-1 text-sm">
            {busy === 'scan' ? (
              <p className="font-medium">{t('receipt.reading', 'Reading the receipt… this takes a few seconds.')}</p>
            ) : aiOk ? (
              <p className="text-zinc-600 dark:text-zinc-300">
                {ai.data?.availability.via === 'shared'
                  ? t('receipt.aiShared', 'Someone in this group shares their receipt scans with you. Take a photo and the items fill in by themselves.')
                  : ai.data?.availability.via === 'operator'
                    ? t('receipt.aiCredits', 'Take a photo and the items fill in by themselves. Uses 1 of your {{count}} receipt scans.', { count: ai.data.credits })
                    : t('receipt.aiOn', 'Take a photo and the items fill in by themselves.')}
              </p>
            ) : outOfCredits ? (
              <p className="text-zinc-600 dark:text-zinc-300">
                {t('receipt.aiTopUp', 'AI receipt sorting is out of credits. Top up {{credits}} receipt scans for {{price}}, once, or type the items (always free).', {
                  credits: ai.data?.pack.credits ?? 100,
                  price: ai.data?.pack.price ?? '$20',
                })}
              </p>
            ) : (
              <p className="text-zinc-500">{ai.data?.availability.reason ? codeMessage(ai.data.availability.reason) : t('receipt.aiOff', 'Type the items, then everyone taps what they had.')}</p>
            )}
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              onPhoto(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <div className="flex gap-2">
            <Button icon={<Camera className="size-4" />} busy={busy === 'upload'} onClick={() => fileInput.current?.click()}>
              {r.hasImage ? t('receipt.newPhoto', 'New photo') : t('receipt.addPhoto', 'Add photo')}
            </Button>
            {r.hasImage && aiOk && (
              <Button variant="primary" icon={<Sparkles className="size-4" />} busy={busy === 'scan'} onClick={scan}>
                {r.items.length > 0 ? t('receipt.readAgain', 'Read again') : t('receipt.read', 'Read it')}
              </Button>
            )}
            {outOfCredits && canBuy && (
              <Button variant="primary" icon={<CreditCard className="size-4" />} busy={busy === 'topup'} onClick={() => void topUp()}>
                {t('receipt.topUp', 'Top up')}
              </Button>
            )}
          </div>
        </Card>
      )}

      <ErrorNote>{error}</ErrorNote>
      {mismatch && (
        <p className="mb-4 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          {t('receipt.mismatch', 'The receipt says {{printed}}, but the items add up to {{sum}}. Check the items and the tip.', {
            printed: money(r.printedTotal!, r.currency),
            sum: money(r.grandTotal, r.currency),
          })}
        </p>
      )}

      {r.items.length > 0 && (
        <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
          <div className="space-y-3">
            {/* Who is claiming: you, or someone you claim for. */}
            {!saved && (
              <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label={t('receipt.claimingFor', 'Claiming for')}>
                <span className="text-xs text-zinc-500">{t('receipt.claimingFor', 'Claiming for')}</span>
                {r.people.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={active === p.id}
                    onClick={() => setActive(p.id)}
                    className={cx(
                      'inline-flex items-center gap-1.5 rounded-full py-1 pr-3 pl-1 text-sm ring-1 transition-colors',
                      active === p.id ? 'bg-brand-500 text-black ring-brand-500' : 'ring-zinc-200 hover:bg-zinc-50 dark:ring-zinc-700 dark:hover:bg-zinc-800',
                    )}
                  >
                    <Avatar name={p.name} id={p.id} size="sm" />
                    {p.id === me.id ? t('common.you', 'You') : p.name.split(' ')[0]}
                  </button>
                ))}
              </div>
            )}
            <p className="text-xs text-zinc-500">
              {active === me.id
                ? t('receipt.tapHint', 'Tap what you had. Tap more items to share them. For “3 beers”, tap again for each one.')
                : t('receipt.paintHint', 'Tap the items {{name}} had.', { name: name(active) })}
            </p>

            <ul className="divide-y divide-zinc-100 overflow-hidden rounded-2xl bg-white ring-1 ring-zinc-200/80 dark:divide-zinc-800 dark:bg-zinc-900 dark:ring-zinc-800">
              {r.items.map((item) => {
                const mine = item.claims.find((c) => c.userId === active);
                const nobody = item.claims.length === 0;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      disabled={saved}
                      aria-pressed={Boolean(mine)}
                      onClick={() => tapItem(item)}
                      className={cx(
                        'flex w-full items-center gap-3 px-3 py-3 text-left transition-colors',
                        mine ? 'bg-brand-50 dark:bg-brand-500/10' : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/60',
                        nobody && !saved && 'border-l-4 border-amber-400',
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {item.quantity > 1 && <span className="text-zinc-500">{item.quantity}× </span>}
                          {item.name}
                        </span>
                        <span className="mt-1 flex flex-wrap gap-1">
                          {item.claims.map((c) => (
                            <span key={c.userId} className="inline-flex items-center gap-1 rounded-full bg-zinc-100 py-0.5 pr-2 pl-0.5 text-xs dark:bg-zinc-800">
                              <Avatar name={people.get(c.userId)?.name ?? '?'} id={c.userId} size="sm" />
                              {name(c.userId)}
                              {item.quantity > 1 && c.weight !== '1' && <span className="text-zinc-500">×{c.weight}</span>}
                            </span>
                          ))}
                          {nobody && <span className="text-xs text-amber-600 dark:text-amber-400">{t('receipt.nobody', 'nobody yet')}</span>}
                        </span>
                      </span>
                      <span className="text-sm font-semibold tabular">{money(item.amount, r.currency)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>

            {r.extras.length > 0 && (
              <ul className="space-y-1 px-1 text-sm text-zinc-600 dark:text-zinc-300">
                {r.extras.map((e, i) => (
                  <li key={i} className="flex justify-between">
                    <span>{extraLabel(t, e)}</span>
                    <span className="tabular">{e.amount !== undefined ? money(parseAmount(e.amount, r.currency) * (e.kind === 'discount' ? -1 : 1), r.currency) : `${e.percent}%`}</span>
                  </li>
                ))}
                <li className="text-xs text-zinc-400">{t('receipt.extrasHint', 'Tax, tip and discounts are shared in proportion to what each person had.')}</li>
              </ul>
            )}

            {!saved && (
              <div className="flex flex-wrap gap-2">
                <Button
                  icon={<Plus className="size-4" />}
                  disabled={r.unclaimed === 0}
                  busy={busy === 'rest'}
                  onClick={() => void run('rest', () => api<Receipt>(`/api/receipts/${r.id}/split-rest`, { json: {} }))}
                >
                  {t('receipt.splitRest', 'Split the rest evenly')}
                </Button>
                <Button variant="ghost" className="text-red-600" icon={<Trash2 className="size-4" />} busy={busy === 'delete'} onClick={remove}>
                  {t('receipt.delete', 'Delete')}
                </Button>
              </div>
            )}

            {!saved && aiOk && (
              <form onSubmit={assign} className="space-y-2 rounded-2xl bg-zinc-50 p-3 dark:bg-zinc-800/50">
                <label htmlFor="assign-words" className="flex items-center gap-1.5 text-sm font-medium">
                  <MessageCircle className="size-4" />
                  {t('receipt.words', 'Or say who had what')}
                </label>
                <Textarea
                  ref={wordsField}
                  id="assign-words"
                  value={words}
                  onChange={(e) => {
                    setWords(e.target.value);
                    wordsEdited(e.target);
                  }}
                  onSelect={(e) => wordsEdited(e.currentTarget)}
                  placeholder={t('receipt.wordsPlaceholder', WORDS_PLACEHOLDER)}
                  className="min-h-20"
                  maxLength={2000}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="submit" size="sm" icon={<Sparkles className="size-4" />} busy={busy === 'assign'} disabled={words.trim().length < 3}>
                    {t('receipt.assign', 'Assign')}
                  </Button>
                  {dictation.supported && (
                    <Button
                      type="button"
                      size="sm"
                      variant={dictation.listening ? 'danger' : 'secondary'}
                      icon={dictation.listening ? <Square className="size-4" /> : <Mic className="size-4" />}
                      // Keep the cursor in the field: the button must not take focus, or the selection is lost.
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => (dictation.listening ? dictation.stop() : startDictation())}
                    >
                      {dictation.listening ? t('receipt.dictateStop', 'Stop') : t('receipt.dictate', 'Dictate')}
                    </Button>
                  )}
                  {dictation.listening && <span className="text-xs text-zinc-500">{t('receipt.listening', 'Listening… say who had what.')}</span>}
                </div>
                <ErrorNote>{dictation.error}</ErrorNote>
              </form>
            )}
          </div>

          {/* Who owes what so far. */}
          <aside className="space-y-3">
            <Card className="p-4">
              <p className="mb-2 text-xs font-semibold tracking-wide text-zinc-500 uppercase">{r.exact ? t('receipt.final', 'Each person') : t('receipt.sofar', 'So far')}</p>
              <ul className="space-y-2">
                {r.shares
                  .filter((s) => s.items > 0 || people.has(s.userId))
                  .map((s) => (
                    <li key={s.userId} className="flex items-center gap-2 text-sm">
                      <Avatar name={people.get(s.userId)?.name ?? '?'} id={s.userId} size="sm" />
                      <span className="flex-1">{name(s.userId)}</span>
                      <span className={cx('font-semibold tabular', s.total === 0 && 'text-zinc-400')}>
                        {!r.exact && s.total > 0 && '≈ '}
                        {money(s.total, r.currency)}
                      </span>
                    </li>
                  ))}
              </ul>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800" aria-hidden>
                <div className="h-full rounded-full bg-brand-500 transition-all" style={{ width: `${Math.round(claimedShare * 100)}%` }} />
              </div>
              <p className="mt-1.5 text-xs text-zinc-500">
                {r.unclaimed > 0
                  ? t('receipt.left', '{{amount}} not claimed yet', { amount: money(r.unclaimed, r.currency) })
                  : t('receipt.allClaimed', 'Everything is claimed. Total {{total}}.', { total: money(r.grandTotal, r.currency) })}
              </p>
            </Card>
            {!saved && (
              <Button variant="primary" size="lg" className="w-full" disabled={r.unclaimed > 0} onClick={() => setDialog('save')}>
                {t('receipt.saveCta', 'Save as an expense')}
              </Button>
            )}
          </aside>
        </div>
      )}

      {dialog === 'edit' && <EditItems receipt={r} onClose={() => setDialog(null)} />}
      {dialog === 'share' && <ShareDialog receipt={r} onClose={() => setDialog(null)} />}
      {dialog === 'save' && (
        <SaveDialog
          receipt={r}
          meId={me.id}
          onClose={() => setDialog(null)}
          onSaved={async (expenseId) => {
            setDialog(null);
            await refreshAll();
            toast.show(t('receipt.savedToast', 'Saved. Everyone’s balance is updated.'));
            if (r.groupId) await navigate({ to: '/groups/$groupId', params: { groupId: r.groupId } });
            openExpense(expenseId);
          }}
        />
      )}
    </div>
  );
}

function extraLabel(t: ReturnType<typeof useT>, e: ReceiptExtra): string {
  const labels: Record<ReceiptExtra['kind'], string> = {
    tax: t('receipt.tax', 'Tax'),
    tip: t('receipt.tip', 'Tip'),
    service: t('receipt.service', 'Service'),
    discount: t('receipt.discount', 'Discount'),
    other: t('receipt.other', 'Other'),
  };
  return labels[e.kind];
}

// ------------------------------------------------------------ typing and fixing items

interface ItemRow {
  key: string;
  id?: string;
  name: string;
  amount: string;
  quantity: number;
}

interface ExtraRow {
  key: string;
  kind: ReceiptExtra['kind'];
  mode: 'amount' | 'percent';
  value: string;
}

let rowKey = 0;
const nextKey = () => `row${++rowKey}`;

function EditItems({ receipt: r, onClose }: { receipt: Receipt; onClose: () => void }) {
  const t = useT();
  const [merchant, setMerchant] = useState(r.merchant ?? '');
  const [currency, setCurrency] = useState(r.currency);
  const [items, setItems] = useState<ItemRow[]>(() =>
    r.items.length > 0
      ? r.items.map((i) => ({ key: i.id, id: i.id, name: i.name, amount: formatAmount(i.amount, r.currency), quantity: i.quantity }))
      : [{ key: nextKey(), name: '', amount: '', quantity: 1 }],
  );
  const [extras, setExtras] = useState<ExtraRow[]>(() =>
    r.extras.map((e) => ({ key: nextKey(), kind: e.kind, mode: e.percent !== undefined ? 'percent' : 'amount', value: e.percent ?? e.amount ?? '' })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const filled = items.filter((i) => i.name.trim() || i.amount.trim());
      const next = await api<Receipt>(`/api/receipts/${r.id}`, {
        method: 'PATCH',
        json: {
          version: r.version,
          currency,
          merchant: merchant.trim() || null,
          items: filled.map((i) => ({ ...(i.id ? { id: i.id } : {}), name: i.name.trim(), amount: i.amount.trim().replace(',', '.'), quantity: i.quantity })),
          extras: extras
            .filter((e) => e.value.trim())
            .map((e) => ({ kind: e.kind, [e.mode]: e.value.trim().replace(',', '.') })),
        },
      });
      queryClient.setQueryData(['receipt', r.id], next);
      onClose();
    } catch (e) {
      setError(messageFor(e));
      if (e instanceof ApiError && e.code === 'version_conflict') await queryClient.invalidateQueries({ queryKey: ['receipt', r.id] });
    } finally {
      setBusy(false);
    }
  };

  const update = (key: string, patch: Partial<ItemRow>) => setItems(items.map((i) => (i.key === key ? { ...i, ...patch } : i)));

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={t('receipt.itemsTitle', 'Items on the receipt')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            {t('common.save', 'Save')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
          <Field label={t('receipt.merchant', 'Where')}>{(id) => <Input id={id} value={merchant} onChange={(e) => setMerchant(e.target.value)} placeholder={t('receipt.merchantPlaceholder', 'Restaurant or shop')} />}</Field>
          <Field label={t('expense.currency', 'Currency')}>
            {(id) => (
              <Select id={id} value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <div className="space-y-2">
          {items.map((item, index) => (
            <div key={item.key} className="flex items-center gap-2" data-receipt-item>
              <Input
                aria-label={t('receipt.qty', 'Count')}
                inputMode="numeric"
                value={String(item.quantity)}
                onChange={(e) => update(item.key, { quantity: Math.max(1, Math.min(999, Number(e.target.value.replace(/\D/g, '')) || 1)) })}
                className="w-14 py-1.5 text-center tabular"
              />
              <Input aria-label={t('receipt.itemName', 'Item')} value={item.name} onChange={(e) => update(item.key, { name: e.target.value })} placeholder={t('receipt.itemN', 'Item {{n}}', { n: index + 1 })} className="py-1.5" />
              <Input aria-label={t('receipt.itemPrice', 'Price')} inputMode="decimal" value={item.amount} onChange={(e) => update(item.key, { amount: e.target.value })} placeholder="0.00" className="w-28 py-1.5 text-right tabular" />
              <button type="button" aria-label={t('common.remove', 'Remove')} className="rounded-lg p-2 text-zinc-400 hover:text-red-600" onClick={() => setItems(items.filter((i) => i.key !== item.key))}>
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
          <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setItems([...items, { key: nextKey(), name: '', amount: '', quantity: 1 }])}>
            {t('receipt.addItem', 'Add item')}
          </Button>
        </div>
        <div className="space-y-2 rounded-2xl bg-zinc-50 p-3 dark:bg-zinc-800/50">
          <p className="text-sm font-medium">{t('receipt.extrasTitle', 'Tax, tip, service, discounts')}</p>
          {extras.map((e) => (
            <div key={e.key} className="flex items-center gap-2">
              <Select aria-label={t('receipt.extraKind', 'Kind')} value={e.kind} onChange={(ev) => setExtras(extras.map((x) => (x.key === e.key ? { ...x, kind: ev.target.value as ExtraRow['kind'] } : x)))} className="w-32 py-1.5">
                <option value="tax">{t('receipt.tax', 'Tax')}</option>
                <option value="tip">{t('receipt.tip', 'Tip')}</option>
                <option value="service">{t('receipt.service', 'Service')}</option>
                <option value="discount">{t('receipt.discount', 'Discount')}</option>
                <option value="other">{t('receipt.other', 'Other')}</option>
              </Select>
              <Input
                aria-label={t('receipt.extraValue', 'Value')}
                inputMode="decimal"
                value={e.value}
                onChange={(ev) => setExtras(extras.map((x) => (x.key === e.key ? { ...x, value: ev.target.value } : x)))}
                className="w-28 py-1.5 text-right tabular"
              />
              <Select aria-label={t('receipt.extraMode', 'Amount or percent')} value={e.mode} onChange={(ev) => setExtras(extras.map((x) => (x.key === e.key ? { ...x, mode: ev.target.value as ExtraRow['mode'] } : x)))} className="w-24 py-1.5">
                <option value="amount">{currency}</option>
                <option value="percent">%</option>
              </Select>
              <button type="button" aria-label={t('common.remove', 'Remove')} className="rounded-lg p-2 text-zinc-400 hover:text-red-600" onClick={() => setExtras(extras.filter((x) => x.key !== e.key))}>
                <Trash2 className="size-4" />
              </button>
            </div>
          ))}
          <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setExtras([...extras, { key: nextKey(), kind: 'tip', mode: 'percent', value: '' }])}>
            {t('receipt.addExtra', 'Add tax, tip or discount')}
          </Button>
        </div>
        <ErrorNote>{error}</ErrorNote>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------ share and save

function ShareDialog({ receipt: r, onClose }: { receipt: Receipt; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const link = `${window.location.origin}/receipts/${r.id}`;
  const svg = useMemo(() => renderSVG(link, { border: 1 }), [link]);
  return (
    <Dialog open onClose={onClose} title={t('receipt.shareTitle', 'Claim on your own phone')}>
      <div className="space-y-4 text-center">
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          {r.groupId
            ? t('receipt.shareBody', 'Everyone in the group can scan this and tap what they had. The list updates on every phone.')
            : t('receipt.shareBodyFriends', 'The people in this receipt can open it and tap what they had.')}
        </p>
        <div className="mx-auto w-56 rounded-2xl bg-white p-2" dangerouslySetInnerHTML={{ __html: svg }} />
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
      </div>
    </Dialog>
  );
}

function SaveDialog({ receipt: r, meId, onClose, onSaved }: { receipt: Receipt; meId: string; onClose: () => void; onSaved: (expenseId: string) => Promise<void> }) {
  const t = useT();
  const [payer, setPayer] = useState(meId);
  const [description, setDescription] = useState(r.merchant ?? '');
  const [date, setDate] = useState(r.receiptDate ?? today());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ expenseId: string }>(`/api/receipts/${r.id}/save`, {
        json: { version: r.version, payerId: payer, date, ...(description.trim() ? { description: description.trim() } : {}) },
      });
      await onSaved(result.expenseId);
    } catch (e) {
      setError(messageFor(e));
      if (e instanceof ApiError && e.code === 'version_conflict') await queryClient.invalidateQueries({ queryKey: ['receipt', r.id] });
    } finally {
      setBusy(false);
    }
  };
  const people: User[] = r.people;
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('receipt.saveTitle', 'Save as an expense')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void save()}>
            {t('common.save', 'Save')}
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => void save(e)} className="space-y-4">
        <Field label={t('receipt.paidBy', 'Who paid the bill')}>
          {(id) => (
            <Select id={id} value={payer} onChange={(e) => setPayer(e.target.value)}>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id === meId ? t('common.you', 'You') : p.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('expense.description', 'Description')}>
          {(id) => <Input id={id} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('receipt.title', 'Split a receipt')} maxLength={200} />}
        </Field>
        <Field label={t('expense.date', 'Date')}>{(id) => <Input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        <p className="text-sm text-zinc-500">{t('receipt.saveTotal', 'Total {{total}}, split by what each person had.', { total: money(r.grandTotal, r.currency) })}</p>
        <ErrorNote>{error}</ErrorNote>
        <button type="submit" className="hidden" />
      </form>
    </Dialog>
  );
}
