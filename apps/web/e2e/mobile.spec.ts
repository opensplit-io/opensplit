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

test('phone: an empty amount is shown at the amount field, not at the bottom', async ({ page }) => {
  await demoSignIn(page, unique('Phone'));
  await page.goto('/');
  await page.getByRole('navigation').last().getByRole('button', { name: 'Add expense' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Description', exact: true }).fill('Coffee');
  await dialog.getByRole('button', { name: 'Save' }).click();

  const amount = dialog.getByRole('textbox', { name: 'Amount', exact: true });
  await expect(amount).toHaveAttribute('aria-invalid', 'true');
  await expect(amount).toBeFocused();
  await expect(amount).toBeInViewport();
  // The message is plain words (not the code "no_amount"), and it is tied to the field.
  const message = dialog.getByText('Enter an amount above zero.');
  await expect(message).toBeVisible();
  await expect(amount).toHaveAttribute('aria-describedby', (await message.getAttribute('id'))!);
  await expect(dialog.getByText('no_amount')).toHaveCount(0);

  // Fixing the amount clears the error at once.
  await amount.fill('4.50');
  await expect(amount).not.toHaveAttribute('aria-invalid', 'true');
  await expect(message).toHaveCount(0);
});
