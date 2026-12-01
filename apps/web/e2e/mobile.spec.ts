import { expect, test } from '@playwright/test';
import { demoSignIn, unique } from './helpers';

test('on a phone, the sign-in page mentions the app for that phone, quietly', async ({ page }) => {
  await page.goto('/signin');
  await expect(page.getByText(/Psst .* native Android app/)).toBeVisible();
  await expect(page.getByText('Google Play')).toBeVisible();
  // No QR codes on a phone.
  await expect(page.getByRole('button', { name: 'Mobile apps' })).toHaveCount(0);
});

test('phone layout: tab bar and the add button work', async ({ page }) => {
  await demoSignIn(page, unique('Phone'));
  await page.goto('/');
  const tabs = page.getByRole('navigation').last();
  await expect(tabs.getByRole('link', { name: 'Groups' })).toBeVisible();
  await tabs.getByRole('button', { name: 'Add expense' }).click();
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Description', exact: true })).toBeVisible();
});
