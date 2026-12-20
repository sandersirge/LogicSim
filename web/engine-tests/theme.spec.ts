// Both versions have the same colours: styles.scss here, gui/theme.hpp in the desktop app.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { COLORS, HUES, LIGHT, setLight } from '../src/app/canvas/painter';

const styles = readFileSync('src/styles.scss', 'utf8');
const [darkStyles, lightStyles] = styles.split(":root[data-theme='light']");
const header = readFileSync('../inc/gui/theme.hpp', 'utf8');
const canvasHeader = readFileSync('../inc/gui/draw.hpp', 'utf8');
const lightTable = readFileSync('../src/gui/theme.cpp', 'utf8');

const kebab = (name: string) => name.toLowerCase().replaceAll('_', '-');
const camel = (name: string) => name.toLowerCase().replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const hexes = (text: string, pattern: RegExp) => Object.fromEntries([...text.matchAll(pattern)].map(([, name, hex]) => [kebab(name), hex]));
const numbers = (text: string, pattern: RegExp) =>
  Object.fromEntries([...text.matchAll(pattern)].map(([, name, r, g, b]) => [camel(name), [Number(r), Number(g), Number(b)]]));

describe('theme', () => {
  it('has the colours of the desktop app', () => {
    const web = hexes(darkStyles, /^ {2}--([a-z-]+): #([0-9a-f]{6});/gm);
    expect(Object.keys(web).length).toBeGreaterThan(15);
    expect(hexes(header, /ImU32 ([A-Z_]+) = rgb\(0x([0-9a-f]{6})\);/g)).toEqual(web);
  });

  it('has the same light theme, with every colour in it', () => {
    const web = hexes(lightStyles, /^ {2}--([a-z-]+): #([0-9a-f]{6});/gm);
    expect(Object.keys(web)).toEqual(Object.keys(hexes(darkStyles, /^ {2}--([a-z-]+): #([0-9a-f]{6});/gm)));
    expect(hexes(lightTable, /\{&([A-Z_]+), rgb\(0x([0-9a-f]{6})\)\}/g)).toEqual(web);
  });

  it('draws the circuit in the colours of the desktop app', () => {
    expect(numbers(canvasHeader, /ImU32 ([A-Z_]+) = IM_COL32\((\d+), (\d+), (\d+), 255\);/g)).toEqual(COLORS);
    expect(numbers(lightTable, /\{&colors::([A-Z_]+), IM_COL32\((\d+), (\d+), (\d+), 255\)\}/g)).toEqual(LIGHT.colors);
  });

  it('changes to the light theme and back', () => {
    const dark = { ...COLORS };
    setLight(true);
    expect(COLORS).toEqual(LIGHT.colors);
    setLight(false);
    expect(COLORS).toEqual(dark);
  });

  it('has the same hue for each category in the panels and on the canvas', () => {
    for (const [text, hues] of [[darkStyles, HUES], [lightStyles, LIGHT.hues]] as const) {
      for (const [category, hue] of Object.entries(hues)) {
        const name = category === 'Input / output' ? 'io' : category.toLowerCase();
        expect(text).toContain(`--${name}: #${hue.map((v) => v.toString(16).padStart(2, '0')).join('')};`);
      }
    }
  });
});
