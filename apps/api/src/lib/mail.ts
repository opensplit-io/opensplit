import type { Context } from 'hono';
import type { AppEnv } from '../app-env';
import { emailTransport, type EmailMessage } from './email';
import { appOrigin } from './origin';

/** Send without blocking the response. A failed email never fails the write. */
export function sendLater(c: Context<AppEnv>, messages: EmailMessage[]): void {
  if (messages.length === 0) return;
  const transport = emailTransport(c.env);
  const work = Promise.all(
    messages.map((m) =>
      transport.send(m).catch((error: unknown) => {
        console.error('email_failed', error instanceof Error ? error.message : 'unknown');
      }),
    ),
  );
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    void work;
  }
}

export function inviteEmail(
  c: Context<AppEnv>,
  to: string,
  inviterName: string,
  options: { groupName?: string; link?: string } = {},
): EmailMessage {
  const app = c.env.RP_NAME;
  const link = options.link ?? appOrigin(c);
  const where = options.groupName ? ` to the group "${options.groupName}"` : '';
  return {
    to,
    subject: `${inviterName} added you${where} on ${app}`,
    text: [
      `${inviterName} added you${where} on ${app}, a free app for splitting expenses.`,
      '',
      `See what you owe and are owed: ${link}`,
      '',
      `Sign in with this email address (${to}) and your balances are already there.`,
    ].join('\n'),
  };
}
