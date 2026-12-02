import { expect, test, type Page } from '@playwright/test';
import { demoSignIn, unique } from './helpers';

/**
 * Dictation works like the iPhone keyboard: words go in at the cursor or over
 * the selection, and text the person deletes while dictating stays deleted.
 * The browser's speech recognition is replaced by a fake the test drives.
 */

declare global {
  interface Window {
    /** Send one result list to the running fake recognition: [transcript, isFinal][]. */
    __speak?: (items: [string, boolean][]) => void;
  }
}

async function installFakeSpeech(page: Page) {
  await page.addInitScript(() => {
    class FakeRecognition {
      lang = '';
      interimResults = false;
      continuous = false;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        window.__speak = (items) => {
          const list = items.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } }));
          this.onresult?.({ resultIndex: 0, results: Object.assign(list, { length: list.length }) });
        };
      }
      stop() {
        window.__speak = undefined;
        this.onend?.();
      }
    }
    (window as unknown as { SpeechRecognition: unknown }).SpeechRecognition = FakeRecognition;
  });
}

async function receiptWithItems(page: Page) {
  // The "who had what" field needs AI: say it is on.
  await page.route('**/api/ai/status**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, availability: { available: true, reason: null, via: 'own' } } });
  });
  await page.goto('/groups');
  await page.getByRole('button', { name: 'New group' }).click();
  const groupName = unique('Ramen');
  await page.getByLabel('Group name').fill(groupName);
  await page.getByPlaceholder('Name').nth(0).fill('Sara');
  await page.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('heading', { name: groupName })).toBeVisible();
  await page.getByRole('button', { name: 'Split a receipt' }).click();
  await page.getByRole('button', { name: 'Type items' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Where').fill('Ramen bar');
  const rows = dialog.locator('[data-receipt-item]');
  await rows.nth(0).getByLabel('Item').fill('Oolong tea');
  await rows.nth(0).getByLabel('Price').fill('4.00');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Ramen bar' })).toBeVisible();
}

test('dictation goes in at the cursor and keeps what you deleted deleted', async ({ page }) => {
  await installFakeSpeech(page);
  await demoSignIn(page, unique('Dictator'));
  await receiptWithItems(page);

  const field = page.locator('#assign-words');
  await field.fill('Kevin had a beer. Ray had noodles.');
  // Put the cursor after "beer." and dictate there.
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(17, 17));
  await page.getByRole('button', { name: 'Dictate' }).click();
  await page.evaluate(() => window.__speak!([['Sara had', false]]));
  await expect(field).toHaveValue('Kevin had a beer. Sara had Ray had noodles.');
  await page.evaluate(() => window.__speak!([['Sara had tea.', true]]));
  await expect(field).toHaveValue('Kevin had a beer. Sara had tea. Ray had noodles.');
  expect(await field.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe('Kevin had a beer. Sara had tea.'.length);

  // Select everything after "tea." and delete it while still dictating.
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange('Kevin had a beer. Sara had tea.'.length, el.value.length));
  await page.keyboard.press('Backspace');
  await expect(field).toHaveValue('Kevin had a beer. Sara had tea.');

  // The next phrase goes at the cursor; the deleted text does not come back.
  await page.evaluate(() => window.__speak!([['Sara had tea.', true], ['Jo had ramen.', false]]));
  await expect(field).toHaveValue('Kevin had a beer. Sara had tea. Jo had ramen.');

  // Select "a beer" and dictate over it.
  await page.getByRole('button', { name: 'Stop' }).click();
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(10, 16));
  await page.getByRole('button', { name: 'Dictate' }).click();
  await page.evaluate(() => window.__speak!([['two beers', true]]));
  await expect(field).toHaveValue('Kevin had two beers. Sara had tea. Jo had ramen.');
});
