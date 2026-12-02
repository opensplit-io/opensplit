import { useEffect } from 'react';
import { useToast } from '../components/toast';
import { api } from './api';
import { useT } from './i18n';
import { queryClient } from './query';

/**
 * Buy the receipt pack on the web with Stripe Checkout. `returnPath` is the
 * page to come back to (Settings, or the receipt being sorted).
 */
export async function startTopUp(returnPath: string): Promise<void> {
  const { url } = await api<{ url: string }>('/api/billing/stripe/checkout', { json: { returnPath } });
  window.location.assign(url);
}

/** Sessions already confirmed in this tab (React runs effects twice in development). */
const handled = new Set<string>();

/**
 * Back from Stripe Checkout (`?credits=thanks&session_id=cs_…` on any page):
 * ask the server to confirm the payment, so the credits show at once instead of
 * waiting for Stripe's webhook. Mounted once, in the app layout.
 */
export function useCheckoutReturn(): void {
  const toast = useToast();
  const t = useT();
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('credits') !== 'thanks') return;
    const sessionId = url.searchParams.get('session_id');
    url.searchParams.delete('credits');
    url.searchParams.delete('session_id');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    if (!sessionId || handled.has(sessionId)) return;
    handled.add(sessionId);

    const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: ['billing'] }), queryClient.invalidateQueries({ queryKey: ['ai'] })]);
    void api<{ credits: number; paid: boolean }>('/api/billing/stripe/confirm', { json: { sessionId } })
      .then(async (result) => {
        await refresh();
        toast.show(
          result.paid
            ? t('credits.added', 'Thank you! 100 receipt scans added. Our Claude bill thanks you too.')
            : t('credits.pending', 'Thank you! Your credits arrive as soon as the payment is confirmed.'),
        );
      })
      .catch(() => {
        // The webhook still adds them; check again shortly.
        toast.show(t('credits.pending', 'Thank you! Your credits arrive as soon as the payment is confirmed.'));
        window.setTimeout(() => void refresh(), 4000);
      });
  }, [toast, t]);
}
