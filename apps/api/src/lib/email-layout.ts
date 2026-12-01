import { brand } from '@opensplit/brand';

/**
 * A small, email-client-safe HTML layout (tables and inline styles only) with
 * a plain-text twin. Every email OpenSplit sends goes through this, so they
 * all look the same and all have a text part.
 *
 * The look follows the app: a black header with the banana icon and the name
 * in banana yellow, then a white card (most email clients force light
 * backgrounds, so the body stays light for readable text everywhere).
 */

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

export interface EmailBody {
  title: string;
  /** Paragraphs or bullet lines, plain text. */
  lines: { text: string; tone?: 'owed' | 'owe' | 'muted' }[];
  /** A sign-in code, shown large in its own box. */
  code?: string;
  button?: { label: string; url: string };
  footer?: string;
  /** The hidden first line inbox lists show next to the subject. */
  preheader?: string;
  /** Where the logo is loaded from. Default: the public site. */
  origin?: string;
}

const FONT = '-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif';
const INK = '#111111';
const COLORS = { owed: brand.colors.owed, owe: brand.colors.owe, muted: '#6B7280' };
/** Banana yellow is for fills and the dark header; on white, text uses the deep amber. */
const BANANA = brand.colors.primary;
const AMBER = '#8A5A00';

export function renderEmail(body: EmailBody): { html: string; text: string } {
  const origin = (body.origin ?? brand.webUrl).replace(/\/$/, '');
  // Images only load from a public address; a local dev origin gets the public logo.
  const logoBase = /^https:\/\//.test(origin) ? origin : brand.webUrl;
  const rows = body.lines
    .map((line) => {
      const color = line.tone ? COLORS[line.tone] : '#1F2933';
      return `<tr><td style="padding:4px 0;font:15px/1.55 ${FONT};color:${color}">${escapeHtml(line.text)}</td></tr>`;
    })
    .join('');
  const code = body.code
    ? `<tr><td style="padding:18px 0 6px"><table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr><td align="center" style="background:#FFF7D1;border:1px solid #F5D46A;border-radius:14px;padding:18px 12px;font:700 34px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:10px;color:${INK}">${escapeHtml(body.code)}</td></tr></table></td></tr>`
    : '';
  const button = body.button
    ? `<tr><td style="padding:20px 0 8px"><a href="${escapeHtml(body.button.url)}" style="display:inline-block;background:${BANANA};color:${INK};text-decoration:none;font:600 15px ${FONT};padding:12px 22px;border-radius:12px">${escapeHtml(body.button.label)}</a></td></tr>`
    : '';
  const footer = body.footer ?? `You get this email from ${brand.name}. Change which emails you get in Settings.`;
  const preheader = body.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(body.preheader)}</div>`
    : '';
  const html = `<!doctype html><html><head><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"></head><body style="margin:0;background:#F4F4F2">
${preheader}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F4F2;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
<tr><td style="background:#0A0A0A;border-radius:18px 18px 0 0;padding:18px 28px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="padding-right:10px;vertical-align:middle"><img src="${escapeHtml(logoBase)}/icon-192.png" width="36" height="36" alt="" style="display:block;border:0;border-radius:9px"></td>
<td style="vertical-align:middle;font:700 20px ${FONT};color:${BANANA};letter-spacing:-0.2px">${escapeHtml(brand.name)}</td>
</tr></table></td></tr>
<tr><td style="background:#FFFFFF;border-radius:0 0 18px 18px;padding:24px 28px 28px;border-top:3px solid ${BANANA}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td style="font:700 21px/1.3 ${FONT};color:${INK};padding:0 0 10px">${escapeHtml(body.title)}</td></tr>
${rows}${code}${button}
<tr><td style="padding-top:24px;font:12px/1.5 ${FONT};color:#9CA3AF">${escapeHtml(footer)}</td></tr>
</table></td></tr>
<tr><td align="center" style="padding:14px 0 0;font:12px ${FONT};color:#9CA3AF"><a href="${escapeHtml(brand.webUrl)}" style="color:${AMBER};text-decoration:none">${escapeHtml(brand.domain)}</a> · free and open source</td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    body.title,
    '',
    ...body.lines.map((l) => l.text),
    ...(body.code ? ['', `Your code: ${body.code}`] : []),
    ...(body.button ? ['', `${body.button.label}: ${body.button.url}`] : []),
    '',
    footer,
  ].join('\n');
  return { html, text };
}
