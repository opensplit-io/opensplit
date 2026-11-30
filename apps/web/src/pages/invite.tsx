import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { Users } from 'lucide-react';
import { useState } from 'react';
import { Button, ErrorNote, PageLoading } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { messageFor } from '../lib/errors';
import { useT } from '../lib/i18n';
import { refreshAll, useMe } from '../lib/query';
import type { Group } from '../lib/types';

interface InvitePreview {
  group: { id: string; name: string; type: string; memberCount: number };
  inviter: { name: string };
}

/** /invite/<token>: a public preview, then "Join" (signing in first when needed). */
export function InvitePage() {
  const t = useT();
  const { token } = useParams({ from: '/invite/$token' });
  const navigate = useNavigate();
  const me = useMe();
  const preview = useQuery({ queryKey: ['invite', token], queryFn: () => api<InvitePreview>(`/api/invites/${encodeURIComponent(token)}`), retry: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      const group = await api<Group>(`/api/invites/${encodeURIComponent(token)}/accept`, { json: {} });
      await refreshAll();
      await navigate({ to: '/groups/$groupId', params: { groupId: group.id } });
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-gradient-to-b from-brand-50 to-white px-4 dark:banana-glow">
      <img src="/icon-192.png" alt="" width={72} height={72} className="icon-glow mb-6 size-18" />
      <div className="w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-sm ring-1 ring-zinc-200/80 dark:bg-zinc-900/70 dark:ring-white/10 dark:backdrop-blur-xl">
        {preview.isPending ? (
          <PageLoading />
        ) : !preview.data ? (
          <>
            <h1 className="text-lg font-semibold">{t('invite.invalid', 'This invite link does not work')}</h1>
            <p className="mt-2 text-sm text-zinc-500">{t('invite.invalidBody', 'It may have expired, or someone made a new link. Ask for a new one.')}</p>
            <Link to="/" className="mt-4 inline-block text-sm font-medium text-brand-700 dark:text-brand-300 hover:underline">
              {t('invite.home', 'Go to OpenSplit')}
            </Link>
          </>
        ) : (
          <>
            <span className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-200">
              <Users className="size-7" />
            </span>
            <h1 className="text-lg font-semibold">{t('invite.title', 'Join “{{name}}”', { name: preview.data.group.name })}</h1>
            <p className="mt-1 text-sm text-zinc-500">
              {t('invite.body', '{{name}} invited you. {{n}} people are in this group.', { name: preview.data.inviter.name, n: preview.data.group.memberCount })}
            </p>
            <div className="mt-6">
              {me.data ? (
                <Button variant="primary" size="lg" className="w-full" busy={busy} onClick={() => void join()}>
                  {t('invite.join', 'Join the group')}
                </Button>
              ) : me.error instanceof ApiError && me.error.status === 401 ? (
                <Link to="/signin" search={{ next: `/invite/${token}` }} className="flex h-12 w-full items-center justify-center rounded-xl bg-brand-500 font-semibold text-black hover:bg-brand-400">
                  {t('invite.signIn', 'Sign in to join')}
                </Link>
              ) : (
                <PageLoading />
              )}
            </div>
            <ErrorNote>{error}</ErrorNote>
          </>
        )}
      </div>
    </div>
  );
}
