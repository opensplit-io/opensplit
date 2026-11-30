import { formatAmount, type Minor } from './money';

/**
 * Settle up links: open the payment app with the amount filled in. OpenSplit
 * never moves money itself; the person pays in their own app, then records
 * the payment.
 */
export type PaymentApp = 'venmo' | 'paypal' | 'cashapp' | 'revolut' | 'upi' | 'monzo';

export interface PaymentLink {
  app: PaymentApp;
  label: string;
  /** Opens the app on a phone that has it. */
  appUrl?: string;
  /** Works everywhere (the provider's own web page). */
  webUrl: string;
}

/** Which apps take which currencies. */
const CURRENCIES: Record<PaymentApp, string[] | 'any'> = {
  venmo: ['USD'],
  cashapp: ['USD', 'GBP'],
  paypal: 'any',
  revolut: 'any',
  upi: ['INR'],
  monzo: ['GBP'],
};

const LABELS: Record<PaymentApp, string> = {
  venmo: 'Venmo',
  paypal: 'PayPal',
  cashapp: 'Cash App',
  revolut: 'Revolut',
  upi: 'UPI',
  monzo: 'Monzo',
};

export function supports(app: PaymentApp, currency: string): boolean {
  const list = CURRENCIES[app];
  return list === 'any' || list.includes(currency);
}

/** Strip a leading @ or $ and anything outside the safe handle alphabet. */
function clean(handle: string): string {
  return handle.trim().replace(/^[@$]/, '').replace(/[^A-Za-z0-9._@-]/g, '');
}

/**
 * Links for paying `handles` (the payee's handles) `amount` minor units of
 * `currency`. Apps that do not take the currency are left out.
 */
export function paymentLinks(
  handles: Partial<Record<PaymentApp, string>>,
  amount: Minor,
  currency: string,
  note: string,
): PaymentLink[] {
  const value = formatAmount(amount, currency);
  const memo = encodeURIComponent(note.slice(0, 100));
  const out: PaymentLink[] = [];
  for (const app of Object.keys(LABELS) as PaymentApp[]) {
    const raw = handles[app];
    if (!raw || !supports(app, currency)) continue;
    const h = clean(raw);
    if (!h) continue;
    const label = LABELS[app];
    switch (app) {
      case 'venmo':
        out.push({
          app,
          label,
          appUrl: `venmo://paycharge?txn=pay&recipients=${encodeURIComponent(h)}&amount=${value}&note=${memo}`,
          webUrl: `https://venmo.com/${encodeURIComponent(h)}?txn=pay&amount=${value}&note=${memo}`,
        });
        break;
      case 'paypal':
        out.push({ app, label, webUrl: `https://paypal.me/${encodeURIComponent(h)}/${value}${currency}` });
        break;
      case 'cashapp':
        out.push({ app, label, webUrl: `https://cash.app/$${encodeURIComponent(h)}/${value}` });
        break;
      case 'revolut':
        out.push({ app, label, webUrl: `https://revolut.me/${encodeURIComponent(h)}` });
        break;
      case 'upi': {
        const url = `upi://pay?pa=${encodeURIComponent(h)}&am=${value}&cu=${currency}&tn=${memo}`;
        out.push({ app, label, appUrl: url, webUrl: url });
        break;
      }
      case 'monzo':
        out.push({ app, label, webUrl: `https://monzo.me/${encodeURIComponent(h)}/${value}` });
        break;
    }
  }
  return out;
}
