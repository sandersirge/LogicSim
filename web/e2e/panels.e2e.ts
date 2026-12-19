// The side panels: dragged wider, collapsed and brought back, kept across a reload; the search field.
import { Locator, expect, test } from '@playwright/test';

import { menu, openApp } from './helpers';

const width = async (l: Locator) => Math.round((await l.boundingBox())?.width ?? 0);

test('drags a panel wider, collapses it and keeps that across a reload', async ({ page }) => {
  await openApp(page);
  const left = page.locator('aside.left');
  const right = page.locator('aside.right');
  const canvas = page.locator('app-circuit-canvas');
  expect(await width(left)).toBe(276);
  const before = await width(canvas);

  const edge = (await page.locator('app-splitter.left .edge').boundingBox())!;
  await page.mouse.move(edge.x + edge.width / 2, 200);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2 + 60, 200, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => width(left)).toBe(336);
  expect(await width(canvas)).toBe(before - 60);

  await page.getByRole('button', { name: 'Collapse the properties' }).click();
  await expect(page.locator('app-properties')).toBeHidden();
  await expect.poll(() => width(right)).toBe(0);

  await page.reload();
  await expect(page.locator('header .title')).toContainText('Basics');
  await expect.poll(() => width(left)).toBe(336);
  await expect(page.locator('app-properties')).toBeHidden();
  await page.getByRole('button', { name: 'Show the properties' }).click();
  await expect(page.locator('app-properties')).toBeVisible();

  // Double-click: the usual width
  await page.locator('app-splitter.left .edge').dblclick({ position: { x: 5, y: 100 } });
  await expect.poll(() => width(left)).toBe(276);
});

test('collapses a panel dragged far in, with the keyboard and from the menu', async ({ page }) => {
  await openApp(page);
  const toolbox = page.locator('app-toolbox');
  const edge = (await page.locator('app-splitter.left .edge').boundingBox())!;
  await page.mouse.move(edge.x + 5, 200);
  await page.mouse.down();
  await page.mouse.move(40, 200, { steps: 4 });
  await page.mouse.up();
  await expect(toolbox).toBeHidden();
  await page.keyboard.press('t');
  await expect(toolbox).toBeVisible();
  await expect.poll(() => width(page.locator('aside.left'))).toBe(276);
  await menu(page, 'View', 'Hide toolbox');
  await expect(toolbox).toBeHidden();
});

test('finds a part by name and places it', async ({ page }) => {
  await openApp(page);
  await page.keyboard.press('t'); // S opens the toolbox too
  await expect(page.locator('app-toolbox')).toBeHidden();
  await page.keyboard.press('s');
  await expect(page.getByLabel('Search parts', { exact: true })).toBeFocused();
  await page.keyboard.type('jk');
  await expect(page.locator('app-toolbox .parts button')).toHaveText(['JK flip-flop']);
  await page.keyboard.press('Enter');
  await expect(page.locator('div.placing')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('div.placing')).toBeHidden();
});

test('a dialog closes with Escape and keeps the shortcuts to itself', async ({ page }) => {
  await openApp(page);
  await page.keyboard.press('F1');
  const learn = page.locator('app-learn-dialog dialog');
  await expect(learn).toBeVisible();
  await page.keyboard.press('t');
  await expect(page.locator('app-toolbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(learn).toBeHidden();
  await page.keyboard.press('t');
  await expect(page.locator('app-toolbox')).toBeHidden();
  await page.keyboard.press('F1'); // and opens again
  await expect(learn).toBeVisible();
});
