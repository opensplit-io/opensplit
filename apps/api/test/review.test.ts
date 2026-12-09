import { describe, expect, it } from 'vitest';
import { consoleOutbox } from '../src/lib/email';
import { call, json } from './helpers/http';

const REVIEW = { REVIEW_EMAIL: 'app-review-7c1f0e93b2d84a6f@opensplit.io', REVIEW_CODE: '418230' };

describe('App Review login', () => {
  it('signs in to the review account with the fixed code, without a passkey or an email', async () => {
    const before = consoleOutbox.length;
    const start = await call('/api/auth/email/start', { json: { email: REVIEW.REVIEW_EMAIL }, env: REVIEW });
    expect(start.status).toBe(200);
    expect(consoleOutbox.length).toBe(before);

    const verify = await call('/api/auth/email/verify', { json: { email: REVIEW.REVIEW_EMAIL.toUpperCase(), code: REVIEW.REVIEW_CODE, session: 'bearer' }, env: REVIEW });
    expect(verify.status).toBe(200);
    const body = await json<{ mode: string; token: string; user: { id: string; email: string } }>(verify);
    expect(body.mode).toBe('signedIn');
    expect(body.user.email).toBe(REVIEW.REVIEW_EMAIL);
    expect(body.token).toBeTruthy();

    const me = await call('/api/me', { token: body.token, env: REVIEW });
    expect(me.status).toBe(200);

    // The same code works again (reviewers sign in more than once), into the same account.
    const again = await json<{ user: { id: string } }>(
      await call('/api/auth/email/verify', { json: { email: REVIEW.REVIEW_EMAIL, code: REVIEW.REVIEW_CODE, session: 'bearer' }, env: REVIEW }),
    );
    expect(again.user.id).toBe(body.user.id);
  });

  it('refuses a wrong code', async () => {
    const response = await call('/api/auth/email/verify', { json: { email: REVIEW.REVIEW_EMAIL, code: '000000' }, env: REVIEW });
    expect(response.status).toBe(400);
  });

  it('does nothing when it is not set up, or set up with a short address', async () => {
    const unset = await call('/api/auth/email/verify', { json: { email: REVIEW.REVIEW_EMAIL, code: REVIEW.REVIEW_CODE } });
    expect(unset.status).toBe(400);
    const short = { REVIEW_EMAIL: 'review@opensplit.io', REVIEW_CODE: '418230' };
    const guessable = await call('/api/auth/email/verify', { json: { email: short.REVIEW_EMAIL, code: short.REVIEW_CODE }, env: short });
    expect(guessable.status).toBe(400);
  });
});
