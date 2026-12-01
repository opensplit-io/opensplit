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
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'What should we call you?' })).toBeVisible();
  await page.getByLabel('Your name').fill('Pat Tester');
  await page.getByRole('button', { name: 'Create passkey and continue' }).click();

  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();

  // The passkey shows in settings, and there is no password anywhere.
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Sign-in methods' })).toBeVisible();
  await expect(page.getByText(/on macOS|on Linux|on Windows|Chrome/).first()).toBeVisible();
  await expect(page.locator('input[type=password]')).toHaveCount(0);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/signin/);

  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByText('Pat Tester')).toBeVisible();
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
