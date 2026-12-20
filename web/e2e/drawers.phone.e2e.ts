// On a phone the toolbox and the properties are drawers over the canvas.
import { expect, test } from '@playwright/test';

import { openApp } from './helpers';

test('the toolbox drawer makes way for placing a part', async ({ page }) => {
  await openApp(page);
  const toolbox = page.locator('app-toolbox');
  await expect(toolbox).toBeHidden();
  await page.getByRole('button', { name: 'Parts', exact: true }).click();
  await expect(toolbox).toBeVisible();
  await toolbox.locator('.parts button', { hasText: /^NOT$/ }).click();
  await expect(toolbox).toBeHidden();
  await expect(page.locator('div.placing')).toBeVisible();
  const box = (await page.locator('app-circuit-canvas canvas:not(.minimap)').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 60);
  await expect(page.locator('footer.status')).toContainText('19 parts');

  await page.getByRole('button', { name: 'Properties', exact: true }).click();
  await expect(page.locator('app-properties')).toContainText('NOT');
});

test('everything for editing is in reach of the thumbs', async ({ page }) => {
  await openApp(page);
  const bar = page.getByRole('navigation', { name: 'Edit' });
  await expect(bar.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await bar.getByRole('button', { name: 'Parts' }).click();
  await page.locator('app-toolbox .parts button', { hasText: /^NOT$/ }).click();
  const box = (await page.locator('app-circuit-canvas canvas:not(.minimap)').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 60);
  await expect(page.locator('footer.status')).toContainText('19 parts');
  await bar.getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('footer.status')).toContainText('18 parts');
  await bar.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('footer.status')).toContainText('19 parts');

  // One row of buttons, all large enough for a finger, and nothing beyond the screen's edge
  const buttons = await page.locator('header .toolbar button:visible, nav.thumbs button').evaluateAll((all) =>
    all.map((b) => b.getBoundingClientRect()).map((r) => ({ w: r.width, h: r.height, right: r.right })));
  expect(buttons).toHaveLength(11);
  for (const b of buttons) {
    expect(Math.min(b.w, b.h)).toBeGreaterThanOrEqual(40);
    expect(b.right).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  expect((await page.locator('header').first().boundingBox())!.height).toBeLessThan(110);
});
