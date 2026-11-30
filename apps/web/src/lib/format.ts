import { currencyExponent, formatAmount, isCurrency } from '@opensplit/core';
import type { Amounts } from './types';

/**
 * Display a minor-unit amount in a currency. Display only: math always stays
 * in integer minor units (packages/core).
 */
export function money(minor: number, currency: string, options: { signed?: boolean } = {}): string {
  const exponent = isCurrency(currency) ? currencyExponent(currency) : 2;
  const plain = isCurrency(currency) ? formatAmount(Math.abs(minor), currency) : String(Math.abs(minor));
  let text: string;
  try {
    text = new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      minimumFractionDigits: exponent,
      maximumFractionDigits: exponent,
    }).format(Number(plain));
  } catch {
    text = `${plain} ${currency}`;
  }
  if (minor < 0 && options.signed) return `−${text}`;
  if (minor > 0 && options.signed) return `+${text}`;
  return text;
}

/** Several currencies in one line: "$12.00 + €4.50". */
export function amountsText(amounts: Amounts, options: { abs?: boolean } = {}): string {
  return amounts.map((a) => money(options.abs ? Math.abs(a.amount) : a.amount, a.currency)).join(' + ');
}

export function shortDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export function monthLabel(date: string): string {
  const [y, m] = date.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function relativeTime(ms: number): string {
  const diff = Date.now() - ms;
  const minute = 60_000;
  if (diff < minute) return 'just now';
  if (diff < 60 * minute) return `${Math.floor(diff / minute)} min ago`;
  if (diff < 24 * 60 * minute) return `${Math.floor(diff / (60 * minute))} h ago`;
  if (diff < 7 * 24 * 60 * minute) return `${Math.floor(diff / (24 * 60 * minute))} d ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

/** Today as YYYY-MM-DD in the browser's time zone. */
export function today(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function firstName(name: string): string {
  return name.split(/\s+/)[0] ?? name;
}
