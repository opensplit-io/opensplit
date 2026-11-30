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

test('Pro shows in settings, and a Pro member can stop sharing it with a group', async ({ page }) => {
  await demoSignIn(page, unique('Pia'));
  await page.goto('/settings');
  // No store is set up locally: the page says where to get Pro.
  await expect(page.getByRole('heading', { name: 'OpenSplit Pro' })).toBeVisible();
  await expect(page.getByText('Get Pro in the OpenSplit iPhone app.')).toBeVisible();

  // Dev-only: grant Pro by hand.
  const granted = await page.request.post('/api/dev/pro', { data: { on: true }, headers: { Origin: 'http://localhost:5173' } });
  expect(granted.ok()).toBeTruthy();
  await page.reload();
  await expect(page.getByText('You have Pro from a gift.')).toBeVisible();

  await page.goto('/groups');
  await page.getByRole('button', { name: 'New group' }).click();
  const groupName = unique('Ski');
  await page.getByLabel('Group name').fill(groupName);
  await page.getByPlaceholder('Name').nth(0).fill('Lou');
  await page.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('heading', { name: groupName })).toBeVisible();
  await page.getByRole('radio', { name: 'Balances' }).click();
  const share = page.getByRole('switch', { name: 'Share receipt reading with this group' });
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
