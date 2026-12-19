// Both versions have the same colours: styles.scss here, gui/theme.hpp in the desktop app.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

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
});
