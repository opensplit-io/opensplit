import { expect, test, type Page } from '@playwright/test';
import { demoSignIn, unique } from './helpers';

async function newGroup(page: Page, name: string, members: string[]): Promise<void> {
  await page.goto('/groups');
  await page.getByRole('button', { name: 'New group' }).click();
  await page.getByLabel('Group name').fill(name);
  for (let i = 0; i < members.length; i++) {
    if (i > 0) await page.getByRole('button', { name: 'Add a person' }).click();
    await page.getByPlaceholder('Name').nth(i).fill(members[i]!);
  }
  await page.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

test('group: add an equal expense, see balances, settle up', async ({ page }) => {
  await demoSignIn(page, unique('Alex'));
  const group = unique('Cabin');
  await newGroup(page, group, ['Sam', 'Jo']);

  await page.getByRole('button', { name: 'Add expense' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Description', exact: true }).fill('Firewood');
  await dialog.getByRole('textbox', { name: 'Amount', exact: true }).fill('30');
  // Live preview: three people, $10 each, the payer gets $20 back.
  await expect(dialog.getByText('+$20.00')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save' }).click();

  await expect(page.getByText('Firewood')).toBeVisible();
  await expect(page.getByText('You are owed $20.00')).toBeVisible();

  await page.getByRole('radio', { name: 'Balances' }).click();
  await expect(page.getByText('Sam pays You')).toBeVisible();

  // Settle Sam's part.
  await page.getByRole('button', { name: 'Settle up' }).click();
  const settle = page.getByRole('dialog');
  await settle.getByRole('button', { name: /Sam pays you/ }).click();
  await settle.getByRole('button', { name: 'Record payment' }).click();
  await expect(page.getByText('You are owed $10.00')).toBeVisible();
});

test('an expense saved offline waits on the device, then syncs', async ({ page, context }) => {
  await demoSignIn(page, unique('Kai'));
  const group = unique('Hut');
  await newGroup(page, group, ['Lee']);

  await context.setOffline(true);
  await page.getByRole('button', { name: 'Add expense' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Description', exact: true }).fill('Matches');
  await dialog.getByRole('textbox', { name: 'Amount', exact: true }).fill('8');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved on this device. It syncs when you are back online.')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: '1 waiting to sync: Matches' })).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByRole('status').filter({ hasText: 'waiting to sync' })).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByText('Matches')).toBeVisible();
  await expect(page.getByText('You are owed $4.00')).toBeVisible();
});

test('itemized split with shared items, tax and tip', async ({ page }) => {
  await demoSignIn(page, unique('Riley'));
  await newGroup(page, unique('Dinner club'), ['Ana', 'Ben']);

  await page.getByRole('button', { name: 'Add expense' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Description', exact: true }).fill('Bistro');
  await dialog.getByRole('radio', { name: 'Itemized' }).click();

  const cards = dialog.locator('[data-item]');
  const fillItem = async (index: number, name: string, amount: string, people: string[]) => {
    const card = cards.nth(index);
    await card.getByPlaceholder('Item').fill(name);
    await card.getByPlaceholder('0.00').fill(amount);
    for (const person of people) await card.getByRole('button', { name: person, exact: true }).click();
  };
  await fillItem(0, 'Burger', '12.00', ['You']);
  await dialog.getByRole('button', { name: 'Add item' }).click();
  await fillItem(1, 'Fries', '6.00', ['You', 'Ana']);
  await dialog.getByRole('button', { name: 'Add item' }).click();
  await fillItem(2, 'Beer x3', '9.00', ['Ana', 'Ben']);

  await dialog.getByRole('textbox', { name: 'Tax', exact: true }).fill('10');
  // Items 27.00 + 10% tax = 29.70.
  await expect(dialog.getByText('Total $29.70')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('main').getByText('Bistro')).toBeVisible();
});

test('quick add from the command menu fills the form', async ({ page }) => {
  await demoSignIn(page, unique('Kai'));
  await page.goto('/friends');
  await page.getByRole('button', { name: 'Add friends' }).click();
  await page.getByRole('dialog').getByPlaceholder('Name').fill('Sam Lee');
  await page.getByRole('dialog').getByRole('button', { name: /^Add/ }).click();
  await expect(page.getByText('Sam Lee')).toBeVisible();

  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  await page.keyboard.type('Taxi 18.50 with Sam');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('textbox', { name: 'Description', exact: true })).toHaveValue('Taxi');
  await expect(dialog.getByRole('textbox', { name: 'Amount', exact: true })).toHaveValue('18.50');
  await expect(dialog.getByText('Sam Lee')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Sam Lee').first()).toBeVisible();
});

test('delete an expense, undo, and restore from the deleted list', async ({ page }) => {
  await demoSignIn(page, unique('Mo'));
  await newGroup(page, unique('Flat'), ['Lee']);
  await page.getByRole('button', { name: 'Add expense' }).first().click();
  let dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Description', exact: true }).fill('Wi-Fi');
  await dialog.getByRole('textbox', { name: 'Amount', exact: true }).fill('40');
  await dialog.getByRole('button', { name: 'Save' }).click();

  // The row in the list, not the "Added" toast, which also says Wi-Fi.
  const row = page.getByRole('main').getByRole('button', { name: /Wi-Fi/ });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await row.click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Delete' }).first().click();
  await expect(page.getByText('Deleted “Wi-Fi”')).toBeVisible();
  await expect(row).toHaveCount(0);
  // The newest toast (the "Added" toast may still be on screen).
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(row).toBeVisible();

  await row.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).first().click();
  await expect(row).toHaveCount(0);
  await page.getByRole('radio', { name: 'Deleted' }).click();
  await row.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Restored')).toBeVisible();
});
