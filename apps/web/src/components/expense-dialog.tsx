import { CATEGORIES, CATEGORY_GROUPS, CURRENCIES, getCategory, parseQuickAdd, type ExpenseInput } from '@opensplit/core';
import { Check, ChevronDown, Plus, Trash2, Users } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, newClientId } from '../lib/api';
import { enqueue, isOffline } from '../lib/outbox';
import { codeMessage, messageFor } from '../lib/errors';
import { money, today } from '../lib/format';
import { useT } from '../lib/i18n';
import { refreshAll, useExpense, useGroup, useGroups } from '../lib/query';
import {
  applyDefaultSplit,
  emptyForm,
  fieldFor,
  formFromInput,
  fullAmountForm,
  newItem,
  preview,
  switchKind,
  type FormField,
  type FormItem,
  type SplitForm,
  type SplitKind,
} from '../lib/split-form';
import type { Expense, User } from '../lib/types';
import { useApp, type ExpenseDraft } from './app-context';
import { shortName, useCandidates } from './people';
import { useToast } from './toast';
import { Avatar, Button, cx, Dialog, ErrorNote, Field, FieldError, Input, PageLoading, revealError, Segmented, Select, Textarea } from './ui';

type Repeat = Expense['repeat'];

/** The fields in the order they appear on screen, so the first error is the one scrolled to. */
const FIELD_ORDER: FormField[] = ['people', 'description', 'amount', 'payer', 'split'];

interface Meta {
  description: string;
  date: string;
  category: string;
  categoryTouched: boolean;
  notes: string;
  repeat: Repeat;
  groupId: string | null;
}

export function ExpenseDialog({ draft, onClose }: { draft: ExpenseDraft; onClose: () => void }) {
  const t = useT();
  const existing = useExpense(draft.expenseId ?? null);
  if (draft.expenseId) {
    if (existing.isPending) {
      return (
        <Dialog open onClose={onClose} title={t('expense.edit', 'Edit expense')}>
          <PageLoading />
        </Dialog>
      );
    }
    if (!existing.data) {
      return (
        <Dialog open onClose={onClose} title={t('expense.edit', 'Edit expense')}>
          <ErrorNote>{messageFor(existing.error)}</ErrorNote>
        </Dialog>
      );
    }
    return <ExpenseForm draft={draft} existing={existing.data} onClose={onClose} />;
  }
  return <ExpenseForm draft={draft} onClose={onClose} />;
}

function ExpenseForm({ draft, existing, onClose }: { draft: ExpenseDraft; existing?: Expense; onClose: () => void }) {
  const t = useT();
  const { me } = useApp();
  const toast = useToast();
  const groups = useGroups().data ?? [];
  const clientId = useRef(newClientId());

  const [meta, setMeta] = useState<Meta>(() => ({
    description: existing?.description ?? '',
    date: existing?.date ?? today(),
    category: existing?.category ?? 'general',
    categoryTouched: Boolean(existing),
    notes: existing?.notes ?? '',
    repeat: existing?.repeat ?? 'once',
    groupId: existing ? existing.groupId : (draft.groupId ?? null),
  }));

  const { people: candidates, loading } = useCandidates(meta.groupId);
  const byId = useMemo(() => new Map(candidates.map((p) => [p.id, p])), [candidates]);
  const group = groups.find((g) => g.id === meta.groupId);
  const groupDetail = useGroup(meta.groupId ?? '').data;
  const defaultCurrency = group?.defaultCurrency ?? me.defaultCurrency;

  const [form, setForm] = useState<SplitForm | null>(() =>
    existing ? formFromInput(existing.input as ExpenseInput) : null,
  );
  const [showMore, setShowMore] = useState(Boolean(existing?.notes || (existing && existing.repeat !== 'once')));
  const [saving, setSaving] = useState(false);
  /** True after the first Save that failed: from then on, field errors show live. */
  const [attempted, setAttempted] = useState(false);
  /** An error the server sent back, kept until the next Save. */
  const [serverError, setServerError] = useState<{ code?: string; message: string } | null>(null);
  /** Which part of the form to scroll to and shake; `n` changes on every failed Save. */
  const [reveal, setReveal] = useState<{ target: FormField | 'top'; n: number } | null>(null);
  const fieldRefs = useRef<Partial<Record<FormField | 'top', HTMLElement | null>>>({});
  const refFor = (key: FormField | 'top') => (el: HTMLElement | null) => {
    fieldRefs.current[key] = el;
  };
  const errorIds = { description: useId(), amount: useId() };
  const [pickPeople, setPickPeople] = useState(false);

  // A new form starts when the people are known: everyone in the group, or
  // you and the friend whose page this is.
  useEffect(() => {
    if (form || loading) return;
    let people = candidates.map((p) => p.id);
    if (!meta.groupId) people = draft.friendId && byId.has(draft.friendId) ? [me.id, draft.friendId] : [me.id];
    let next = emptyForm(defaultCurrency, people, me.id);
    // The group's default split ("rent is 60/40"), unless quick add named people.
    if (meta.groupId && !draft.text) next = applyDefaultSplit(next, groupDetail?.defaultSplit ?? null);
    if (draft.text) {
      const parsed = parseQuickAdd(draft.text, candidates);
      if (parsed.amount) next.amount = parsed.amount;
      if (parsed.payerId) next.payer = parsed.payerId;
      if (parsed.withIds.length) next.people = [...new Set([me.id, ...parsed.withIds, ...(meta.groupId ? [] : [])])];
      if (meta.groupId && parsed.withIds.length) {
        // In a group, "with Sam" means just you and Sam, not the whole group.
        next = { ...next, included: Object.fromEntries(people.map((p) => [p, p === me.id || parsed.withIds.includes(p)])) , people };
      }
      if (parsed.payerId && !next.people.includes(parsed.payerId)) next.people = [...next.people, parsed.payerId];
      setMeta((m) => ({ ...m, description: parsed.description || m.description, category: parsed.category }));
    }
    setForm(next);
  }, [form, loading, candidates, byId, draft, me.id, meta.groupId, defaultCurrency, groupDetail]);

  // Moving a new expense to another group resets who is in it.
  const changeGroup = (groupId: string | null) => {
    setMeta((m) => ({ ...m, groupId }));
    if (!existing) setForm(null);
    else if (form) setForm({ ...form });
  };

  const result = useMemo(() => (form ? preview(form) : null), [form]);

  const setDescription = (description: string) =>
    setMeta((m) => ({
      ...m,
      description,
      category: m.categoryTouched ? m.category : guess(description),
    }));

  /** What is wrong with the form now, by field, plus anything that belongs to no field. */
  const checkForm = () => {
    const field: Partial<Record<FormField, string>> = {};
    let general: string | null = null;
    if (!meta.description.trim()) field.description = t('expense.needDescription', 'Enter a description.');
    const code = result?.error;
    if (code) {
      let f = fieldFor(code);
      // An itemized expense has no amount field: its total comes from the items.
      if (f === 'amount' && form?.kind === 'itemized') f = 'split';
      if (f) field[f] ??= codeMessage(code);
      else general = codeMessage(code);
    }
    return { field, general };
  };

  const showError = (target: FormField | 'top') => setReveal((r) => ({ target, n: (r?.n ?? 0) + 1 }));

  // After a failed Save, scroll to the field, focus it and shake it.
  useEffect(() => {
    if (reveal) revealError(fieldRefs.current[reveal.target] ?? null);
  }, [reveal]);

  const save = async () => {
    if (!form || !result) return;
    setServerError(null);
    const check = checkForm();
    const first = FIELD_ORDER.find((f) => check.field[f]);
    if (first || check.general || !result.input) {
      setAttempted(true);
      showError(first ?? 'top');
      return;
    }
    setSaving(true);
    try {
      const body = {
        groupId: meta.groupId,
        description: meta.description.trim(),
        date: meta.date,
        category: meta.category,
        notes: meta.notes.trim() || null,
        repeat: meta.repeat,
        input: result.input,
      };
      if (existing) {
        await api(`/api/expenses/${existing.id}`, { method: 'PATCH', json: { ...body, version: existing.version } });
        toast.show(t('expense.updated', 'Expense updated'));
      } else {
        let saved: Expense;
        try {
          saved = await api<Expense>('/api/expenses', { json: { ...body, id: clientId.current } });
        } catch (e) {
          if (!isOffline(e)) throw e;
          // No connection: keep it in the outbox and send it when the connection is back.
          await enqueue({ id: clientId.current, path: '/api/expenses', body, label: body.description });
          toast.show(t('expense.queued', 'Saved on this device. It syncs when you are back online.'));
          onClose();
          return;
        }
        toast.show(t('expense.added', 'Added “{{name}}”', { name: saved.description }), {
          action: {
            label: t('common.undo', 'Undo'),
            run: async () => {
              await api(`/api/expenses/${saved.id}`, { method: 'DELETE' });
              await refreshAll();
            },
          },
        });
      }
      await refreshAll();
      onClose();
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      if (code === 'version_conflict') await refreshAll();
      setServerError({ code, message: messageFor(e) });
      showError(fieldFor(code) ?? 'top');
    } finally {
      setSaving(false);
    }
  };

  // Field errors show only after a failed Save, then update as the person types.
  const live = attempted ? checkForm() : { field: {} as Partial<Record<FormField, string>>, general: null };
  const errors = { ...live.field };
  const serverField = fieldFor(serverError?.code);
  if (serverError && serverField) errors[serverField] ??= serverError.message;
  const topError = serverError && !serverField ? serverError.message : live.general;

  const title = existing ? t('expense.edit', 'Edit expense') : t('expense.add', 'Add expense');
  const footer = (
    <>
      <Button variant="ghost" onClick={onClose}>
        {t('common.cancel', 'Cancel')}
      </Button>
      <Button variant="primary" busy={saving} onClick={() => void save()} disabled={!form}>
        {t('common.save', 'Save')}
      </Button>
    </>
  );

  return (
    <Dialog open onClose={onClose} title={title} footer={footer} wide>
      {!form ? (
        <PageLoading />
      ) : (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div ref={refFor('top')} className="empty:hidden">
            <ErrorNote>{topError}</ErrorNote>
          </div>

          <div ref={refFor('people')}>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-zinc-500">{t('expense.withYouAnd', 'With you and:')}</span>
              {form.people
                .filter((p) => p !== me.id)
                .map((p) => (
                  <span key={p} className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 py-0.5 pr-2.5 pl-0.5 dark:bg-zinc-800">
                    <Avatar name={byId.get(p)?.name ?? '?'} id={p} size="sm" />
                    {byId.get(p)?.name ?? t('common.someone', 'Someone')}
                  </span>
                ))}
              <Button
                size="sm"
                variant="ghost"
                icon={<Users className="size-4" />}
                onClick={() => setPickPeople(true)}
                className={cx(errors.people && 'text-red-600 ring-2 ring-red-500 dark:text-red-400')}
              >
                {t('expense.choosePeople', 'Choose people')}
              </Button>
            </div>
            <FieldError>{errors.people}</FieldError>
          </div>

          <div className="grid items-start gap-3 sm:grid-cols-[1fr_auto]">
            <div ref={refFor('description')}>
              <div className="flex gap-2">
                <CategoryPicker
                  value={meta.category}
                  onChange={(category) => setMeta((m) => ({ ...m, category, categoryTouched: true }))}
                />
                <Input
                  autoFocus
                  aria-label={t('expense.description', 'Description')}
                  placeholder={t('expense.descriptionPlaceholder', 'Enter a description')}
                  value={meta.description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="text-base"
                  invalid={Boolean(errors.description)}
                  aria-describedby={errors.description ? errorIds.description : undefined}
                />
              </div>
              <FieldError id={errorIds.description}>{errors.description}</FieldError>
            </div>
            <div ref={refFor('amount')}>
              <div className="flex gap-2">
                <Select
                  aria-label={t('expense.currency', 'Currency')}
                  value={form.currency}
                  onChange={(e) => setForm({ ...form, currency: e.target.value })}
                  className="w-24"
                >
                  {CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code}
                    </option>
                  ))}
                </Select>
                {form.kind !== 'itemized' && (
                  <Input
                    aria-label={t('expense.amount', 'Amount')}
                    inputMode="decimal"
                    placeholder="0.00"
                    value={form.amount}
                    onChange={(e) => setForm({ ...form, amount: e.target.value })}
                    className="w-36 text-right text-lg font-semibold tabular"
                    invalid={Boolean(errors.amount)}
                    aria-describedby={errors.amount ? errorIds.amount : undefined}
                  />
                )}
              </div>
              <FieldError id={errorIds.amount}>{errors.amount}</FieldError>
            </div>
          </div>

          <div ref={refFor('payer')}>
            <PaidBy form={form} setForm={setForm} people={byId} meId={me.id} invalid={Boolean(errors.payer)} />
            <FieldError>{errors.payer}</FieldError>
          </div>

          <div ref={refFor('split')}>
            <SplitEditor form={form} setForm={setForm} people={byId} meId={me.id} />
            <FieldError>{errors.split}</FieldError>
          </div>

          {result && (
            <PreviewPanel
              form={form}
              result={result}
              people={byId}
              meId={me.id}
              hideError={attempted && Boolean(fieldFor(result.error))}
            />
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('expense.date', 'Date')}>
              {(id) => <Input id={id} type="date" value={meta.date} onChange={(e) => setMeta((m) => ({ ...m, date: e.target.value }))} />}
            </Field>
            <Field label={t('expense.group', 'Group')}>
              {(id) => (
                <Select id={id} value={meta.groupId ?? ''} onChange={(e) => changeGroup(e.target.value || null)}>
                  <option value="">{t('expense.noGroup', 'No group')}</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>

          {!showMore ? (
            <button type="button" className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline dark:text-brand-200" onClick={() => setShowMore(true)}>
              <ChevronDown className="size-4" />
              {t('expense.more', 'Notes and repeat')}
            </button>
          ) : (
            <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
              <Field label={t('expense.notes', 'Notes')}>
                {(id) => <Textarea id={id} value={meta.notes} onChange={(e) => setMeta((m) => ({ ...m, notes: e.target.value }))} />}
              </Field>
              <Field label={t('expense.repeat', 'Repeat')}>
                {(id) => (
                  <Select id={id} value={meta.repeat} onChange={(e) => setMeta((m) => ({ ...m, repeat: e.target.value as Repeat }))}>
                    <option value="once">{t('repeat.once', 'Does not repeat')}</option>
                    <option value="weekly">{t('repeat.weekly', 'Every week')}</option>
                    <option value="fortnightly">{t('repeat.fortnightly', 'Every 2 weeks')}</option>
                    <option value="monthly">{t('repeat.monthly', 'Every month')}</option>
                    <option value="yearly">{t('repeat.yearly', 'Every year')}</option>
                  </Select>
                )}
              </Field>
            </div>
          )}

          <button type="submit" className="hidden" />
        </form>
      )}

      {pickPeople && form && (
        <PeoplePicker
          candidates={candidates}
          selected={form.people}
          meId={me.id}
          groupName={group?.name}
          onClose={() => setPickPeople(false)}
          onDone={(people) => {
            setForm({ ...form, people, payer: people.includes(form.payer) ? form.payer : me.id });
            setPickPeople(false);
          }}
        />
      )}
    </Dialog>
  );
}

function guess(description: string): string {
  return parseQuickAdd(description, []).category;
}

function CategoryPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const category = getCategory(value);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={category.label}
        aria-label={t('expense.category', 'Category: {{name}}', { name: category.label })}
        className="flex size-[42px] shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-xl hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700"
      >
        {category.emoji}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('expense.pickCategory', 'Choose a category')} wide>
        <div className="space-y-4">
          {CATEGORY_GROUPS.map((g) => (
            <div key={g.id}>
              <h3 className="mb-2 text-xs font-semibold tracking-wide text-zinc-500 uppercase">{g.label}</h3>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {CATEGORIES.filter((c) => c.group === g.id).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      onChange(c.id);
                      setOpen(false);
                    }}
                    className={cx(
                      'flex items-center gap-2 rounded-xl px-3 py-2 text-left text-sm',
                      c.id === value ? 'bg-brand-50 text-brand-700 ring-1 ring-brand-200 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/40' : 'hover:bg-zinc-100 dark:hover:bg-zinc-800',
                    )}
                  >
                    <span className="text-lg">{c.emoji}</span>
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Dialog>
    </>
  );
}

function PeoplePicker({
  candidates,
  selected,
  meId,
  groupName,
  onClose,
  onDone,
}: {
  candidates: User[];
  selected: string[];
  meId: string;
  groupName: string | undefined;
  onClose: () => void;
  onDone: (people: string[]) => void;
}) {
  const t = useT();
  const [chosen, setChosen] = useState(() => new Set(selected));
  const [filter, setFilter] = useState('');
  const shown = candidates.filter((p) => p.id !== meId && p.name.toLowerCase().includes(filter.toLowerCase()));
  const toggle = (id: string) =>
    setChosen((set) => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <Dialog
      open
      onClose={onClose}
      title={groupName ? t('expense.whoInGroup', 'Who is in this expense?') : t('expense.whoWith', 'Split with which friends?')}
      footer={
        <Button variant="primary" onClick={() => onDone([meId, ...candidates.filter((p) => p.id !== meId && chosen.has(p.id)).map((p) => p.id)])}>
          {t('common.done', 'Done')}
        </Button>
      }
    >
      <Input placeholder={t('common.filter', 'Filter by name')} value={filter} onChange={(e) => setFilter(e.target.value)} className="mb-3" />
      {shown.length === 0 && (
        <p className="py-6 text-center text-sm text-zinc-500">
          {groupName ? t('expense.noMembers', 'Nobody else is in this group yet.') : t('expense.noFriends', 'Add friends first, from the Friends page.')}
        </p>
      )}
      <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
        {shown.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => toggle(p.id)} className="flex w-full items-center gap-3 py-2.5 text-left">
              <Avatar name={p.name} id={p.id} />
              <span className="flex-1">{p.name}</span>
              <span className={cx('flex size-6 items-center justify-center rounded-full ring-1', chosen.has(p.id) ? 'bg-brand-500 text-black ring-brand-500' : 'ring-zinc-300 dark:ring-zinc-600')}>
                {chosen.has(p.id) && <Check className="size-4" />}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

interface EditorProps {
  form: SplitForm;
  setForm: (form: SplitForm) => void;
  people: Map<string, User>;
  meId: string;
}

function PaidBy({ form, setForm, people, meId, invalid = false }: EditorProps & { invalid?: boolean }) {
  const t = useT();
  const name = (id: string) => shortName(people.get(id), meId, t('common.you', 'You'));
  const two = form.people.length === 2;
  const other = form.people.find((p) => p !== meId);
  return (
    <div className={cx('space-y-3 rounded-2xl bg-zinc-50 p-3 dark:bg-zinc-800/50', invalid && 'ring-2 ring-red-500 dark:ring-red-400')}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-zinc-500">{t('expense.paidBy', 'Paid by')}</span>
        <Select
          aria-label={t('expense.paidBy', 'Paid by')}
          invalid={invalid && form.payerMode === 'single'}
          className="w-auto py-1.5"
          value={form.payerMode === 'single' ? form.payer : form.payerMode}
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'multiple' || v === 'own_share') setForm({ ...form, payerMode: v });
            else setForm({ ...form, payerMode: 'single', payer: v });
          }}
        >
          {form.people.map((p) => (
            <option key={p} value={p}>
              {name(p)}
            </option>
          ))}
          {form.people.length > 1 && <option value="multiple">{t('expense.multiple', 'Multiple people')}</option>}
          {form.people.length > 1 && <option value="own_share">{t('expense.ownShare', 'Each person paid for their own share')}</option>}
        </Select>
        {two && other && form.kind !== 'itemized' && (
          <span className="ml-auto flex flex-wrap gap-1.5">
            <QuickMode onClick={() => setForm(fullAmountForm(form, other, meId))}>{t('expense.youOweFull', 'You owe the full amount')}</QuickMode>
            <QuickMode onClick={() => setForm(fullAmountForm(form, meId, other))}>{t('expense.theyOweFull', '{{name}} owes the full amount', { name: name(other) })}</QuickMode>
          </span>
        )}
      </div>
      {form.payerMode === 'multiple' && (
        <div className="grid gap-2 sm:grid-cols-2">
          {form.people.map((p) => (
            <label key={p} className="flex items-center gap-2 text-sm">
              <Avatar name={people.get(p)?.name ?? '?'} id={p} size="sm" />
              <span className="flex-1 truncate">{name(p)}</span>
              <Input
                inputMode="decimal"
                placeholder="0.00"
                value={form.payerAmounts[p] ?? ''}
                onChange={(e) => setForm({ ...form, payerAmounts: { ...form.payerAmounts, [p]: e.target.value } })}
                className="w-28 py-1.5 text-right tabular"
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function QuickMode({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded-full px-2.5 py-1 text-xs text-brand-700 ring-1 ring-brand-200 hover:bg-brand-50 dark:text-brand-200 dark:ring-brand-500/40 dark:hover:bg-brand-500/10">
      {children}
    </button>
  );
}

const KINDS: { kind: SplitKind; label: string; key: string; title: string }[] = [
  { kind: 'equal', label: '=', key: 'split.equal', title: 'Split equally' },
  { kind: 'exact', label: '1.23', key: 'split.exact', title: 'Exact amounts' },
  { kind: 'percent', label: '%', key: 'split.percent', title: 'Percentages' },
  { kind: 'shares', label: '▥', key: 'split.shares', title: 'Shares' },
  { kind: 'adjustment', label: '+/−', key: 'split.adjustment', title: 'Adjustments' },
  { kind: 'itemized', label: '🧾', key: 'split.itemized', title: 'Itemized' },
  { kind: 'reimbursement', label: '↩', key: 'split.reimbursement', title: 'Reimbursement' },
];

function SplitEditor({ form, setForm, people, meId }: EditorProps) {
  const t = useT();
  const name = (id: string) => shortName(people.get(id), meId, t('common.you', 'You'));
  const current = KINDS.find((k) => k.kind === form.kind)!;
  const setValue = (user: string, value: string) => setForm({ ...form, values: { ...form.values, [user]: value } });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-zinc-500">{t('expense.split', 'Split')}</span>
        <Segmented
          value={form.kind}
          onChange={(kind) => setForm(switchKind(form, kind))}
          options={KINDS.map((k) => ({ value: k.kind, label: k.label, title: t(k.key, k.title) }))}
          className="overflow-x-auto"
        />
        <span className="text-sm font-medium">{t(current.key, current.title)}</span>
      </div>

      {form.kind === 'reimbursement' && (
        <p className="text-xs text-zinc-500">
          {t('split.reimbursementHint', 'The payer is paid back the full amount by the people you choose. The payer owes nothing.')}
        </p>
      )}

      {(form.kind === 'equal' || form.kind === 'reimbursement') && (
        <div className="flex flex-wrap gap-2">
          {form.people.map((p) => {
            const on = form.included[p] !== false;
            const disabled = form.kind === 'reimbursement' && form.payerMode === 'single' && p === form.payer;
            return (
              <button
                key={p}
                type="button"
                disabled={disabled}
                onClick={() => setForm({ ...form, included: { ...form.included, [p]: !on } })}
                className={cx(
                  'inline-flex items-center gap-2 rounded-full py-1 pr-3 pl-1 text-sm ring-1 transition-colors disabled:opacity-40',
                  on && !disabled ? 'bg-brand-50 text-brand-800 ring-brand-200 dark:bg-brand-500/15 dark:text-brand-100 dark:ring-brand-500/40' : 'text-zinc-500 ring-zinc-200 dark:ring-zinc-700',
                )}
              >
                <Avatar name={people.get(p)?.name ?? '?'} id={p} size="sm" />
                {name(p)}
                {on && !disabled && <Check className="size-3.5" />}
              </button>
            );
          })}
        </div>
      )}

      {(form.kind === 'exact' || form.kind === 'percent' || form.kind === 'shares' || form.kind === 'adjustment') && (
        <div className="grid gap-2 sm:grid-cols-2">
          {form.people.map((p) => (
            <label key={p} className="flex items-center gap-2 text-sm">
              <Avatar name={people.get(p)?.name ?? '?'} id={p} size="sm" />
              <span className="flex-1 truncate">{name(p)}</span>
              <span className="relative">
                {form.kind === 'adjustment' && <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-zinc-400">+</span>}
                <Input
                  inputMode="decimal"
                  placeholder={form.kind === 'shares' ? '1' : '0'}
                  value={form.values[p] ?? ''}
                  onChange={(e) => setValue(p, e.target.value)}
                  className={cx('w-28 py-1.5 text-right tabular', form.kind === 'adjustment' && 'pl-6')}
                />
              </span>
              <span className="w-12 text-xs text-zinc-400">
                {form.kind === 'percent' ? '%' : form.kind === 'shares' ? t('split.sharesUnit', 'shares') : form.currency}
              </span>
            </label>
          ))}
        </div>
      )}

      {form.kind === 'itemized' && <ItemsEditor form={form} setForm={setForm} people={people} meId={meId} />}
    </div>
  );
}

function ItemsEditor({ form, setForm, people, meId }: EditorProps) {
  const t = useT();
  const name = (id: string) => shortName(people.get(id), meId, t('common.you', 'You'));
  const update = (key: string, patch: Partial<FormItem>) =>
    setForm({ ...form, items: form.items.map((item) => (item.key === key ? { ...item, ...patch } : item)) });
  const toggleClaim = (item: FormItem, user: string) => {
    const claims = { ...item.claims };
    if (claims[user] && claims[user] !== '0') delete claims[user];
    else claims[user] = '1';
    update(item.key, { claims });
  };
  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-500">
        {t('split.itemizedHint', 'Add each item and tap who had it. Shared items split evenly between the people you tap. Tax and tip follow each person’s items.')}
      </p>
      {form.items.map((item) => (
        <div key={item.key} data-item className="rounded-xl ring-1 ring-zinc-200 dark:ring-zinc-700">
          <div className="flex items-center gap-2 p-2">
            <Input value={item.name} onChange={(e) => update(item.key, { name: e.target.value })} placeholder={t('split.itemName', 'Item')} className="py-1.5" />
            <Input inputMode="decimal" value={item.amount} onChange={(e) => update(item.key, { amount: e.target.value })} placeholder="0.00" className="w-28 py-1.5 text-right tabular" />
            <button
              type="button"
              aria-label={t('split.removeItem', 'Remove item')}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-red-600 dark:hover:bg-zinc-800"
              onClick={() => setForm({ ...form, items: form.items.filter((i) => i.key !== item.key) })}
            >
              <Trash2 className="size-4" />
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5 border-t border-zinc-100 p-2 dark:border-zinc-800">
            {form.people.map((p) => {
              const on = Boolean(item.claims[p] && item.claims[p] !== '0');
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => toggleClaim(item, p)}
                  className={cx(
                    'rounded-full px-2.5 py-1 text-xs font-medium ring-1',
                    on ? 'bg-brand-500 text-black ring-brand-500' : 'text-zinc-600 ring-zinc-200 hover:bg-zinc-50 dark:text-zinc-300 dark:ring-zinc-700 dark:hover:bg-zinc-800',
                  )}
                >
                  {name(p)}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => update(item.key, { claims: Object.fromEntries(form.people.map((p) => [p, '1'])) })}
              className="rounded-full px-2.5 py-1 text-xs text-zinc-500 hover:underline"
            >
              {t('split.everyone', 'Everyone')}
            </button>
          </div>
        </div>
      ))}
      <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setForm({ ...form, items: [...form.items, newItem()] })}>
        {t('split.addItem', 'Add item')}
      </Button>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex items-center gap-2 text-sm">
          <span className="flex-1">{t('split.tax', 'Tax')}</span>
          <Input
            aria-label={t('split.tax', 'Tax')}
            inputMode="decimal"
            value={form.taxPercent}
            onChange={(e) => setForm({ ...form, taxPercent: e.target.value })}
            placeholder="0"
            className="w-24 py-1.5 text-right tabular"
          />
          <span className="w-8 text-xs text-zinc-400">%</span>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <span className="flex-1">{t('split.tip', 'Tip')}</span>
          <Input
            aria-label={t('split.tip', 'Tip')}
            inputMode="decimal"
            value={form.tip}
            onChange={(e) => setForm({ ...form, tip: e.target.value })}
            placeholder="0"
            className="w-24 py-1.5 text-right tabular"
          />
          <Segmented
            value={form.tipMode}
            onChange={(tipMode) => setForm({ ...form, tipMode })}
            options={[
              { value: 'percent', label: '%' },
              { value: 'amount', label: form.currency },
            ]}
          />
        </label>
      </div>
    </div>
  );
}

function PreviewPanel({
  form,
  result,
  people,
  meId,
  hideError = false,
}: Omit<EditorProps, 'setForm'> & { result: ReturnType<typeof preview>; hideError?: boolean }) {
  const t = useT();
  const name = (id: string) => shortName(people.get(id), meId, t('common.you', 'You'));
  const cur = form.currency;
  const remaining = result.remaining;

  return (
    <div className="space-y-2">
      {remaining && remaining.value !== 0 && (
        <RemainingBar
          text={
            remaining.unit === 'percent'
              ? remaining.value > 0
                ? t('split.percentLeft', '{{n}}% left to assign', { n: remaining.value })
                : t('split.percentOver', '{{n}}% too much', { n: -remaining.value })
              : remaining.value > 0
                ? t('split.moneyLeft', '{{amount}} left to assign', { amount: money(remaining.value, cur) })
                : t('split.moneyOver', '{{amount}} too much', { amount: money(-remaining.value, cur) })
          }
          over={remaining.value < 0}
        />
      )}
      {result.payersRemaining !== undefined && result.payersRemaining !== 0 && (
        <RemainingBar
          text={
            result.payersRemaining > 0
              ? t('split.paidLeft', '{{amount}} still unpaid', { amount: money(result.payersRemaining, cur) })
              : t('split.paidOver', 'Paid {{amount}} too much', { amount: money(-result.payersRemaining, cur) })
          }
          over={result.payersRemaining < 0}
        />
      )}
      {result.result ? (
        <div className="rounded-2xl bg-zinc-50 p-3 dark:bg-zinc-800/50">
          <div className="mb-2 flex items-baseline justify-between text-xs text-zinc-500">
            <span>{t('split.preview', 'Who owes what')}</span>
            <span className="tabular">{t('split.total', 'Total {{amount}}', { amount: money(result.result.total, cur) })}</span>
          </div>
          <ul className="space-y-1.5">
            {result.result.lines.map((line) => (
              <li key={line.user} className="flex items-center gap-2 text-sm">
                <Avatar name={people.get(line.user)?.name ?? '?'} id={line.user} size="sm" />
                <span className="flex-1">{name(line.user)}</span>
                <span className="text-xs text-zinc-500 tabular">
                  {line.paid > 0 && t('split.paid', 'paid {{amount}} · ', { amount: money(line.paid, cur) })}
                  {t('split.share', 'share {{amount}}', { amount: money(line.owed, cur) })}
                </span>
                <span className={cx('w-24 text-right font-semibold tabular', line.net > 0 ? 'text-owed' : line.net < 0 ? 'text-owe' : 'text-zinc-400')}>
                  {line.net === 0 ? '—' : money(line.net, cur, { signed: true })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        // Before Save, a gentle live hint. After a failed Save the field shows the error itself.
        result.error &&
        !hideError &&
        !(remaining && remaining.value !== 0) &&
        result.error !== 'no_amount' && <p className="text-sm text-owe">{codeMessage(result.error)}</p>
      )}
    </div>
  );
}

function RemainingBar({ text, over }: { text: string; over: boolean }) {
  return (
    <div className={cx('rounded-xl px-3 py-2 text-sm font-medium', over ? 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300' : 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200')}>
      {text}
    </div>
  );
}
