import type { Env } from '../env';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailTransport {
  send(message: EmailMessage): Promise<void>;
}

/**
 * Dev and tests: the message is logged and kept in memory. Never use this in
 * production; it would print sign-in codes to the logs.
 */
export const consoleOutbox: EmailMessage[] = [];

export class ConsoleTransport implements EmailTransport {
  async send(message: EmailMessage): Promise<void> {
    consoleOutbox.push(message);
    console.log(`[email] to=${message.to} subject=${JSON.stringify(message.subject)}\n${message.text}`);
  }
}

/** Staging and production: the Resend REST API, with plain fetch (no Node SDK). */
export class ResendTransport implements EmailTransport {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: this.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      }),
    });
    // The body can echo the address; log only the status.
    if (!response.ok) throw new Error(`resend_failed_${response.status}`);
  }
}

export function emailTransport(env: Env): EmailTransport {
  if (env.EMAIL_TRANSPORT === 'resend') {
    if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not set');
    return new ResendTransport(env.RESEND_API_KEY, env.EMAIL_FROM);
  }
  return new ConsoleTransport();
}
