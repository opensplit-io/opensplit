import { brand } from '@opensplit/brand';
import { Link, Navigate, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  Activity,
  BarChart3,
  ChevronsUpDown,
  CloudUpload,
  Home,
  ListOrdered,
  LogOut,
  Pencil,
  Plus,
  Search,
  Settings,
  Shield,
  User,
  Users,
  WifiOff,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError } from '../lib/api';
import { useCheckoutReturn } from '../lib/billing';
import { codeMessage, messageFor } from '../lib/errors';
import { useT } from '../lib/i18n';
import { useLiveUpdates } from '../lib/live';
import { useOutbox, useOutboxSync } from '../lib/outbox';
import { queryClient, refreshAll, useActivity, useMe } from '../lib/query';
import { AppContext, useApp, type AppActions, type ExpenseDraft, type SettleDraft } from './app-context';
import { CommandMenu } from './command-menu';
import { ExpenseDetail } from './expense-detail';
import { ExpenseDialog } from './expense-dialog';
import { SettleDialog } from './settle-dialog';
import { useToast } from './toast';
import { Avatar, Button, cx, Dialog, ErrorNote, Field, Input, PageLoading } from './ui';

export function AppLayout() {
  const me = useMe();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [expense, setExpense] = useState<ExpenseDraft | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [settle, setSettle] = useState<SettleDraft | null>(null);
  const [command, setCommand] = useState(false);
  const live = useLiveUpdates(Boolean(me.data));
  const waiting = useOutbox();
  const toast = useToast();
  const t = useT();
  useCheckoutReturn();
  useOutboxSync(Boolean(me.data), (rejected) => {
    for (const r of rejected) toast.show(t('outbox.rejected', '“{{name}}” could not be saved: {{why}}', { name: r.item.label, why: codeMessage(r.code) }));
  });

  const actions = useMemo<AppActions | null>(
    () =>
      me.data
        ? {
            me: me.data,
            addExpense: (draft = {}) => setExpense(draft),
            openExpense: (id) => setDetail(id),
            settleUp: (draft = {}) => setSettle(draft),
            openCommand: () => setCommand(true),
          }
        : null,
    [me.data],
  );

  // Cmd-K / Ctrl-K opens the command menu; "n" starts a new expense.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommand((open) => !open);
      } else if (!typing && !event.metaKey && !event.ctrlKey && !event.altKey && event.key === 'n' && !document.querySelector('[role=dialog]')) {
        event.preventDefault();
        setExpense({ groupId: groupFromPath(pathname) ?? null, friendId: friendFromPath(pathname) });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pathname]);

  const closeExpense = useCallback(() => setExpense(null), []);
  const closeDetail = useCallback(() => setDetail(null), []);
  const closeSettle = useCallback(() => setSettle(null), []);
  const closeCommand = useCallback(() => setCommand(false), []);

  if (me.isPending) return <PageLoading />;
  if (me.error instanceof ApiError && me.error.status === 401) {
    // While the redirect is under way this layout can render once more with
    // the new path; do not send /signin back to itself as "next".
    const next = pathname === '/' || pathname.startsWith('/signin') ? undefined : pathname;
    return <Navigate to="/signin" search={next ? { next } : {}} replace />;
  }
  if (!actions) return <ConnectionError onRetry={() => void me.refetch()} />;

  const groupId = groupFromPath(pathname);
  const friendId = friendFromPath(pathname);

  return (
    <AppContext.Provider value={actions}>
      <div className="min-h-dvh md:flex">
        <Sidebar pathname={pathname} />
        <div className="flex min-w-0 flex-1 flex-col">
          {live === 'offline' && (
            <div className="flex items-center justify-center gap-2 bg-amber-100 px-3 py-1.5 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              <WifiOff className="size-3.5" />
              <LiveNote />
            </div>
          )}
          {waiting.length > 0 && (
            <div role="status" className="flex items-center justify-center gap-2 bg-sky-100 px-3 py-1.5 text-xs text-sky-900 dark:bg-sky-950 dark:text-sky-200">
              <CloudUpload className="size-3.5" />
              {t('outbox.waiting', '{{n}} waiting to sync: {{names}}', { n: waiting.length, names: waiting.map((w) => w.label).join(', ').slice(0, 80) })}
            </div>
          )}
          {/* The admin table needs more room than the rest of the app. */}
          <main className={cx('mx-auto w-full flex-1 px-4 pt-4 pb-28 md:px-8 md:pt-8 md:pb-12', pathname.startsWith('/admin') ? 'max-w-6xl' : 'max-w-3xl')}>
            <Outlet />
          </main>
        </div>
      </div>
      <TabBar pathname={pathname} onAdd={() => setExpense({ groupId: groupId ?? null, friendId })} />

      {expense && <ExpenseDialog draft={expense} onClose={closeExpense} />}
      {detail && (
        <ExpenseDetail
          id={detail}
          onClose={closeDetail}
          onEdit={(id) => {
            setDetail(null);
            setExpense({ expenseId: id });
          }}
        />
      )}
      {settle && <SettleDialog draft={settle} onClose={closeSettle} />}
      {command && <CommandMenu onClose={closeCommand} />}
    </AppContext.Provider>
  );
}

function LiveNote() {
  const t = useT();
  return <span>{t('live.offline', 'Live updates paused. Reconnecting…')}</span>;
}

export function groupFromPath(pathname: string): string | undefined {
  return /^\/groups\/([^/]+)/.exec(pathname)?.[1];
}

export function friendFromPath(pathname: string): string | undefined {
  return /^\/friends\/([^/]+)/.exec(pathname)?.[1];
}

function ConnectionError({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <WifiOff className="size-8 text-zinc-400" />
      <p className="font-medium">{t('app.unreachable', 'OpenSplit cannot reach its server right now.')}</p>
      <Button onClick={onRetry}>{t('common.retry', 'Try again')}</Button>
    </div>
  );
}

interface NavItem {
  to: '/' | '/groups' | '/friends' | '/activity' | '/expenses' | '/charts' | '/settings';
  label: string;
  icon: ReactNode;
  match: (path: string) => boolean;
}

function useNav(): NavItem[] {
  const t = useT();
  return [
    { to: '/', label: t('nav.dashboard', 'Dashboard'), icon: <Home className="size-5" />, match: (p) => p === '/' },
    { to: '/groups', label: t('nav.groups', 'Groups'), icon: <Users className="size-5" />, match: (p) => p.startsWith('/groups') },
    { to: '/friends', label: t('nav.friends', 'Friends'), icon: <User className="size-5" />, match: (p) => p.startsWith('/friends') },
    { to: '/activity', label: t('nav.activity', 'Activity'), icon: <Activity className="size-5" />, match: (p) => p.startsWith('/activity') },
    { to: '/expenses', label: t('nav.all', 'All expenses'), icon: <ListOrdered className="size-5" />, match: (p) => p.startsWith('/expenses') },
    { to: '/charts', label: t('nav.charts', 'Charts'), icon: <BarChart3 className="size-5" />, match: (p) => p.startsWith('/charts') },
    { to: '/settings', label: t('nav.settings', 'Settings'), icon: <Settings className="size-5" />, match: (p) => p.startsWith('/settings') },
  ];
}

function UnreadBadge() {
  const unread = useActivity().data?.unread ?? 0;
  if (unread === 0) return null;
  return (
    <span className="ml-auto rounded-full bg-owe px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">{unread > 99 ? '99+' : unread}</span>
  );
}

function Sidebar({ pathname }: { pathname: string }) {
  const t = useT();
  const nav = useNav();
  const { addExpense, openCommand, me } = useApp();
  return (
    <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-r border-zinc-200 bg-white px-3 py-5 md:flex dark:border-white/10 dark:bg-zinc-950">
      <Link to="/" className="mb-6 flex items-center gap-2 px-3">
        <img src="/favicon-64.png" alt="" width={32} height={32} className="size-8" />
        <span className="text-lg font-bold tracking-tight">{brand.name}</span>
      </Link>
      <Button variant="primary" className="mx-1 mb-2" icon={<Plus className="size-4" />} onClick={() => addExpense({ groupId: groupFromPath(pathname) ?? null, friendId: friendFromPath(pathname) })}>
        {t('expense.add', 'Add expense')}
      </Button>
      <button
        type="button"
        onClick={openCommand}
        className="mx-1 mb-4 flex items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-zinc-500 ring-1 ring-zinc-200 hover:bg-zinc-50 dark:ring-zinc-700 dark:hover:bg-zinc-800"
      >
        <Search className="size-4" />
        <span className="flex-1">{t('nav.search', 'Search or quick add')}</span>
        <kbd className="rounded bg-zinc-100 px-1.5 text-[10px] font-medium dark:bg-zinc-800">⌘K</kbd>
      </button>
      <nav className="flex flex-col gap-0.5">
        {nav.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            className={cx(
              'flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium',
              item.match(pathname)
                ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200'
                : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800',
            )}
          >
            {item.icon}
            {item.label}
            {item.to === '/activity' && <UnreadBadge />}
          </Link>
        ))}
      </nav>
      <ProfileMenu />
    </aside>
  );
}

/**
 * The person at the bottom of the sidebar. Clicking opens a small menu:
 * change your name, settings, sign out.
 */
function ProfileMenu() {
  const t = useT();
  const { me } = useApp();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const signOut = async () => {
    setSigningOut(true);
    try {
      await api('/api/auth/logout', { json: {} });
    } catch {
      // Signed out on this device either way.
    } finally {
      queryClient.clear();
      await navigate({ to: '/signin' });
    }
  };

  const item = 'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800';
  return (
    <div ref={box} className="relative mt-auto pt-4">
      {open && (
        <div role="menu" aria-label={t('profile.menu', 'Your account')} className="absolute inset-x-1 bottom-full mb-2 rounded-2xl bg-white p-1.5 shadow-xl ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-white/10">
          <div className="truncate px-3 pt-1.5 pb-2 text-xs text-zinc-500">{me.email ?? me.name}</div>
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              setRenaming(true);
            }}
          >
            <Pencil className="size-4" />
            {t('profile.rename', 'Change your name')}
          </button>
          <Link role="menuitem" to="/settings" className={item} onClick={() => setOpen(false)}>
            <Settings className="size-4" />
            {t('nav.settings', 'Settings')}
          </Link>
          {me.isAdmin && (
            <Link role="menuitem" to="/admin" className={item} onClick={() => setOpen(false)}>
              <Shield className="size-4" />
              {t('nav.admin', 'Admin')}
            </Link>
          )}
          <div className="my-1 border-t border-zinc-100 dark:border-zinc-800" />
          <button type="button" role="menuitem" className={cx(item, 'text-red-600 dark:text-red-400')} disabled={signingOut} onClick={() => void signOut()}>
            <LogOut className="size-4" />
            {signingOut ? t('profile.signingOut', 'Signing out…') : t('settings.signOut', 'Sign out')}
          </button>
        </div>
      )}
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
      >
        <Avatar name={me.name} id={me.id} size="sm" />
        <span className="min-w-0 flex-1 truncate text-zinc-700 dark:text-zinc-200">{me.name}</span>
        <ChevronsUpDown className="size-4 shrink-0 text-zinc-400" />
      </button>
      {renaming && <RenameDialog onClose={() => setRenaming(false)} />}
    </div>
  );
}

function RenameDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const { me } = useApp();
  const [name, setName] = useState(me.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!name.trim() || name.trim() === me.name) return onClose();
    setBusy(true);
    setError(null);
    try {
      await api('/api/me', { method: 'PATCH', json: { name: name.trim() } });
      await refreshAll();
      toast.show(t('profile.renamed', 'Name saved'));
      onClose();
    } catch (e) {
      setError(messageFor(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('profile.rename', 'Change your name')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button variant="primary" busy={busy} disabled={!name.trim()} onClick={() => void save()}>
            {t('common.save', 'Save')}
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => void save(e)} className="space-y-3">
        <Field label={t('signin.name', 'Your name')} hint={t('profile.renameHint', 'Friends see this name on shared expenses.')}>
          {(id) => <Input id={id} autoFocus autoComplete="name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <ErrorNote>{error}</ErrorNote>
      </form>
    </Dialog>
  );
}

function TabBar({ pathname, onAdd }: { pathname: string; onAdd: () => void }) {
  const t = useT();
  const nav = useNav();
  const tabs = [nav[0]!, nav[1]!, nav[2]!, nav[3]!];
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-zinc-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden dark:border-zinc-800 dark:bg-zinc-900/95">
      <div className="relative grid grid-cols-5 items-end">
        {tabs.slice(0, 2).map((item) => (
          <TabLink key={item.to} item={item} active={item.match(pathname)} />
        ))}
        <div className="flex justify-center">
          <button
            type="button"
            onClick={onAdd}
            aria-label={t('expense.add', 'Add expense')}
            className="-mt-5 mb-1.5 flex size-14 items-center justify-center rounded-full bg-brand-500 text-black shadow-lg shadow-brand-500/30 active:scale-95"
          >
            <Plus className="size-7" />
          </button>
        </div>
        {tabs.slice(2).map((item) => (
          <TabLink key={item.to} item={item} active={item.match(pathname)} />
        ))}
      </div>
    </nav>
  );
}

function TabLink({ item, active }: { item: NavItem; active: boolean }) {
  return (
    <Link
      to={item.to}
      className={cx('flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium', active ? 'text-brand-700 dark:text-brand-200' : 'text-zinc-500')}
    >
      <span className="relative">
        {item.icon}
        {item.to === '/activity' && (
          <span className="absolute -top-1 -right-2">
            <UnreadDot />
          </span>
        )}
      </span>
      {item.label}
    </Link>
  );
}

function UnreadDot() {
  const unread = useActivity().data?.unread ?? 0;
  return unread > 0 ? <span className="block size-2 rounded-full bg-owe" /> : null;
}

/** Page title row with optional actions on the right. */
export function PageHeader({ title, subtitle, actions, leading }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; leading?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-center gap-3">
      {leading}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-2xl font-bold tracking-tight">{title}</h1>
        {subtitle && <div className="mt-0.5 text-sm text-zinc-500">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
