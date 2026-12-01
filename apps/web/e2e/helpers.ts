import { expect, type APIRequestContext, type Page } from '@playwright/test';

/** A name unique to this run, so tests do not see each other's data. */
export function unique(prefix: string): string {
  return `${prefix} ${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
}

/** Dev-only demo sign-in (no passkey), straight to an empty account. */
export async function demoSignIn(page: Page, name: string): Promise<void> {
  const response = await page.request.post('/api/dev/signin', {
    data: { name },
    headers: { Origin: 'http://localhost:5173' },
  });
  expect(response.ok()).toBeTruthy();
}

/** The 6-digit code the console email transport "sent" to this address. */
export async function latestCode(request: APIRequestContext, email: string): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const response = await request.get(`/api/dev/outbox?to=${encodeURIComponent(email)}`);
    const { messages } = (await response.json()) as { messages: { text: string }[] };
    const match = messages.at(-1)?.text.match(/\b(\d{6})\b/);
    if (match) return match[1]!;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no code for ${email}`);
}

/**
 * A virtual passkey device on this page (Chrome DevTools Protocol). With
 * `verified: false` it refuses every request, like a person closing the
 * passkey sheet; call the returned `allow()` to make it work.
 */
export async function addVirtualAuthenticator(page: Page, verified = true): Promise<{ allow: () => Promise<void> }> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: verified,
      automaticPresenceSimulation: true,
    },
  });
  return {
    allow: async () => {
      await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true });
    },
  };
}
