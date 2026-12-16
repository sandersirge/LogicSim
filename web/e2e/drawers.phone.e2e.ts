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
  const box = (await page.locator('app-circuit-canvas canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 60);
  await expect(page.locator('footer.status')).toContainText('19 parts');

  await page.getByRole('button', { name: 'Properties', exact: true }).click();
  await expect(page.locator('app-properties')).toContainText('NOT');
});
