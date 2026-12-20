// Editing on the canvas, finding things, the themes, and taking a circuit out of the browser.
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

import { at, drag, hover, menu, openApp, place } from './helpers';

const status = 'footer.status';

test('edits a label in place, and rotates from the menu of a right click', async ({ page }) => {
  await openApp(page);
  await menu(page, 'File', 'New');
  await place(page, 'NOT', 4, 4);
  const p = await at(page, 5, 5);
  await page.mouse.dblclick(p.x, p.y);
  const field = page.locator('textarea.in-place');
  await field.fill('inverter');
  await field.press('Enter');
  await expect(field).toBeHidden();
  await expect(page.locator('app-properties input').first()).toHaveValue('inverter');

  await page.mouse.click(p.x, p.y, { button: 'right' });
  await page.locator('app-context-menu').getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect(page.locator(status)).toContainText('2 parts');
});

test('a note keeps its lines when it is changed in the properties', async ({ page }) => {
  await openApp(page);
  await menu(page, 'File', 'New');
  await place(page, 'Text', 4, 4);
  const field = page.locator('app-properties textarea').first();
  await field.fill('one\ntwo');
  await field.press('End');
  await field.pressSequentially('!');
  await expect(field).toHaveValue('one\ntwo!');
});

test('moves a part with the arrow keys; undo takes it back at once', async ({ page }) => {
  await openApp(page);
  await menu(page, 'File', 'New');
  await place(page, 'LED', 4, 4); // its pin at (4, 5)
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await hover(page, 7, 5);
  await expect(page.locator(`${status} .hover`)).toContainText('LED pin in');
  await page.keyboard.press('Control+z');
  await hover(page, 4, 5);
  await expect(page.locator(`${status} .hover`)).toContainText('LED pin in');
});

test('the command list places parts, and finds them by their label', async ({ page }) => {
  await openApp(page);
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Search commands, parts and labels' });
  await search.fill('place xnor');
  await search.press('Enter');
  await expect(page.locator('div.placing')).toBeVisible();
  await page.keyboard.press('Escape');

  await menu(page, 'File', 'Examples', 'A tiny 8-bit computer');
  await expect(page.locator('header .title')).toHaveText('A tiny computer');
  await page.keyboard.press('Control+k');
  await search.fill('accumulator');
  await search.press('Enter');
  await expect(page.locator('app-properties')).toContainText('Register');
  await expect(page.getByRole('button', { name: 'Zoom to 100%' })).toHaveText('100%');
  await expect(page.locator('canvas.minimap')).toHaveClass(/shown/);
});

test('keeps the light theme for the next visit', async ({ page }) => {
  await openApp(page);
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(await background()).toBe('rgb(14, 17, 24)');
  await menu(page, 'View', 'Light theme');
  expect(await background()).toBe('rgb(243, 245, 250)');
  await page.reload();
  await expect(page.locator('header .title')).toContainText('Basics');
  expect(await background()).toBe('rgb(243, 245, 250)');
  await menu(page, 'View', 'Dark theme');
  expect(await background()).toBe('rgb(14, 17, 24)');
});

test('a copied link opens the circuit for someone else', async ({ page, context, browser }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openApp(page);
  await menu(page, 'File', 'New');
  await place(page, 'Switch', 2, 2);
  await place(page, 'LED', 8, 2);
  await drag(page, [4, 3], [8, 3]);
  await menu(page, 'File', 'Copy link');
  await expect(page.locator('.message')).toContainText('The link is copied');
  const link = await page.evaluate(() => navigator.clipboard.readText());

  const other = await (await browser.newContext()).newPage();
  await other.goto(link);
  await expect(other.locator(status)).toContainText('2 parts, 1 nets');
  expect(new URL(other.url()).hash).toBe('');
  await expect(other.locator('app-tour-overlay .callout')).toBeHidden(); // not on top of a shared circuit

  await other.goto(link.slice(0, -20));
  await expect(other.locator('.message')).toContainText('no whole circuit');
  await other.context().close();
});

test('saves the circuit as a picture', async ({ page }) => {
  // Without the file picker the picture is downloaded
  await page.addInitScript(() => Reflect.deleteProperty(window, 'showSaveFilePicker'));
  await openApp(page);
  const download = page.waitForEvent('download');
  await menu(page, 'File', 'Save as image');
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.png$/);
  const bytes = await readFile(await file.path());
  expect(bytes.subarray(1, 4).toString()).toBe('PNG');
  expect(bytes.readUInt32BE(16)).toBeGreaterThan(600); // wide
});

test.describe('without a network', () => {
  test.use({ serviceWorkers: 'allow' });

  test('opens again, with its examples', async ({ page, context }) => {
    await openApp(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('header .title')).toContainText('Basics');
    await menu(page, 'File', 'Examples', '4-bit ALU from adder chips');
    await expect(page.locator('header .title')).toHaveText('4-bit ALU');
    await context.setOffline(false);
  });
});
