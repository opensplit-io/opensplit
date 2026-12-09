import { brand } from '@opensplit/brand';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { ArrowLeft, KeyRound, Mail, Sparkles } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useToast } from '../components/toast';
import { detectPlatform, MobileAppNudge, MobileAppsPanel, MobileAppsToggle } from '../components/mobile-apps';
import { Button, ErrorNote, Field, Input } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { codeMessage, messageFor } from '../lib/errors';
import { useT } from '../lib/i18n';
import { browserSupportsWebAuthn, finishPasskey, sendCode, signInWithPasskey, verifyCode, wasCancelled, type VerifiedCode } from '../lib/passkey';
import { queryClient, useProviders } from '../lib/query';

type Step =
  | { kind: 'start' }
  | { kind: 'email'; recovery: boolean }
  | { kind: 'code'; email: string; recovery: boolean }
  // The code is checked: (new accounts) ask for a name, then make the passkey, as many tries as needed.
  | { kind: 'passkey'; email: string; verified: VerifiedCode };

/** Whole seconds left until `until` (a timestamp), ticking once a second; 0 when it has passed. */
function useCountdown(until: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until <= Date.now()) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [until]);
  return Math.max(0, Math.ceil((until - now) / 1000));
}

/** Where to go after sign-in. Only same-site paths, never a full URL. */
function nextPath(raw: unknown): string {
  return typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') ? raw : '/';
}

export function SignInPage() {
  const t = useT();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { next?: string; error?: string };
  const next = nextPath(search.next);
  const providers = useProviders().data;
  const [step, setStep] = useState<Step>({ kind: 'start' });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(search.error ? codeMessage(search.error) : null);
  const [platform] = useState(detectPlatform);
  const [appsOpen, setAppsOpen] = useState(false);
  const toast = useToast();
  const [resendAt, setResendAt] = useState(0);
  const resendIn = useCountdown(resendAt);
  const startCooldown = (seconds: number) => setResendAt(Date.now() + seconds * 1000);

  const done = async () => {
    await queryClient.resetQueries();
    await navigate({ to: next });
  };

  const run = async (key: string, task: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await task();
    } catch (e) {
      if (!wasCancelled(e)) setError(messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  const passkeysWork = providers?.passkey !== false && browserSupportsWebAuthn();
  const oauthHref = (provider: 'google' | 'apple') => `/api/auth/${provider}/start?redirect=${encodeURIComponent(next)}`;

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-gradient-to-b from-brand-50 to-white px-4 py-10 dark:banana-glow">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          {/* The glass app icon, rendered from the iOS icon document (make-glass-icon.py --web). */}
          <img src="/icon-512.webp" alt="" width={128} height={128} className="icon-glow mb-5 size-32" />
          <h1 className="text-3xl font-bold tracking-tight">{brand.name}</h1>
          <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400">{t('signin.tagline', brand.tagline)}</p>
        </div>

        <div className="space-y-4 rounded-3xl bg-white p-6 shadow-sm ring-1 ring-zinc-200/80 dark:bg-zinc-900/70 dark:ring-white/10 dark:backdrop-blur-xl">
          {step.kind === 'start' && (
            <>
              {providers?.apple && (
                <ProviderLink href={oauthHref('apple')} icon={<AppleLogo />} label={t('signin.apple', 'Continue with Apple')} dark />
              )}
              {providers?.google && <ProviderLink href={oauthHref('google')} icon={<GoogleLogo />} label={t('signin.google', 'Continue with Google')} />}
              {passkeysWork && (
                <Button
                  variant="primary"
                  size="lg"
                  className="w-full"
                  icon={<KeyRound className="size-5" />}
                  busy={busy === 'passkey'}
                  onClick={() =>
                    run('passkey', async () => {
                      await signInWithPasskey();
                      await done();
                    })
                  }
                >
                  {t('signin.passkey', 'Sign in with a passkey')}
                </Button>
              )}
              {passkeysWork && (
                // Set apart from the three sign-in buttons above: this one starts a new account.
                <Button variant="secondary" size="lg" className="mt-6 w-full" icon={<Mail className="size-5" />} onClick={() => setStep({ kind: 'email', recovery: false })}>
                  {t('signin.create', 'New here? Create a passkey')}
                </Button>
              )}
              {!passkeysWork && providers && (
                <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                  {t(
                    'signin.noPasskeyHere',
                    'Passkeys only work on the real site or on http://localhost. This address is {{origin}}.',
                    { origin: providers.origin },
                  )}
                </p>
              )}
              {providers?.demo && <DemoSignIn onDone={done} />}
              <ErrorNote>{error}</ErrorNote>
              {passkeysWork && (
                <button type="button" className="w-full text-center text-xs text-zinc-500 hover:underline" onClick={() => setStep({ kind: 'email', recovery: true })}>
                  {t('signin.lost', 'Lost your passkey? Get back in with an email code')}
                </button>
              )}
            </>
          )}

          {step.kind === 'email' && (
            <EmailStep
              recovery={step.recovery}
              busy={busy === 'send'}
              error={error}
              onBack={() => {
                setError(null);
                setStep({ kind: 'start' });
              }}
              onSend={(email) =>
                run('send', async () => {
                  try {
                    startCooldown(await sendCode(email));
                  } catch (e) {
                    // A code went to this address less than a minute ago: it is still good, so go and enter it.
                    if (!(e instanceof ApiError && e.code === 'code_cooldown')) throw e;
                    startCooldown(e.retryAfter ?? 60);
                  }
                  setStep({ kind: 'code', email, recovery: step.recovery });
                })
              }
            />
          )}

          {step.kind === 'code' && (
            <CodeStep
              email={step.email}
              recovery={step.recovery}
              busy={busy === 'code'}
              error={error}
              onBack={() => {
                setError(null);
                setStep({ kind: 'email', recovery: step.recovery });
              }}
              resendIn={resendIn}
              resendBusy={busy === 'send'}
              onResend={() =>
                run('send', async () => {
                  try {
                    startCooldown(await sendCode(step.email));
                    toast.show(t('signin.codeResent', 'New code sent to {{email}}', { email: step.email }));
                  } catch (e) {
                    if (e instanceof ApiError && e.retryAfter) startCooldown(e.retryAfter);
                    throw e;
                  }
                })
              }
              onSubmit={(code) =>
                run('code', async () => {
                  const verified = await verifyCode(step.email, code);
                  // The App Review login is signed in already (a session cookie): no passkey.
                  if (verified.mode === 'signedIn') {
                    await done();
                    return;
                  }
                  const next: Step = { kind: 'passkey', email: step.email, verified };
                  setStep(next);
                  // Someone who already has an account has no name to give: open the passkey sheet now.
                  // If they close it, the passkey step stays, with a button to try again.
                  if (verified.mode === 'recovery') {
                    await finishPasskey(verified);
                    await done();
                  }
                })
              }
            />
          )}

          {step.kind === 'passkey' && (
            <PasskeyStep
              askName={step.verified.mode !== 'recovery'}
              initialName={step.verified.suggestedName ?? ''}
              busy={busy === 'passkey-create' || busy === 'code'}
              error={error}
              onBack={() => {
                // The code is used up: start again from the email step.
                setError(null);
                setStep({ kind: 'email', recovery: step.verified.mode === 'recovery' });
              }}
              onSubmit={(name) =>
                run('passkey-create', async () => {
                  await finishPasskey(step.verified, name);
                  await done();
                })
              }
            />
          )}
        </div>

        <footer className="mt-6 space-y-1.5 text-center text-xs text-zinc-500">
          <p>{t('signin.openSource', 'Free and open source')}</p>
          <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
            <a className="inline-flex items-center gap-1 hover:text-zinc-300 hover:underline" href={brand.repository} target="_blank" rel="noreferrer">
              <GitHubIcon />
              GitHub
            </a>
            <span aria-hidden>·</span>
            <a className="hover:text-zinc-300 hover:underline" href="/terms">
              {t('legal.terms', 'Terms')}
            </a>
            <span aria-hidden>·</span>
            <a className="hover:text-zinc-300 hover:underline" href="/privacy">
              {t('legal.privacy', 'Privacy')}
            </a>
            {/* Computers get a quiet link to QR codes; phones get one line below instead. */}
            {!platform && (
              <>
                <span aria-hidden>·</span>
                <MobileAppsToggle open={appsOpen} onToggle={() => setAppsOpen((o) => !o)} controls="mobile-apps" />
              </>
            )}
          </p>
          {platform ? <MobileAppNudge platform={platform} /> : <MobileAppsPanel open={appsOpen} id="mobile-apps" />}
        </footer>
      </div>
    </div>
  );
}

function ProviderLink({ href, icon, label, dark }: { href: string; icon: ReactNode; label: string; dark?: boolean }) {
  return (
    <a
      href={href}
      className={
        dark
          ? 'flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-black text-base font-medium text-white hover:bg-zinc-800 dark:bg-white dark:text-black dark:hover:bg-zinc-200'
          : 'flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-white text-base font-medium text-zinc-800 ring-1 ring-zinc-300 hover:bg-zinc-50 dark:bg-zinc-800 dark:text-zinc-100 dark:ring-zinc-700'
      }
    >
      {icon}
      {label}
    </a>
  );
}

function EmailStep({
  recovery,
  busy,
  error,
  onBack,
  onSend,
}: {
  recovery: boolean;
  busy: boolean;
  error: string | null;
  onBack: () => void;
  onSend: (email: string) => void;
}) {
  const t = useT();
  const [email, setEmail] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (email.trim()) onSend(email.trim());
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <BackLink onClick={onBack} />
      <div>
        <h2 className="text-lg font-semibold">{recovery ? t('signin.recoverTitle', 'Get back in') : t('signin.createTitle', 'Create your passkey')}</h2>
        <p className="mt-1 text-sm text-zinc-500">
          {recovery
            ? t('signin.recoverBody', 'We will email you a code. Then you make a new passkey on this device.')
            : t('signin.createBody', 'We will email you a 6-digit code to confirm the address. Then your device saves a passkey: no password to remember.')}
        </p>
      </div>
      <Field label={t('signin.email', 'Email')}>
        {(id) => <Input id={id} type="email" autoComplete="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />}
      </Field>
      <ErrorNote>{error}</ErrorNote>
      <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy}>
        {t('signin.sendCode', 'Email me a code')}
      </Button>
    </form>
  );
}

function CodeStep({
  email,
  recovery,
  busy,
  error,
  onBack,
  resendIn,
  resendBusy,
  onResend,
  onSubmit,
}: {
  email: string;
  recovery: boolean;
  busy: boolean;
  error: string | null;
  onBack: () => void;
  /** Seconds until another code may be sent; 0 means now. */
  resendIn: number;
  resendBusy: boolean;
  onResend: () => void;
  onSubmit: (code: string) => void;
}) {
  const t = useT();
  const [code, setCode] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit(code.replace(/\D/g, ''));
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <BackLink onClick={onBack} />
      <div>
        <h2 className="text-lg font-semibold">{t('signin.checkEmail', 'Check your email')}</h2>
        <p className="mt-1 text-sm text-zinc-500">{t('signin.codeSent', 'We sent a 6-digit code to {{email}}. It works for 10 minutes.', { email })}</p>
      </div>
      <Field label={t('signin.code', 'Code')}>
        {(id) => (
          <Input
            id={id}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            required
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="123456"
            className="text-center text-2xl tracking-[0.4em]"
          />
        )}
      </Field>
      <ErrorNote>{error}</ErrorNote>
      <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy} disabled={code.replace(/\D/g, '').length !== 6}>
        {t('signin.verifyCode', 'Continue')}
      </Button>
      {resendIn > 0 ? (
        <p className="text-center text-xs text-zinc-500" aria-live="polite" data-testid="resend-countdown">
          {t('signin.resendIn', 'You can ask for a new code in {{time}}', { time: formatWait(resendIn) })}
        </p>
      ) : (
        <button type="button" onClick={onResend} disabled={resendBusy} className="w-full text-center text-xs text-zinc-500 hover:underline disabled:opacity-50">
          {resendBusy ? t('signin.resending', 'Sending…') : t('signin.resend', 'Send a new code')}
        </button>
      )}
      {recovery && <p className="text-center text-xs text-zinc-500">{t('signin.recoveryNext', 'Next, your device saves a new passkey for this account.')}</p>}
    </form>
  );
}

/** 42 → "0:42", 3600 → "60:00". */
function formatWait(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/**
 * After a correct code: new accounts give their name; everyone then creates the
 * passkey. The code is already used up, but the passkey can be tried again as
 * often as needed (for 15 minutes): closing the passkey sheet just leaves this
 * screen as it is.
 */
function PasskeyStep({
  askName,
  initialName,
  busy,
  error,
  onBack,
  onSubmit,
}: {
  askName: boolean;
  initialName: string;
  busy: boolean;
  error: string | null;
  onBack: () => void;
  onSubmit: (name: string | undefined) => void;
}) {
  const t = useT();
  const [name, setName] = useState(initialName);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!askName) onSubmit(undefined);
    else if (name.trim()) onSubmit(name.trim());
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <BackLink onClick={onBack} />
      <div>
        <h2 className="text-lg font-semibold">{askName ? t('signin.nameTitle', "What's your name?") : t('signin.recoverPasskeyTitle', 'Save a new passkey')}</h2>
        <p className="mt-1 text-sm text-zinc-500">
          {askName
            ? t('signin.nameBody', 'Your email is confirmed. Friends see this name on shared expenses. You can change it later.')
            : t('signin.recoverPasskeyBody', 'Your email is confirmed. Save a passkey on this device to get back into your account.')}
        </p>
      </div>
      {askName && (
        <Field label={t('signin.name', 'Your name')}>
          {(id) => (
            <Input
              id={id}
              autoComplete="name"
              required
              autoFocus
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('signin.namePlaceholder', 'Alex Kim')}
            />
          )}
        </Field>
      )}
      <ErrorNote>{error}</ErrorNote>
      <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy} disabled={askName && !name.trim()}>
        {t('signin.makePasskey', 'Create passkey and continue')}
      </Button>
      <p className="text-center text-xs text-zinc-500">
        {t('signin.passkeyHelp', 'Your device asks where to save the passkey (iCloud Keychain, Google Password Manager or a password app). Closed it by mistake? Just press the button again.')}
      </p>
    </form>
  );
}

function BackLink({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <button type="button" onClick={onClick} className="-ml-1 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">
      <ArrowLeft className="size-4" />
      {t('common.back', 'Back')}
    </button>
  );
}

/** Local dev only: try the app without a passkey (for example through a shared dev URL). */
function DemoSignIn({ onDone }: { onDone: () => Promise<void> }) {
  const t = useT();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/api/dev/signin', { json: { name: name.trim() || 'Demo' } });
      const groups = await api<{ groups: unknown[] }>('/api/groups');
      if (groups.groups.length === 0) await api('/api/dev/seed', { json: {} });
      await onDone();
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-2 rounded-2xl border border-dashed border-amber-300 bg-amber-50/60 p-3 dark:border-amber-700 dark:bg-amber-950/30">
      <p className="flex items-center gap-1.5 text-xs font-medium text-amber-800 dark:text-amber-200">
        <Sparkles className="size-3.5" />
        {t('signin.demoTitle', 'Local dev only: demo sign-in with sample data')}
      </p>
      <div className="flex gap-2">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('signin.demoName', 'Any name')} aria-label={t('signin.demoName', 'Any name')} />
        <Button type="submit" busy={busy}>
          {t('signin.demoGo', 'Try it')}
        </Button>
      </div>
      <ErrorNote>{error}</ErrorNote>
    </form>
  );
}

function AppleLogo() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden>
      <path d="M16.37 12.6c-.03-2.65 2.17-3.93 2.27-3.99-1.24-1.81-3.16-2.06-3.84-2.09-1.63-.17-3.19.96-4.02.96-.83 0-2.1-.94-3.46-.91-1.78.03-3.42 1.04-4.34 2.63-1.85 3.2-.47 7.94 1.33 10.54.88 1.27 1.93 2.7 3.3 2.65 1.33-.05 1.83-.86 3.43-.86 1.6 0 2.05.86 3.45.83 1.43-.03 2.33-1.29 3.2-2.57 1.01-1.47 1.42-2.9 1.45-2.97-.03-.01-2.77-1.06-2.8-4.22zM13.73 4.82c.73-.89 1.22-2.12 1.09-3.35-1.05.04-2.33.7-3.08 1.59-.68.78-1.27 2.03-1.11 3.24 1.17.09 2.37-.6 3.1-1.48z" />
    </svg>
  );
}

/** The GitHub mark as a thin outline (the same drawing as the iOS and Android icons). */
function GitHubIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.4 5.4 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
      <path d="M9 18c-4.51 2-5-2-7-2" />
    </svg>
  );
}

function GoogleLogo() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden>
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
  );
}
