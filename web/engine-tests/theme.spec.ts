// Both versions have the same colours: styles.scss here, gui/theme.hpp in the desktop app.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { COLORS, HUES } from '../src/app/canvas/painter';

describe('theme', () => {
  it('has the colours of the desktop app', () => {
    const web = new Map<string, string>();
    for (const [, name, hex] of readFileSync('src/styles.scss', 'utf8').matchAll(/^ {2}--([a-z-]+): #([0-9a-f]{6});/gm)) web.set(name, hex);
    const desktop = new Map<string, string>();
    for (const [, name, hex] of readFileSync('../inc/gui/theme.hpp', 'utf8').matchAll(/ImU32 ([A-Z_]+) = rgb\(0x([0-9a-f]{6})\);/g)) {
      desktop.set(name.toLowerCase().replaceAll('_', '-'), hex);
    }
    expect(web.size).toBeGreaterThan(15);
    expect(Object.fromEntries(desktop)).toEqual(Object.fromEntries(web));
  });

  it('draws the circuit in the colours of the desktop app', () => {
    const desktop: Record<string, number[]> = {};
    for (const [, name, r, g, b] of readFileSync('../inc/gui/draw.hpp', 'utf8').matchAll(/ImU32 ([A-Z_]+) = IM_COL32\((\d+), (\d+), (\d+), 255\);/g)) {
      desktop[name.toLowerCase().replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())] = [Number(r), Number(g), Number(b)];
    }
    expect(desktop).toEqual(COLORS);
  });

  it('has the same hue for each category in the panels and on the canvas', () => {
    const styles = readFileSync('src/styles.scss', 'utf8');
    for (const [category, hue] of Object.entries(HUES)) {
      const name = category === 'Input / output' ? 'io' : category.toLowerCase();
      expect(styles).toContain(`--${name}: #${hue.map((v) => v.toString(16).padStart(2, '0')).join('')};`);
    }
  });
});
