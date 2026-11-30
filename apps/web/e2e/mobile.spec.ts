import { expect, test } from '@playwright/test';
import { demoSignIn, unique } from './helpers';

test('phone layout: tab bar and the add button work', async ({ page }) => {
  await demoSignIn(page, unique('Phone'));
  await page.goto('/');
  const tabs = page.getByRole('navigation').last();
  await expect(tabs.getByRole('link', { name: 'Groups' })).toBeVisible();
  await tabs.getByRole('button', { name: 'Add expense' }).click();
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Description', exact: true })).toBeVisible();
});
