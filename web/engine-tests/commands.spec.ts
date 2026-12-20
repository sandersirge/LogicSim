// The command list: what matches, and in which order.
import { describe, expect, it } from 'vitest';

import { minimapCamera, outOfView, viewOf } from '../src/app/canvas/minimap';
import { Camera } from '../src/app/canvas/geometry';
import { findCommands, menuCommands } from '../src/app/panels/commands';

const run = () => undefined;
const commands = [
  { title: 'Save as', group: 'File', run },
  { title: 'Fit circuit', group: 'View', run },
  { title: 'NAND', group: 'Place', run },
  { title: 'AND', group: 'Place', run },
  { title: 'carry and sum', group: 'Go to', run },
];
const titles = (query: string) => findCommands(commands, query).map((c) => c.title);

describe('commands', () => {
  it('finds every word, the start of a title first', () => {
    expect(titles('and')).toEqual(['AND', 'carry and sum', 'NAND']);
    expect(titles('place and')).toEqual(['AND', 'NAND']);
    expect(titles('as save')).toEqual(['Save as']);
    expect(titles('nothing')).toEqual([]);
    expect(titles('')).toHaveLength(commands.length);
  });

  it('takes what the menus can do now', () => {
    const items = [
      { label: 'Open...', shortcut: 'Ctrl+O', action: run },
      { label: '', separator: true },
      { label: 'Undo', enabled: false, action: run },
      { label: 'A tip', note: true },
      { label: 'Examples', items: [{ label: 'Basics', action: run }] },
    ];
    expect(menuCommands([{ label: 'File', items }]).map((c) => [c.group, c.title])).toEqual([['File', 'Open'], ['File › Examples', 'Basics']]);
  });
});

describe('overview', () => {
  it('shows the whole circuit, and only when some of it is out of view', () => {
    const bounds = { x0: -10, y0: 5, x1: 90, y1: 45 };
    const map = minimapCamera(180, 120, bounds);
    expect(map.toScreen({ x: -10, y: 5 }).x).toBeCloseTo(8);
    expect(map.toScreen({ x: 90, y: 45 }).x).toBeCloseTo(172);
    expect(map.toScreen({ x: 40, y: 25 }).y).toBeCloseTo(60);
    const camera = new Camera(); // 20 pixels per unit, (0, 0) in the corner
    expect(outOfView(bounds, viewOf(camera, 2000, 1000))).toBe(true);
    camera.offset = { x: 200, y: 0 };
    expect(outOfView(bounds, viewOf(camera, 2000, 1000))).toBe(false);
  });
});
