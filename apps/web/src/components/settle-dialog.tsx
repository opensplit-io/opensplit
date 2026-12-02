import { CURRENCIES, formatAmount, paymentLinks } from '@opensplit/core';
import { ArrowRight, ExternalLink } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { api, ApiError, newClientId } from '../lib/api';
import { enqueue, isOffline } from '../lib/outbox';
import { codeMessage, messageFor } from '../lib/errors';
import { money, today } from '../lib/format';
import { useT } from '../lib/i18n';
import { refreshAll, useFriends, useGroup } from '../lib/query';
import { cleanAmount, fieldFor, minorOf } from '../lib/split-form';
import type { User } from '../lib/types';
import { useApp, type SettleDraft } from './app-context';
import { shortName } from './people';
import { useToast } from './toast';
import { Avatar, Button, cx, Dialog, ErrorNote, Field, FieldError, Input, PageLoading, revealError, Select } from './ui';

/** The parts of the payment form an error can belong to. */
type PayField = 'people' | 'amount' | 'top';

/** One suggested payment: `from` pays `to`. Amount in minor units. */
interface Suggestion {
  from: string;
  to: string;
  currency: string;
  amount: number;
}

/**
 * Settle up. In a group, the suggestions are the group's debts (simplified when
 * the group simplifies debts). Outside a group, they are your balances with each
 * friend. The person picks one (or types an amount), optionally opens their
 * payment app, then records the payment.
 */
export function SettleDialog({ draft, onClose }: { draft: SettleDraft; onClose: () => void }) {
  const t = useT();
  const { me } = useApp();
  const toast = useToast();
  const groupQuery = useGroup(draft.groupId ?? '');
  const friendsQuery = useFriends();
  const clientId = useRef(newClientId());
  const groupId = draft.groupId ?? null;

  const people = useMemo(() => {
    const map = new Map<string, User>();
    for (const f of friendsQuery.data ?? []) map.set(f.id, f);
    for (const m of groupQuery.data?.members ?? []) map.set(m.id, m);
    for (const m of groupQuery.data?.formerMembers ?? []) map.set(m.id, m);
    map.set(me.id, { id: me.id, name: me.name, email: me.email, avatarKey: me.avatarKey, isPlaceholder: false, paymentHandles: me.paymentHandles });
    return map;
  }, [friendsQuery.data, groupQuery.data, me]);

  const suggestions = useMemo<Suggestion[]>(() => {
    if (groupId) {
      const debts = groupQuery.data?.debts ?? [];
      // Your own payments first, then everyone else's.
      return [...debts].sort((a, b) => Number(b.from === me.id || b.to === me.id) - Number(a.from === me.id || a.to === me.id));
    }
    const out: Suggestion[] = [];
    for (const f of friendsQuery.data ?? []) {
      if (draft.friendId && f.id !== draft.friendId) continue;
      for (const b of f.balance) {
        if (b.amount === 0) continue;
        // Positive: the friend owes me, so the friend pays me.
        out.push(b.amount > 0 ? { from: f.id, to: me.id, currency: b.currency, amount: b.amount } : { from: me.id, to: f.id, currency: b.currency, amount: -b.amount });
      }
    }
    return out.sort((a, b) => Number(b.from === me.id) - Number(a.from === me.id));
  }, [groupId, groupQuery.data, friendsQuery.data, draft.friendId, me.id]);

  const loading = groupId ? groupQuery.isPending : friendsQuery.isPending;
  const [chosen, setChosen] = useState<Suggestion | null>(null);
  const [custom, setCustom] = useState(false);

  return (
    <Dialog open onClose={onClose} title={t('settle.title', 'Settle up')}>
      {loading ? (
        <PageLoading />
      ) : chosen || custom ? (
        <RecordPayment
          initial={chosen}
          groupId={groupId}
          people={people}
          meId={me.id}
          defaultCurrency={groupQuery.data?.defaultCurrency ?? me.defaultCurrency}
          clientId={clientId.current}
          onBack={() => {
            setChosen(null);
            setCustom(false);
          }}
          onSaved={(text) => {
            toast.show(text);
            onClose();
          }}
        />
      ) : (
        <div className="space-y-3">
          {suggestions.length === 0 ? (
            <p className="py-6 text-center text-sm text-zinc-500">{t('settle.allSettled', 'Everyone is settled up. Nice!')}</p>
          ) : (
            <>
              <p className="text-sm text-zinc-500">{t('settle.pick', 'Choose a payment to record:')}</p>
              <ul className="space-y-2">
                {suggestions.map((s, index) => (
                  <li key={`${s.from}-${s.to}-${s.currency}-${index}`}>
                    <button
                      type="button"
                      onClick={() => setChosen(s)}
                      className="flex w-full items-center gap-3 rounded-2xl p-3 text-left ring-1 ring-zinc-200 hover:bg-zinc-50 dark:ring-zinc-700 dark:hover:bg-zinc-800"
                    >
                      <Avatar name={people.get(s.from)?.name ?? '?'} id={s.from} size="sm" />
                      <ArrowRight className="size-4 text-zinc-400" />
                      <Avatar name={people.get(s.to)?.name ?? '?'} id={s.to} size="sm" />
                      <span className="flex-1 text-sm">
                        {t('settle.line', '{{from}} pays {{to}}', {
                          from: shortName(people.get(s.from), me.id, t('common.you', 'You')),
                          to: shortName(people.get(s.to), me.id, t('common.youLower', 'you')),
                        })}
                      </span>
                      <span className={cx('font-semibold tabular', s.from === me.id ? 'text-owe' : s.to === me.id ? 'text-owed' : '')}>{money(s.amount, s.currency)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <Button variant="ghost" size="sm" onClick={() => setCustom(true)}>
            {t('settle.other', 'Record a different payment')}
          </Button>
        </div>
      )}
    </Dialog>
  );
}

function RecordPayment({
  initial,
  groupId,
  people,
  meId,
  defaultCurrency,
  clientId,
  onBack,
  onSaved,
}: {
  initial: Suggestion | null;
  groupId: string | null;
  people: Map<string, User>;
  meId: string;
  defaultCurrency: string;
  clientId: string;
  onBack: () => void;
  onSaved: (text: string) => void;
}) {
  const t = useT();
  const others = [...people.values()].filter((p) => p.id !== meId);
  const [from, setFrom] = useState(initial?.from ?? meId);
  const [to, setTo] = useState(initial?.to ?? others[0]?.id ?? '');
  const [currency, setCurrency] = useState(initial?.currency ?? defaultCurrency);
  const [amount, setAmount] = useState(initial ? formatAmount(initial.amount, initial.currency) : '');
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  /** True after the first Record that failed: from then on, field errors show live. */
  const [attempted, setAttempted] = useState(false);
  const [serverError, setServerError] = useState<{ field: PayField; message: string } | null>(null);
  const [reveal, setReveal] = useState<{ target: PayField; n: number } | null>(null);
  const refs = useRef<Partial<Record<PayField, HTMLElement | null>>>({});
  const amountErrorId = useId();

  const payee = people.get(to);
  const minor = minorOf(amount, currency);
  const links =
    from === meId && payee && minor !== null && minor > 0
      ? paymentLinks(payee.paymentHandles, minor, currency, t('settle.note', 'OpenSplit settle up'))
      : [];

  const checkForm = (): Partial<Record<PayField, string>> => {
    const out: Partial<Record<PayField, string>> = {};
    if (from === to) out.people = t('settle.samePerson', 'Choose two different people.');
    if (minor === null || minor <= 0) out.amount = codeMessage(amount.trim() ? 'bad_amount' : 'no_amount');
    return out;
  };
  const errors = attempted ? checkForm() : {};
  if (serverError) errors[serverError.field] ??= serverError.message;

  const showError = (target: PayField) => setReveal((r) => ({ target, n: (r?.n ?? 0) + 1 }));
  useEffect(() => {
    if (reveal) revealError(refs.current[reveal.target] ?? null);
  }, [reveal]);

  const save = async () => {
    setServerError(null);
    const check = checkForm();
    const first = (['people', 'amount'] as const).find((f) => check[f]);
    if (first) {
      setAttempted(true);
      showError(first);
      return;
    }
    setBusy(true);
    try {
      const body = { groupId, from, to, amount: cleanAmount(amount, currency), currency, date };
      try {
        await api('/api/payments', { json: { ...body, id: clientId } });
      } catch (e) {
        if (!isOffline(e)) throw e;
        // No connection: queue it, like an expense.
        await enqueue({ id: clientId, path: '/api/payments', body, label: `${amount} ${currency}` });
        onSaved(t('settle.queued', 'Saved on this device. It syncs when you are back online.'));
        return;
      }
      await refreshAll();
      onSaved(
        t('settle.saved', 'Recorded: {{from}} paid {{to}} {{amount}}', {
          from: shortName(people.get(from), meId, t('common.you', 'You')),
          to: shortName(people.get(to), meId, t('common.youLower', 'you')),
          amount: `${amount} ${currency}`,
        }),
      );
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      const f = fieldFor(code);
      const field: PayField = code === 'duplicate_user' ? 'people' : f === 'amount' ? 'amount' : 'top';
      setServerError({ field, message: messageFor(e) });
      showError(field);
    } finally {
      setBusy(false);
    }
  };

  const all = [...people.values()];
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div ref={(el) => void (refs.current.top = el)} className="empty:hidden">
        <ErrorNote>{errors.top}</ErrorNote>
      </div>
      <div ref={(el) => void (refs.current.people = el)}>
      <div className="flex items-center justify-center gap-4 py-2">
        <div className="flex flex-col items-center gap-1">
          <Avatar name={people.get(from)?.name ?? '?'} id={from} size="lg" />
          <Select aria-label={t('settle.from', 'Who paid')} value={from} onChange={(e) => setFrom(e.target.value)} invalid={Boolean(errors.people)} className="w-36 py-1.5 text-center">
            {all.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id === meId ? t('common.you', 'You') : p.name}
              </option>
            ))}
          </Select>
        </div>
        <ArrowRight className="size-6 text-zinc-400" />
        <div className="flex flex-col items-center gap-1">
          <Avatar name={people.get(to)?.name ?? '?'} id={to} size="lg" />
          <Select aria-label={t('settle.to', 'Who was paid')} value={to} onChange={(e) => setTo(e.target.value)} invalid={Boolean(errors.people)} className="w-36 py-1.5 text-center">
            {all.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id === meId ? t('common.you', 'You') : p.name}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <div className="text-center">
        <FieldError>{errors.people}</FieldError>
      </div>
      </div>
      <div ref={(el) => void (refs.current.amount = el)}>
        <div className="flex gap-2">
          <Select aria-label={t('expense.currency', 'Currency')} value={currency} onChange={(e) => setCurrency(e.target.value)} className="w-24">
            {CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}
              </option>
            ))}
          </Select>
          <Input
            aria-label={t('expense.amount', 'Amount')}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
            className="text-right text-lg font-semibold tabular"
            autoFocus
            invalid={Boolean(errors.amount)}
            aria-describedby={errors.amount ? amountErrorId : undefined}
          />
        </div>
        <FieldError id={amountErrorId}>{errors.amount}</FieldError>
      </div>
      <Field label={t('expense.date', 'Date')}>{(id) => <Input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>

      {links.length > 0 && (
        <div className="space-y-2 rounded-2xl bg-zinc-50 p-3 dark:bg-zinc-800/50">
          <p className="text-xs text-zinc-500">{t('settle.payWith', 'Pay in your app, then come back and record it:')}</p>
          <div className="flex flex-wrap gap-2">
            {links.map((link) => (
              <a
                key={link.app}
                href={link.appUrl && /iPhone|Android/.test(navigator.userAgent) ? link.appUrl : link.webUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-sm font-medium ring-1 ring-zinc-200 hover:bg-zinc-100 dark:bg-zinc-900 dark:ring-zinc-700"
              >
                {link.label}
                <ExternalLink className="size-3.5" />
              </a>
            ))}
          </div>
        </div>
      )}
      {from === meId && payee && links.length === 0 && Object.keys(payee.paymentHandles ?? {}).length === 0 && (
        <p className="text-xs text-zinc-500">{t('settle.noHandles', '{{name}} has not added a payment app yet. Pay them your usual way, then record it here.', { name: payee.name })}</p>
      )}

      <div className="flex justify-between gap-2">
        <Button variant="ghost" onClick={onBack}>
          {t('common.back', 'Back')}
        </Button>
        <Button type="submit" variant="primary" busy={busy} disabled={!to}>
          {t('settle.record', 'Record payment')}
        </Button>
      </div>
    </form>
  );
}
