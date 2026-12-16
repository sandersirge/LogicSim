// Wire auto-routing: the cases shared with the C++ tests (tests/routing_cases.json), with the same
// corners, the rules on their own and a bounded search on a large board.
import { describe, expect, it } from 'vitest';
import { join } from 'node:path';

import { Point } from '../src/app/engine/circuit';
import { Facing, RouteRequest, checkRoute, facingOf, route } from '../src/app/engine/routing';
import { REPO, readText } from './bench';

interface Case {
  name: string;
  from: [number, number];
  to: [number, number];
  fromFacing: Facing;
  toFacing: Facing;
  parts: [number, number, number, number][];
  others: [number, number][][];
  avoid: [number, number][];
  notes: [number, number, number, number][];
  cost: number | null;
  bends?: number;
  corners?: [number, number][];
}
const data = JSON.parse(readText(join(REPO, 'tests', 'routing_cases.json'))) as { cases: Case[] };
const pt = ([x, y]: [number, number]): Point => ({ x, y });

describe('routing', () => {
  for (const c of data.cases) {
    it(c.name, () => {
      const r: RouteRequest = {
        from: pt(c.from),
        to: pt(c.to),
        fromFacing: c.fromFacing,
        toFacing: c.toFacing,
        parts: c.parts.map(([x0, y0, x1, y1]) => ({ x0, y0, x1, y1 })),
        others: c.others.map((o) => o.map(pt)),
        avoid: c.avoid.map(pt),
        notes: c.notes.map(([x0, y0, x1, y1]) => ({ x0, y0, x1, y1 })),
      };
      const found = route(r);
      if (c.cost === null) {
        expect(found).toBeNull();
        return;
      }
      expect(found).not.toBeNull();
      expect(found!.cost).toBe(c.cost);
      expect(checkRoute(found!.corners, r)).toBe(found!.cost);
      if (c.bends !== undefined) expect(found!.corners.length - 2).toBe(c.bends);
      if (c.corners) expect(found!.corners).toEqual(c.corners.map(pt));
    });
  }

  it('keeps its rules', () => {
    const r: RouteRequest = { from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, fromFacing: 'east', toFacing: 'west', parts: [], others: [[{ x: 2, y: 0 }, { x: 8, y: 0 }]], avoid: [] };
    expect(checkRoute([r.from, r.to], r)).toBeNull();
    r.others = [];
    r.parts = [{ x0: 4, y0: -2, x1: 6, y1: 2 }];
    expect(checkRoute([r.from, r.to], r)).toBeNull();
    r.parts = [];
    expect(checkRoute([r.from, { x: 0, y: 1 }, { x: 10, y: 1 }, r.to], r)).toBeNull();
    expect(checkRoute([r.from, r.to], r)).toBe(100);
    const box = { x0: 0, y0: 0, x1: 4, y1: 2 };
    expect([facingOf({ x: 0, y: 1 }, box), facingOf({ x: 4, y: 1 }, box), facingOf({ x: 2, y: 2 }, box), facingOf({ x: 2, y: 0 }, box)]).toEqual(['west', 'east', 'south', 'north']);
  });

  it('stays bounded and quick on a large board', () => {
    const r: RouteRequest = { from: { x: 6, y: 4 }, to: { x: 392, y: 394 }, fromFacing: 'east', toFacing: 'west', parts: [], others: [], avoid: [] };
    for (let gx = 0; gx < 40; gx++) for (let gy = 0; gy < 40; gy++) r.parts.push({ x0: gx * 10 + 2, y0: gy * 10 + 2, x1: gx * 10 + 6, y1: gy * 10 + 6 });
    for (let k = 0; k < 40; k++) r.others.push([{ x: k * 10 + 8, y: 0 }, { x: k * 10 + 8, y: 400 }]);
    let start = performance.now();
    const found = route(r);
    expect(found).not.toBeNull();
    expect(checkRoute(found!.corners, r)).not.toBeNull();
    expect(performance.now() - start).toBeLessThan(3000);
    r.avoid = [{ x: 391, y: 394 }, { x: 392, y: 393 }, { x: 392, y: 395 }];
    start = performance.now();
    expect(route(r)).toBeNull();
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
