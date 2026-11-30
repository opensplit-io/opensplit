import { CURRENCIES } from '@opensplit/core';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { CreditCard, KeyRound, LogOut, Monitor, Moon, Sparkles, Sun, Trash2, UserX } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useApp } from '../components/app-context';
import { YourData } from '../components/data-import';
import { PageHeader } from '../components/layout';
import { useToast } from '../components/toast';
import { Button, Card, Dialog, ErrorNote, Field, Input, PageLoading, Segmented, Select, Toggle } from '../components/ui';
import { api } from '../lib/api';
import { messageFor } from '../lib/errors';
import { relativeTime } from '../lib/format';
import { useT } from '../lib/i18n';
import { addPasskey, browserSupportsWebAuthn, wasCancelled } from '../lib/passkey';
import { queryClient, refreshAll, useAiStatus, useBilling, useProviders } from '../lib/query';
import { getTheme, setTheme, type Theme } from '../lib/theme';
import type { Me, PaymentHandles } from '../lib/types';

export function SettingsPage() {
  const t = useT();
  const { me } = useApp();
  return (
    <div className="space-y-6">
      <PageHeader title={t('settings.title', 'Settings')} />
      <Profile me={me} />
      <PaymentApps me={me} />
      <SignInMethods me={me} />
      <ProSection />
      <AiSettings />
      <Section title={t('settings.data', 'Your data')} body={t('settings.dataBody', 'Download everything as a file, restore a group from a backup, or bring your groups over from Splitwise.')}>
        <YourData />
      </Section>
      <Notifications />
      <Appearance />
      <DeleteAccount />
      <SignOut />
      <p className="pb-6 text-center text-xs text-zinc-500">
        <Link to="/terms" className="hover:underline">
          {t('legal.terms', 'Terms')}
        </Link>
        {' · '}
        <Link to="/privacy" className="hover:underline">
          {t('legal.privacy', 'Privacy')}
        </Link>
      </p>
    </div>
  );
}

const STORE_NAMES: Record<string, string> = { app_store: 'the App Store', play: 'Google Play', stripe: 'the web', manual: 'a gift' };

/** Pro: $5 a month, only for AI receipt reading. Everything else is free. */
function ProSection() {
  const t = useT();
  const toast = useToast();
  const billing = useBilling();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const data = billing.data;

  // Back from Stripe Checkout: the webhook may take a moment, so check again.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('pro') !== 'thanks') return;
    window.history.replaceState(null, '', window.location.pathname);
    toast.show(t('settings.proThanks', 'Thank you! Pro turns on as soon as the payment is confirmed.'));
    const timer = window.setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['billing'] }).then(() => queryClient.invalidateQueries({ queryKey: ['ai'] })), 2500);
    return () => window.clearTimeout(timer);
  }, [t, toast]);

  const open = async (path: string, key: string) => {
    setBusy(key);
    setError(null);
    try {
      const { url } = await api<{ url: string }>(path, { json: {} });
      window.location.assign(url);
    } catch (e) {
      setError(messageFor(e));
      setBusy(null);
    }
  };

  const current = data?.subscriptions.find((s) => s.status === 'active' || s.status === 'grace');
  return (
    <Section
      title={t('settings.pro', 'OpenSplit Pro')}
      body={t('settings.proBody', 'Everything in OpenSplit is free. Pro ($5 a month) adds AI receipt reading, and one Pro member turns it on for their groups. It pays for the servers and the app stores, nothing more.')}
    >
      {billing.isPending ? (
        <PageLoading />
      ) : data?.pro ? (
        <div className="space-y-3 text-sm">
          <p className="flex items-center gap-2 font-medium">
            <Sparkles className="size-5 text-brand-700 dark:text-brand-300" />
            {current?.status === 'grace'
              ? t('settings.proGrace', 'You have Pro, but the last payment did not go through. Update your payment details to keep it.')
              : t('settings.proActive', 'You have Pro from {{store}}.', { store: STORE_NAMES[current?.source ?? 'manual'] })}
          </p>
          {current?.expiresAt && (
            <p className="text-zinc-500">{t('settings.proUntil', 'Paid until {{date}}.', { date: new Date(current.expiresAt).toLocaleDateString() })}</p>
          )}
          {current?.source === 'stripe' && data.stripe.portal ? (
            <Button variant="secondary" icon={<CreditCard className="size-4" />} busy={busy === 'portal'} onClick={() => void open('/api/billing/stripe/portal', 'portal')}>
              {t('settings.proManage', 'Manage or cancel')}
            </Button>
          ) : current?.source === 'app_store' ? (
            <p className="text-zinc-500">{t('settings.proManageApple', 'To cancel, open Settings on your iPhone, tap your name, then Subscriptions.')}</p>
          ) : current?.source === 'play' ? (
            <p className="text-zinc-500">{t('settings.proManagePlay', 'To cancel, open Google Play, tap your profile, then Payments and subscriptions.')}</p>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3 text-sm">
          {data?.stripe.available ? (
            <Button icon={<Sparkles className="size-4" />} busy={busy === 'checkout'} onClick={() => void open('/api/billing/stripe/checkout', 'checkout')}>
              {t('settings.proBuy', 'Get Pro for $5 a month')}
            </Button>
          ) : (
            <p className="text-zinc-500">{t('settings.proInApp', 'Get Pro in the OpenSplit iPhone app. You can also use your own AI key below, for free.')}</p>
          )}
        </div>
      )}
      <ErrorNote>{error}</ErrorNote>
    </Section>
  );
}

/** The App Store requires that people can delete their account in the app. */
function DeleteAccount() {
  const t = useT();
  const navigate = useNavigate();
  const billing = useBilling();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const storeSub = billing.data?.subscriptions.find((s) => (s.status === 'active' || s.status === 'grace') && (s.source === 'app_store' || s.source === 'play'));

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/api/me', { method: 'DELETE', json: { confirm: true } });
      queryClient.clear();
      await navigate({ to: '/signin' });
    } catch (e) {
      setError(messageFor(e));
      setBusy(false);
    }
  };

  return (
    <Section title={t('settings.deleteTitle', 'Delete your account')} body={t('settings.deleteBody', 'Settle up first. Your name, email, sign-in methods and settings are removed. Shared expenses stay in your friends’ history as “Deleted user”.')}>
      <Button variant="ghost" className="text-red-600" icon={<UserX className="size-4" />} onClick={() => setOpen(true)}>
        {t('settings.deleteButton', 'Delete my account')}
      </Button>
      {open && (
        <Dialog
          open
          onClose={() => setOpen(false)}
          title={t('settings.deleteConfirmTitle', 'Delete your account?')}
          footer={
            <>
              <Button variant="ghost" onClick={() => setOpen(false)}>
                {t('common.cancel', 'Cancel')}
              </Button>
              <Button variant="danger" busy={busy} onClick={() => void remove()}>
                {t('settings.deleteConfirm', 'Delete my account')}
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-sm text-zinc-600 dark:text-zinc-300">
            <p>{t('settings.deleteWarning', 'This cannot be undone. You will be signed out on every device.')}</p>
            {storeSub && (
              <p className="font-medium">
                {storeSub.source === 'app_store'
                  ? t('settings.deleteApple', 'Your Pro subscription is billed by Apple. Cancel it in your iPhone’s Settings first, or Apple keeps charging you.')
                  : t('settings.deletePlay', 'Your Pro subscription is billed by Google Play. Cancel it in Google Play first, or Google keeps charging you.')}
              </p>
            )}
          </div>
          <ErrorNote>{error}</ErrorNote>
        </Dialog>
      )}
    </Section>
  );
}

function Section({ title, body, children }: { title: string; body?: string; children: ReactNode }) {
  return (
    <Card className="p-5">
      <h2 className="text-base font-semibold">{title}</h2>
      {body && <p className="mt-0.5 mb-4 text-sm text-zinc-500">{body}</p>}
      {!body && <div className="mb-4" />}
      {children}
    </Card>
  );
}

function Profile({ me }: { me: Me }) {
  const t = useT();
  const toast = useToast();
  const [name, setName] = useState(me.name);
  const [currency, setCurrency] = useState(me.defaultCurrency);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/api/me', {
        method: 'PATCH',
        json: { name: name.trim(), defaultCurrency: currency, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
      });
      await refreshAll();
      toast.show(t('settings.saved', 'Saved'));
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title={t('settings.profile', 'Your profile')}>
      <form onSubmit={(e) => void save(e)} className="grid gap-4 sm:grid-cols-2">
        <Field label={t('settings.name', 'Name')}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />}</Field>
        <Field label={t('settings.email', 'Email')} hint={me.emailVerified ? t('settings.verified', 'Confirmed') : undefined}>
          {(id) => <Input id={id} value={me.email ?? ''} disabled />}
        </Field>
        <Field label={t('settings.currency', 'Default currency')}>
          {(id) => (
            <Select id={id} value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} ({c.symbol})
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="flex items-end">
          <Button type="submit" variant="primary" busy={busy} disabled={!name.trim()}>
            {t('common.save', 'Save')}
          </Button>
        </div>
        <div className="sm:col-span-2">
          <ErrorNote>{error}</ErrorNote>
        </div>
      </form>
    </Section>
  );
}

const APPS: { key: keyof PaymentHandles; label: string; placeholder: string }[] = [
  { key: 'venmo', label: 'Venmo', placeholder: '@your-name' },
  { key: 'paypal', label: 'PayPal.me', placeholder: 'yourname' },
  { key: 'cashapp', label: 'Cash App', placeholder: '$yourname' },
  { key: 'revolut', label: 'Revolut', placeholder: 'yourname' },
  { key: 'monzo', label: 'Monzo', placeholder: 'yourname' },
  { key: 'upi', label: 'UPI', placeholder: 'name@bank' },
];

function PaymentApps({ me }: { me: Me }) {
  const t = useT();
  const toast = useToast();
  const [handles, setHandles] = useState<PaymentHandles>(me.paymentHandles ?? {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const all = Object.fromEntries(APPS.map((a) => [a.key, handles[a.key] ?? '']));
      await api('/api/me', { method: 'PATCH', json: { paymentHandles: all } });
      await refreshAll();
      toast.show(t('settings.saved', 'Saved'));
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section
      title={t('settings.payments', 'Get paid faster')}
      body={t('settings.paymentsBody', 'When friends settle up with you, they get a button that opens their app with your name and the amount filled in. OpenSplit never touches the money.')}
    >
      <form onSubmit={(e) => void save(e)} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          {APPS.map((app) => (
            <Field key={app.key} label={app.label}>
              {(id) => (
                <Input id={id} value={handles[app.key] ?? ''} onChange={(e) => setHandles({ ...handles, [app.key]: e.target.value })} placeholder={app.placeholder} autoComplete="off" />
              )}
            </Field>
          ))}
        </div>
        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" variant="primary" busy={busy}>
          {t('common.save', 'Save')}
        </Button>
      </form>
    </Section>
  );
}

interface Methods {
  passkeys: { id: string; name: string | null; backedUp: boolean; createdAt: number; lastUsedAt: number | null }[];
  identities: { id: string; provider: 'apple' | 'google'; email: string | null; createdAt: number }[];
}

function SignInMethods({ me }: { me: Me }) {
  const t = useT();
  const toast = useToast();
  const providers = useProviders().data;
  const methods = useQuery({ queryKey: ['methods'], queryFn: () => api<Methods>('/api/auth/methods') });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (key: string, task: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    setError(null);
    try {
      await task();
      await queryClient.invalidateQueries({ queryKey: ['methods'] });
      await queryClient.invalidateQueries({ queryKey: ['me'] });
      if (done) toast.show(done);
    } catch (e) {
      if (!wasCancelled(e)) setError(messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  const data = methods.data;
  const total = (data?.passkeys.length ?? 0) + (data?.identities.length ?? 0);
  const linked = new Set(data?.identities.map((i) => i.provider));

  return (
    <Section title={t('settings.signIn', 'Sign-in methods')} body={t('settings.signInBody', 'OpenSplit has no passwords. Keep at least two ways in, so losing one device does not lock you out.')}>
      {methods.isPending ? (
        <PageLoading />
      ) : (
        <div className="space-y-4">
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {data?.passkeys.map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-2.5 text-sm">
                <KeyRound className="size-5 text-zinc-400" />
                <span className="flex-1">
                  <span className="font-medium">{p.name ?? t('settings.passkey', 'Passkey')}</span>
                  <span className="block text-xs text-zinc-500">
                    {p.backedUp ? t('settings.synced', 'Synced to your cloud keychain') : t('settings.deviceOnly', 'On one device only')} ·{' '}
                    {p.lastUsedAt ? t('settings.lastUsed', 'last used {{when}}', { when: relativeTime(p.lastUsedAt) }) : t('settings.added', 'added {{when}}', { when: relativeTime(p.createdAt) })}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Trash2 className="size-4" />}
                  disabled={total <= 1}
                  busy={busy === p.id}
                  onClick={() => void run(p.id, () => api(`/api/auth/passkeys/${p.id}`, { method: 'DELETE' }), t('settings.removed', 'Removed'))}
                >
                  {t('common.remove', 'Remove')}
                </Button>
              </li>
            ))}
            {data?.identities.map((i) => (
              <li key={i.id} className="flex items-center gap-3 py-2.5 text-sm">
                <span className="flex size-5 items-center justify-center text-xs font-bold text-zinc-400">{i.provider === 'apple' ? '' : 'G'}</span>
                <span className="flex-1">
                  <span className="font-medium">{i.provider === 'apple' ? 'Apple' : 'Google'}</span>
                  {i.email && <span className="block text-xs text-zinc-500">{i.email}</span>}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Trash2 className="size-4" />}
                  disabled={total <= 1}
                  busy={busy === i.id}
                  onClick={() => void run(i.id, () => api(`/api/auth/identities/${i.id}`, { method: 'DELETE' }), t('settings.unlinked', 'Unlinked'))}
                >
                  {t('settings.unlink', 'Unlink')}
                </Button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            {browserSupportsWebAuthn() && providers?.passkey !== false && (
              <Button icon={<KeyRound className="size-4" />} busy={busy === 'add'} onClick={() => void run('add', addPasskey, t('settings.passkeyAdded', 'Passkey added'))}>
                {t('settings.addPasskey', 'Add a passkey')}
              </Button>
            )}
            {providers?.apple && !linked.has('apple') && (
              <a href="/api/auth/apple/start?link=1&redirect=/settings" className="inline-flex h-10 items-center rounded-xl px-4 text-sm font-medium ring-1 ring-zinc-200 hover:bg-zinc-50 dark:ring-zinc-700 dark:hover:bg-zinc-800">
                {t('settings.linkApple', 'Link Apple')}
              </a>
            )}
            {providers?.google && !linked.has('google') && (
              <a href="/api/auth/google/start?link=1&redirect=/settings" className="inline-flex h-10 items-center rounded-xl px-4 text-sm font-medium ring-1 ring-zinc-200 hover:bg-zinc-50 dark:ring-zinc-700 dark:hover:bg-zinc-800">
                {t('settings.linkGoogle', 'Link Google')}
              </a>
            )}
          </div>
          <div className="flex items-start justify-between gap-4 rounded-2xl bg-zinc-50 p-3 dark:bg-zinc-800/50">
            <div>
              <p className="text-sm font-medium">{t('settings.recoveryOnly', 'Recover only with Apple or Google')}</p>
              <p className="text-xs text-zinc-500">{t('settings.recoveryOnlyBody', 'Turn off email-code recovery. Safer if someone could read your email. Needs Apple or Google linked first.')}</p>
            </div>
            <Toggle
              checked={me.emailRecoveryDisabled}
              label={t('settings.recoveryOnly', 'Recover only with Apple or Google')}
              onChange={(value) => void run('recovery', () => api('/api/auth/recovery', { method: 'PUT', json: { emailRecoveryDisabled: value } }))}
            />
          </div>
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
    </Section>
  );
}

/**
 * Receipt reading: Pro status and this month's scans, or your own AI key.
 * The key is sent once, checked by the server, stored encrypted, and only a
 * short hint ever comes back.
 */
function AiSettings() {
  const t = useT();
  const toast = useToast();
  const status = useAiStatus(null);
  const [provider, setProvider] = useState<'anthropic' | 'openai'>('anthropic');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const data = status.data;

  const saveKey = async (event: FormEvent) => {
    event.preventDefault();
    if (key.trim().length < 20) return;
    setBusy('save');
    setError(null);
    try {
      await api('/api/ai/key', { method: 'PUT', json: { provider, apiKey: key.trim() } });
      setKey('');
      await queryClient.invalidateQueries({ queryKey: ['ai'] });
      toast.show(t('settings.keySaved', 'Key saved. Receipt reading now uses your key.'));
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  const removeKey = async (which: 'anthropic' | 'openai') => {
    setBusy(which);
    setError(null);
    try {
      await api(`/api/ai/key/${which}`, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['ai'] });
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section
      title={t('settings.ai', 'Receipt reading (AI)')}
      body={t('settings.aiBody', 'Typing items and splitting a receipt are free. Reading a receipt photo with AI needs Pro, or your own Anthropic or OpenAI key. One Pro member unlocks it for their groups.')}
    >
      {status.isPending ? (
        <PageLoading />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-zinc-50 p-3 text-sm dark:bg-zinc-800/50">
            <Sparkles className="size-5 text-brand-700 dark:text-brand-300" />
            <span className="flex-1">
              {data?.pro
                ? t('settings.proOn', 'You have Pro: {{used}} of {{quota}} scans used this month.', { used: data.used, quota: data.quota })
                : t('settings.proOff', 'You do not have Pro. Use your own key below, or get Pro above.')}
            </span>
          </div>
          {(data?.keys ?? []).length > 0 && (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {data!.keys.map((k) => (
                <li key={k.provider} className="flex items-center gap-3 py-2 text-sm">
                  <KeyRound className="size-5 text-zinc-400" />
                  <span className="flex-1">
                    <span className="font-medium">{k.provider === 'anthropic' ? 'Anthropic' : 'OpenAI'}</span>
                    <span className="ml-2 font-mono text-xs text-zinc-500">{k.hint}</span>
                  </span>
                  <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} busy={busy === k.provider} onClick={() => void removeKey(k.provider)}>
                    {t('common.remove', 'Remove')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={(e) => void saveKey(e)} className="flex flex-col gap-2 sm:flex-row">
            <Select aria-label={t('settings.aiProvider', 'AI provider')} value={provider} onChange={(e) => setProvider(e.target.value as 'anthropic' | 'openai')} className="sm:w-36">
              <option value="anthropic">Anthropic</option>
              <option value="openai">OpenAI</option>
            </Select>
            {/* A text field, not type="password": OpenSplit has no password fields, and a
                password manager would otherwise offer to save the API key as a login. */}
            <Input
              type="text"
              autoComplete="off"
              spellCheck={false}
              data-1p-ignore
              data-lpignore="true"
              aria-label={t('settings.aiKey', 'Your API key')}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder={provider === 'anthropic' ? 'sk-ant-…' : 'sk-…'}
            />
            <Button type="submit" busy={busy === 'save'} disabled={key.trim().length < 20}>
              {t('settings.aiUseKey', 'Use my key')}
            </Button>
          </form>
          <p className="text-xs text-zinc-500">{t('settings.aiKeyNote', 'Your key is checked, then stored encrypted. It is used only for your own scans and never shown again.')}</p>
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
    </Section>
  );
}

interface Pref {
  event: string;
  email: boolean;
  push: boolean;
}

const EVENT_LABELS: Record<string, string> = {
  expense_added: 'An expense is added',
  expense_updated: 'An expense is edited or deleted',
  comment_added: 'Someone comments on an expense',
  payment_added: 'Someone records a payment',
  added_to_group: 'You are added to a group',
  friend_added: 'Someone adds you as a friend',
  reminder: 'A friend reminds you to settle up',
  monthly_summary: 'Monthly summary',
};

function Notifications() {
  const t = useT();
  const prefs = useQuery({ queryKey: ['notifications'], queryFn: async () => (await api<{ prefs: Pref[] }>('/api/me/notifications')).prefs });
  const [error, setError] = useState<string | null>(null);
  const update = async (next: Pref) => {
    setError(null);
    const all = (prefs.data ?? []).map((p) => (p.event === next.event ? next : p));
    queryClient.setQueryData(['notifications'], all);
    try {
      await api('/api/me/notifications', { method: 'PUT', json: { prefs: [next] } });
    } catch (e) {
      setError(messageFor(e));
      await prefs.refetch();
    }
  };
  return (
    <Section title={t('settings.notifications', 'Notifications')} body={t('settings.notificationsBody', 'Push notifications go to the OpenSplit phone apps.')}>
      {prefs.isPending ? (
        <PageLoading />
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-zinc-500">
              <th className="pb-2 font-medium">{t('settings.when', 'When')}</th>
              <th className="w-16 pb-2 text-center font-medium">{t('settings.emailCol', 'Email')}</th>
              <th className="w-16 pb-2 text-center font-medium">{t('settings.pushCol', 'Push')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {(prefs.data ?? []).map((p) => (
              <tr key={p.event}>
                <td className="py-2.5">{t(`notify.${p.event}`, EVENT_LABELS[p.event] ?? p.event)}</td>
                <td className="text-center">
                  <input type="checkbox" className="size-4 accent-brand-500" checked={p.email} onChange={(e) => void update({ ...p, email: e.target.checked })} aria-label={`${EVENT_LABELS[p.event]}: email`} />
                </td>
                <td className="text-center">
                  <input type="checkbox" className="size-4 accent-brand-500" checked={p.push} onChange={(e) => void update({ ...p, push: e.target.checked })} aria-label={`${EVENT_LABELS[p.event]}: push`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ErrorNote>{error}</ErrorNote>
    </Section>
  );
}

function Appearance() {
  const t = useT();
  const [theme, set] = useState<Theme>(getTheme());
  return (
    <Section title={t('settings.appearance', 'Appearance')}>
      <Segmented
        value={theme}
        onChange={(value) => {
          set(value);
          setTheme(value);
        }}
        options={[
          { value: 'light', label: <span className="flex items-center gap-1.5"><Sun className="size-4" />{t('settings.light', 'Light')}</span> },
          { value: 'dark', label: <span className="flex items-center gap-1.5"><Moon className="size-4" />{t('settings.dark', 'Dark')}</span> },
          { value: 'system', label: <span className="flex items-center gap-1.5"><Monitor className="size-4" />{t('settings.system', 'System')}</span> },
        ]}
      />
    </Section>
  );
}

function SignOut() {
  const t = useT();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex justify-center pb-4">
      <Button
        variant="ghost"
        icon={<LogOut className="size-4" />}
        busy={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await api('/api/auth/logout', { json: {} });
          } finally {
            queryClient.clear();
            await navigate({ to: '/signin' });
          }
        }}
      >
        {t('settings.signOut', 'Sign out')}
      </Button>
    </div>
  );
}
