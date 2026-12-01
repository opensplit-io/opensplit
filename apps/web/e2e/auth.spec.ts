import { expect, test } from '@playwright/test';
import { addVirtualAuthenticator, latestCode, unique } from './helpers';

test('sign up with an email code and a passkey, sign out, sign back in with the passkey', async ({ page }) => {
  await addVirtualAuthenticator(page);
  const email = `${unique('e2e').replace(/\s/g, '.').toLowerCase()}@example.com`;

  await page.goto('/');
  await expect(page).toHaveURL(/\/signin/);
  await page.getByRole('button', { name: 'New here? Create a passkey' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a code' }).click();

  await expect(page.getByText('Check your email')).toBeVisible();
  await page.getByLabel('Code').fill(await latestCode(page.request, email));
  // The name is asked on its own step, after the code is accepted.
  await expect(page.getByLabel('Your name')).toHaveCount(0);
  // Right after sending, the resend link is a countdown (one code a minute).
  await expect(page.getByTestId('resend-countdown')).toContainText(/new code in 0:[0-5]\d/);
  await expect(page.getByRole('button', { name: 'Send a new code' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: "What's your name?" })).toBeVisible();
  await page.getByLabel('Your name').fill('Pat Tester');
  await page.getByRole('button', { name: 'Create passkey and continue' }).click();

  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();

  // The passkey shows in settings, and there is no password anywhere.
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Sign-in methods' })).toBeVisible();
  await expect(page.getByText(/on macOS|on Linux|on Windows|Chrome/).first()).toBeVisible();
  await expect(page.locator('input[type=password]')).toHaveCount(0);

  // The profile at the bottom of the sidebar: change the name, then sign out.
  await page.getByRole('button', { name: 'Pat Tester' }).click();
  await page.getByRole('menuitem', { name: 'Change your name' }).click();
  await page.getByRole('dialog').getByLabel('Your name').fill('Pat Renamed');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Pat Renamed' })).toBeVisible();
  await page.getByRole('button', { name: 'Pat Renamed' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/signin/);

  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByText('Pat Renamed').first()).toBeVisible();
});

test('a cancelled passkey can be tried again without a new code', async ({ page }) => {
  // A passkey device that refuses at first, like closing the macOS passkey sheet.
  const device = await addVirtualAuthenticator(page, false);
  const email = `${unique('retry').replace(/\s/g, '.').toLowerCase()}@example.com`;
  await page.goto('/signin');
  await page.getByRole('button', { name: 'New here? Create a passkey' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.getByLabel('Code').fill(await latestCode(page.request, email));
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Your name').fill('Robin Retry');

  // The passkey prompt is refused: the step stays, with the name kept, and no error about the code.
  await page.getByRole('button', { name: 'Create passkey and continue' }).click();
  await expect(page.getByRole('button', { name: 'Create passkey and continue' })).toBeEnabled();
  await expect(page.getByRole('heading', { name: "What's your name?" })).toBeVisible();
  await expect(page.getByLabel('Your name')).toHaveValue('Robin Retry');

  // Try again: the same step works, with no new code.
  await device.allow();
  await page.getByRole('button', { name: 'Create passkey and continue' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
});

test('on a computer, "Mobile apps" in the footer folds open the app QR codes', async ({ page }) => {
  await page.goto('/signin');
  const toggle = page.getByRole('button', { name: 'Mobile apps' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('iPhone & iPad')).not.toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('iPhone & iPad')).toBeVisible();
  await expect(page.getByText('Google Play')).toBeVisible();
});

test('a wrong code is refused', async ({ page }) => {
  const email = `${unique('wrong').replace(/\s/g, '.').toLowerCase()}@example.com`;
  await page.goto('/signin');
  await page.getByRole('button', { name: 'New here? Create a passkey' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  const code = await latestCode(page.request, email);
  await page.getByLabel('Code').fill(code === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  // A wrong code is caught on the code step, before the name is asked.
  await expect(page.getByRole('alert')).toContainText('wrong or has expired');
  await expect(page.getByLabel('Your name')).toHaveCount(0);
});
