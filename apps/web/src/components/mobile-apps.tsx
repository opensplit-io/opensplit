import { brand } from '@opensplit/brand';
import { Smartphone } from 'lucide-react';
import { useMemo } from 'react';
import { renderSVG } from 'uqr';
import { useT } from '../lib/i18n';
import { cx } from './ui';

/**
 * The native apps, mentioned quietly at the bottom of the sign-in page.
 * On a computer: a "Mobile apps" link opens two QR codes to scan.
 * On a phone: one small line and that phone's store badge.
 * A store URL of null (packages/brand/brand.json) shows "Coming soon".
 */

export type Platform = 'ios' | 'android';

interface Store {
  id: Platform;
  name: string;
  store: string;
  href: string | null;
}

const STORES: Store[] = [
  { id: 'ios', name: 'iPhone & iPad', store: 'App Store', href: brand.stores.appStore },
  { id: 'android', name: 'Android', store: 'Google Play', href: brand.stores.googlePlay },
];

/** 'ios' or 'android' on a phone or tablet, otherwise null. */
export function detectPlatform(): Platform | null {
  if (typeof navigator === 'undefined') return null;
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua)) return 'ios';
  // iPadOS says it is a Mac; touch gives it away.
  if (/mac os x/i.test(ua) && navigator.maxTouchPoints > 1) return 'ios';
  return null;
}

/** The "Mobile apps" link for the footer's link row (computers only). */
export function MobileAppsToggle({ open, onToggle, controls }: { open: boolean; onToggle: () => void; controls: string }) {
  const t = useT();
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className="inline-flex items-center gap-1 hover:text-zinc-300 hover:underline"
    >
      <Smartphone className="size-3.5" strokeWidth={1.5} aria-hidden />
      {t('apps.toggle', 'Mobile apps')}
    </button>
  );
}

/** QR codes to scan from a computer. Folds open under the footer links. */
export function MobileAppsPanel({ open, id }: { open: boolean; id: string }) {
  const t = useT();
  return (
    <div
      id={id}
      inert={!open}
      className={cx(
        // visibility waits for the fold to finish, then hides the closed panel for real.
        'grid transition-[grid-template-rows,opacity,visibility] duration-300 ease-out',
        open ? 'visible grid-rows-[1fr] opacity-100' : 'invisible grid-rows-[0fr] opacity-0',
      )}
    >
      <div className="overflow-hidden">
        <div className="flex justify-center gap-10 pt-5">
          {STORES.map((s) => (
            <StoreQr key={s.id} store={s} />
          ))}
        </div>
        <p className="mt-4 text-[11px] text-zinc-500">
          {t('apps.qrNote', "Scan with your phone's camera. Or don't: the web app does everything. You do you. ✌️")}
        </p>
      </div>
    </div>
  );
}

function StoreQr({ store }: { store: Store }) {
  const t = useT();
  const svg = useMemo(() => (store.href ? renderSVG(store.href, { border: 1 }) : null), [store.href]);
  return (
    <div className="flex flex-col items-center">
      {svg && store.href ? (
        <a
          href={store.href}
          target="_blank"
          rel="noreferrer"
          aria-label={t('apps.qrLabel', '{{name}} app on the {{store}}', { name: store.name, store: store.store })}
          className="block size-24 rounded-xl bg-white p-1"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <div className="flex size-24 items-center justify-center rounded-xl border border-dashed border-zinc-300 text-[11px] text-zinc-400 dark:border-zinc-700 dark:text-zinc-500">
          {t('apps.soon', 'Coming soon')}
        </div>
      )}
      <div className="mt-2 text-xs font-medium text-zinc-600 dark:text-zinc-300">{store.name}</div>
      <div className="text-[11px] text-zinc-500">{store.store}</div>
    </div>
  );
}

/** On a phone: one quiet line and the store badge for that phone. */
export function MobileAppNudge({ platform }: { platform: Platform }) {
  const t = useT();
  const store = STORES.find((s) => s.id === platform)!;
  const device = platform === 'ios' ? 'iPhone' : 'Android';
  return (
    <div className="mt-5 flex flex-col items-center gap-2">
      <p className="text-[11px] text-zinc-500">
        {store.href
          ? t('apps.nudgeLive', "Psst 🤫 there's a native {{device}} app too. Totally optional, you do you. ✌️", { device })
          : t('apps.nudgeSoon', 'Psst 🤫 a native {{device}} app is on its way. Totally optional, you do you. ✌️', { device })}
      </p>
      <StoreBadge store={store} />
    </div>
  );
}

function StoreBadge({ store }: { store: Store }) {
  const t = useT();
  const body = (
    <>
      {store.id === 'ios' ? <AppleMark /> : <PlayMark />}
      <span>{store.store}</span>
      {!store.href && <span className="text-zinc-500">· {t('apps.soonShort', 'soon')}</span>}
    </>
  );
  const className = 'inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-medium text-zinc-600 ring-1 ring-zinc-300 dark:text-zinc-300 dark:ring-zinc-700';
  return store.href ? (
    <a href={store.href} target="_blank" rel="noreferrer" className={cx(className, 'hover:bg-zinc-100 dark:hover:bg-zinc-800')}>
      {body}
    </a>
  ) : (
    <span className={className}>{body}</span>
  );
}

function AppleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-3.5" fill="currentColor" aria-hidden>
      <path d="M16.37 12.6c-.03-2.65 2.17-3.93 2.27-3.99-1.24-1.81-3.16-2.06-3.84-2.09-1.63-.17-3.19.96-4.02.96-.83 0-2.1-.94-3.46-.91-1.78.03-3.42 1.04-4.34 2.63-1.85 3.2-.47 7.94 1.33 10.54.88 1.27 1.93 2.7 3.3 2.65 1.33-.05 1.83-.86 3.43-.86 1.6 0 2.05.86 3.45.83 1.43-.03 2.33-1.29 3.2-2.57 1.01-1.47 1.42-2.9 1.45-2.97-.03-.01-2.77-1.06-2.8-4.22zM13.73 4.82c.73-.89 1.22-2.12 1.09-3.35-1.05.04-2.33.7-3.08 1.59-.68.78-1.27 2.03-1.11 3.24 1.17.09 2.37-.6 3.1-1.48z" />
    </svg>
  );
}

/** A thin outline of the Google Play triangle. */
function PlayMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" aria-hidden>
      <path d="M5 3.5v17a.6.6 0 0 0 .9.5l14.3-8.5a.6.6 0 0 0 0-1L5.9 3a.6.6 0 0 0-.9.5z" />
      <path d="M5.2 3.2 14.5 12l-9.3 8.8" />
    </svg>
  );
}
