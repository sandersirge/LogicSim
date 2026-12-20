import { Page, expect } from '@playwright/test';

/** Grid units in pixels at zoom 1; after File > New grid point (0, 0) is 2 units in from the corner */
const GRID = 20;
const ORIGIN = 2 * GRID;

/** Opens the app as a returning visitor (the tour seen), or as a first visit */
export async function openApp(page: Page, options: { firstVisit?: boolean } = {}): Promise<void> {
  if (!options.firstVisit) {
    await page.addInitScript(() => {
      if (!localStorage.getItem('logicsim.progress')) {
        localStorage.setItem('logicsim.progress', JSON.stringify({ format: 'logicsim-progress', version: 1, tour: true, lessons: {} }));
      }
    });
  }
  page.on('dialog', (dialog) => void dialog.accept()); // "discard the changes?"
  await page.goto('./');
  await expect(page.locator('header .title')).toContainText('Basics');
}

/** Picks a menu item: menu("File", "Examples", "Basics") hovers over submenus on the way */
export async function menu(page: Page, ...path: string[]): Promise<void> {
  await page.locator('app-menu-bar nav > .menu > button', { hasText: path[0] }).click();
  for (const [i, label] of path.slice(1).entries()) {
    const last = i === path.length - 2;
    const item = page.locator('ul[role="menu"] > li').filter({ has: page.locator(':scope > span, :scope > button > span', { hasText: new RegExp(`^${escape(label)}`) }) }).last();
    if (last) await item.locator('button').click();
    else await item.hover();
  }
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The screen position of a grid point on the canvas (after File > New, zoom 1) */
export async function at(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const box = (await page.locator('app-circuit-canvas canvas:not(.minimap)').boundingBox())!;
  return { x: box.x + ORIGIN + x * GRID, y: box.y + ORIGIN + y * GRID };
}

/** Places a part from the toolbox so that its top left corner is at (x, y) (2 x 2 parts) */
export async function place(page: Page, part: string, x: number, y: number): Promise<void> {
  await page.locator('app-toolbox .parts button', { hasText: new RegExp(`^${part}$`) }).click();
  const p = await at(page, x + 1, y + 1);
  await page.mouse.click(p.x, p.y);
}

export async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const a = await at(page, ...from);
  const b = await at(page, ...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}

export async function hover(page: Page, x: number, y: number): Promise<void> {
  const p = await at(page, x, y);
  await page.mouse.move(p.x, p.y);
}
