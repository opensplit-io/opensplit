import { expect, test } from '@playwright/test';
import { demoSignIn, unique } from './helpers';

test('terms and privacy are public pages', async ({ page }) => {
  await page.goto('/terms');
  await expect(page.getByRole('heading', { name: 'Terms of use' })).toBeVisible();
  await expect(page.getByText('It never moves money.')).toBeVisible();
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { name: 'Privacy', exact: true })).toBeVisible();
  await expect(page.getByText('We never store passwords.')).toBeVisible();
});

test('receipt credits show in settings, and sharing them with a group is opt-in', async ({ page }) => {
  await demoSignIn(page, unique('Pia'));
  await page.goto('/settings');
  // Everyone starts with 3 free credits.
  await expect(page.getByRole('heading', { name: 'Receipt scans' })).toBeVisible();
  await expect(page.getByTestId('credit-balance')).toHaveText('3');
  await expect(page.getByText('pays our Claude bill')).toBeVisible();
  // With a Stripe test key in the repo's .env the page sells the pack; without one it says where to top up.
  const billing = (await (await page.request.get('/api/billing')).json()) as { stripe: { available: boolean } };
  if (billing.stripe.available) {
    await expect(page.getByRole('button', { name: 'Top up: 100 scans for $20' })).toBeVisible();
  } else {
    await expect(page.getByText('Top up in the OpenSplit iPhone or Android app.')).toBeVisible();
  }
  await expect(page.getByText(/\bPro\b/)).toHaveCount(0);

  // Dev-only: add credits by hand.
  const granted = await page.request.post('/api/dev/credits', { data: { credits: 100 }, headers: { Origin: 'http://localhost:5173' } });
  expect(granted.ok()).toBeTruthy();
  await page.reload();
  await expect(page.getByTestId('credit-balance')).toHaveText('103');

  await page.goto('/groups');
  await page.getByRole('button', { name: 'New group' }).click();
  const groupName = unique('Ski');
  await page.getByLabel('Group name').fill(groupName);
  await page.getByPlaceholder('Name').nth(0).fill('Lou');
  await page.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('heading', { name: groupName })).toBeVisible();
  await page.getByRole('radio', { name: 'Balances' }).click();
  const share = page.getByRole('switch', { name: 'Share my receipt scans with this group' });
  await expect(share).toHaveAttribute('aria-checked', 'false');
  await share.click();
  await expect(share).toHaveAttribute('aria-checked', 'true');
  await share.click();
  await expect(share).toHaveAttribute('aria-checked', 'false');
});

test('delete an account', async ({ page }) => {
  await demoSignIn(page, unique('Del'));
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Delete my account' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('This cannot be undone.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page).toHaveURL(/\/signin/);
  const me = await page.request.get('/api/me');
  expect(me.status()).toBe(401);
});
