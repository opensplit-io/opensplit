import { brand } from '@opensplit/brand';

/**
 * A small, email-client-safe HTML layout (tables and inline styles only) with
 * a plain-text twin. Every email OpenSplit sends goes through this, so they
 * all look the same and all have a text part.
 */

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

export interface EmailBody {
  title: string;
  /** Paragraphs or bullet lines, plain text. */
  lines: { text: string; tone?: 'owed' | 'owe' | 'muted' }[];
  button?: { label: string; url: string };
  footer?: string;
}

const COLORS = { owed: brand.colors.owed, owe: brand.colors.owe, muted: '#6B7280' };

export function renderEmail(body: EmailBody): { html: string; text: string } {
  const rows = body.lines
    .map((line) => {
      const color = line.tone ? COLORS[line.tone] : '#1F2933';
      return `<tr><td style="padding:4px 0;font:15px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:${color}">${escapeHtml(line.text)}</td></tr>`;
    })
    .join('');
  const button = body.button
    ? `<tr><td style="padding:20px 0 8px"><a href="${escapeHtml(body.button.url)}" style="display:inline-block;background:${brand.colors.primary};color:#fff;text-decoration:none;font:600 15px -apple-system,Segoe UI,Helvetica,Arial,sans-serif;padding:12px 20px;border-radius:10px">${escapeHtml(body.button.label)}</a></td></tr>`
    : '';
  const footer = body.footer ?? `You get this email from ${brand.name}. Change which emails you get in Settings.`;
  const html = `<!doctype html><html><body style="margin:0;background:#F4F5F7">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F5F7;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:16px;padding:28px">
<tr><td style="font:700 18px -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:${brand.colors.primary};padding-bottom:4px">${escapeHtml(brand.name)}</td></tr>
<tr><td style="font:600 20px/1.3 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#111827;padding:8px 0 12px">${escapeHtml(body.title)}</td></tr>
${rows}${button}
<tr><td style="padding-top:24px;font:12px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#9CA3AF">${escapeHtml(footer)}</td></tr>
</table></td></tr></table></body></html>`;
  const text = [body.title, '', ...body.lines.map((l) => l.text), ...(body.button ? ['', `${body.button.label}: ${body.button.url}`] : []), '', footer].join('\n');
  return { html, text };
}
