import { expect, test } from '@playwright/test';
import { demoSignIn, unique } from './helpers';

test('split a receipt by hand: type items, claim, split the rest, save', async ({ page }) => {
  await demoSignIn(page, unique('Rae'));
  // A group with two other people.
  await page.goto('/groups');
  await page.getByRole('button', { name: 'New group' }).click();
  const groupName = unique('Tapas');
  await page.getByLabel('Group name').fill(groupName);
  await page.getByPlaceholder('Name').nth(0).fill('Sam');
  await page.getByRole('button', { name: 'Add a person' }).click();
  await page.getByPlaceholder('Name').nth(1).fill('Jo');
  await page.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('heading', { name: groupName })).toBeVisible();

  await page.getByRole('button', { name: 'Split a receipt' }).click();
  await expect(page).toHaveURL(/\/receipts\//);

  // No AI here: type the items.
  await page.getByRole('button', { name: 'Type items' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Where').fill('Bar Lisboa');
  await dialog.getByLabel('Currency').selectOption('USD');
  const rows = dialog.locator('[data-receipt-item]');
  await rows.nth(0).getByLabel('Item').fill('Patatas bravas');
  await rows.nth(0).getByLabel('Price').fill('9.00');
  await dialog.getByRole('button', { name: 'Add item' }).click();
  await rows.nth(1).getByLabel('Item').fill('Croquetas');
  await rows.nth(1).getByLabel('Price').fill('12.00');
  await dialog.getByRole('button', { name: 'Add item' }).click();
  await rows.nth(2).getByLabel('Count').fill('3');
  await rows.nth(2).getByLabel('Item').fill('Beer');
  await rows.nth(2).getByLabel('Price').fill('15.00');
  await dialog.getByRole('button', { name: 'Add tax, tip or discount' }).click();
  await dialog.getByLabel('Value').fill('10');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Bar Lisboa' })).toBeVisible();
  // 36.00 + 10% tip.
  await expect(page.getByText('3 items · total $39.60')).toBeVisible();

  // I had the bravas and two of the three beers.
  await page.getByRole('button', { name: /Patatas bravas/ }).click();
  await expect(page.getByRole('button', { name: /Patatas bravas/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /Beer/ }).click();
  await page.getByRole('button', { name: /Beer/ }).click();
  await expect(page.getByRole('button', { name: /Beer/ })).toContainText('×2');

  // Claim for Sam: one beer ("paint mode").
  await page.getByRole('radio', { name: 'Sam' }).click();
  await page.getByRole('button', { name: /Beer/ }).click();

  await expect(page.getByRole('button', { name: 'Save as an expense' })).toBeDisabled();
  await page.getByRole('button', { name: 'Split the rest evenly' }).click();
  await expect(page.getByText(/Everything is claimed/)).toBeVisible();

  await page.getByRole('button', { name: 'Save as an expense' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Save' }).click();

  // Back on the group, with the expense open.
  await expect(page.getByRole('dialog').getByText('Bar Lisboa')).toBeVisible();
  await expect(page.getByRole('dialog').getByText('$39.60', { exact: true })).toBeVisible();
});
