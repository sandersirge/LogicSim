// The main flows in a real browser, on the production build: examples, wiring, saving in the
// browser's storage, chips, a lesson and the tour.
import { expect, test } from '@playwright/test';

import { drag, hover, menu, openApp, place } from './helpers';

test('opens an example from the File menu', async ({ page }) => {
  await openApp(page);
  await menu(page, 'File', 'Examples', '4-bit ALU from adder chips');
  await expect(page.locator('header .title')).toHaveText('4-bit ALU');
  await expect(page.locator('footer.status')).toContainText('12 parts');
  await expect(page.locator('app-toolbox .chip')).toHaveCount(4);
});

test('wires a switch to an LED and lights it', async ({ page }) => {
  await openApp(page);
  await menu(page, 'File', 'New');
  await expect(page.locator('footer.status')).toContainText('0 parts');
  await place(page, 'Switch', 2, 2); // its output pin at (4, 3)
  await place(page, 'LED', 8, 2); // its input pin at (8, 3)
  await expect(page.locator('footer.status')).toContainText('2 parts');

  await drag(page, [4, 3], [8, 3]);
  await hover(page, 8, 3);
  await expect(page.locator('footer.status .hover')).toHaveText('LED pin in (input, 1 bit): 0');

  // A click on the switch turns it on
  const { x, y } = await (async () => {
    const box = (await page.locator('app-circuit-canvas canvas:not(.minimap)').boundingBox())!;
    return { x: box.x + 40 + 3 * 20, y: box.y + 40 + 3 * 20 };
  })();
  await page.mouse.click(x, y);
  await hover(page, 8, 3);
  await expect(page.locator('footer.status .hover')).toHaveText('LED pin in (input, 1 bit): 1');

  // Flipping a switch is not an edit: undo takes the wire away, and the LED sees nothing (X)
  await page.keyboard.press('Control+z');
  await hover(page, 14, 10);
  await hover(page, 8, 3);
  await expect(page.locator('footer.status .hover')).toHaveText('LED pin in (input, 1 bit): X');
});

test('keeps the work in the browser across a reload', async ({ page }) => {
  await openApp(page);
  await menu(page, 'File', 'New');
  await place(page, 'NOT', 4, 4);
  await expect(page.locator('header .title')).toHaveText('• Untitled');
  await page.waitForTimeout(600); // saved after a short pause
  await page.reload();
  await expect(page.locator('header .title')).toHaveText('• Untitled');
  await expect(page.locator('footer.status')).toContainText('1 parts');
});

test('makes a chip from a selection and opens it', async ({ page }) => {
  await openApp(page);
  await menu(page, 'File', 'New');
  await place(page, 'Input pin', 2, 2);
  await place(page, 'NOT', 6, 2);
  await place(page, 'Output pin', 11, 2);
  await page.keyboard.press('Control+a');
  await page.getByRole('button', { name: 'New chip from selection...' }).click();
  await page.getByLabel('Name').fill('Inverter');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();

  const chip = page.locator('app-toolbox .chip', { hasText: 'Inverter' });
  await chip.getByRole('button', { name: 'More for Inverter' }).click();
  await page.getByRole('menuitem', { name: 'Open chip' }).click();
  await expect(page.locator('.breadcrumbs')).toContainText('Inverter');
  await page.locator('.breadcrumbs button').click();
  await expect(page.locator('.breadcrumbs')).toBeHidden();
});

test('does a lesson step from the Learn window', async ({ page }) => {
  await openApp(page);
  await page.keyboard.press('F1');
  const learn = page.locator('app-learn-dialog dialog');
  await expect(learn).toBeVisible();
  await learn.locator('.lesson', { hasText: 'The AND gate' }).getByRole('button', { name: 'Start' }).click();
  await expect(learn).toBeHidden();

  const panel = page.locator('app-lesson-panel');
  await expect(panel).toContainText('Step 1 of 2');
  await panel.getByRole('button', { name: 'Check' }).click();
  await expect(panel.locator('.not-yet')).toContainText('Place an AND gate');

  // Placed anywhere in the middle of the canvas: noticed without Check
  await page.locator('app-toolbox .parts button', { hasText: /^AND$/ }).click();
  const box = (await page.locator('app-circuit-canvas canvas:not(.minimap)').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 80);
  await expect(panel.locator('.correct')).toBeVisible();
  await panel.getByRole('button', { name: 'Next' }).click();
  await expect(panel).toContainText('Step 2 of 2');
  await expect(page.locator('footer.status')).toContainText('Lesson: The AND gate, step 2 of 2');
});

test('shows the tour on the first visit and it follows the user', async ({ page }) => {
  await openApp(page, { firstVisit: true });
  const callout = page.locator('app-tour-overlay .callout');
  await expect(callout).toContainText('Welcome to LogicSim');
  await callout.getByRole('button', { name: 'Next' }).click();
  await expect(callout).toContainText('Place a switch');
  await page.locator('app-toolbox .parts button', { hasText: /^Switch$/ }).click();
  const box = (await page.locator('app-circuit-canvas canvas:not(.minimap)').boundingBox())!;
  await page.mouse.click(box.x + 60, box.y + box.height - 60);
  await expect(callout).toContainText('Place an LED');
  await callout.getByRole('button', { name: 'End the tour' }).click();
  await expect(callout).toBeHidden();
});
