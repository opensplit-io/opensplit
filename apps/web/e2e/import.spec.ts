import { expect, test } from '@playwright/test';
import { demoSignIn, unique } from './helpers';

test('import a group from a Splitwise export', async ({ page }) => {
  const me = unique('Mia');
  await demoSignIn(page, me);
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Your data' })).toBeVisible();

  const csv = [
    `Date,Description,Category,Cost,Currency,${me},Ola,Pia`,
    `2026-11-20,Dinner,Dining out,90.00,EUR,60.00,-30.00,-30.00`,
    `2026-11-21,Ola paid ${me},Payment,30.00,EUR,-30.00,30.00,0.00`,
    '',
    ',Total balance, , ,EUR,30.00,0.00,-30.00',
  ].join('\n');
  await page.locator('input[type=file][accept="text/csv,.csv"]').setInputFiles({ name: 'porto-trip_2026-11-30_export.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('2 expenses and payments from 2026-11-20 to 2026-11-21.')).toBeVisible();
  await expect(dialog.getByLabel('New group name')).toHaveValue('porto trip');
  await expect(dialog.getByRole('button', { name: 'Import 2 expenses' })).toBeDisabled();
  await dialog.getByRole('radio', { name: new RegExp(me) }).check();
  await dialog.getByRole('button', { name: 'Import 2 expenses' }).click();

  await expect(page.getByRole('heading', { name: 'porto trip' })).toBeVisible();
  await expect(page.getByText('Imported 2 expenses')).toBeVisible();
  await page.getByRole('radio', { name: 'Balances' }).click();
  await expect(page.getByText('Pia pays You')).toBeVisible();
});
