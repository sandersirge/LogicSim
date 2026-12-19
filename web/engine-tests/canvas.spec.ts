// The canvas logic that does not need a browser: geometry, the camera, the animation state and
// the example list.
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { Animator, HoverFade, approach, easeOut } from '../src/app/canvas/animator';
import {
  Camera, cutPath, fittedCamera, gridPoints, junctions, localToWorld, pathLength, pinPosition, rotatedSize, wirePath, worldToLocal,
  zoomedAt,
} from '../src/app/canvas/geometry';
import { COLORS, mix, parseColor, valueColor } from '../src/app/canvas/painter';
import { Circuit, Library, specOf } from '../src/app/engine/circuit';
import { Value } from '../src/app/engine/value';
import { EXAMPLES } from '../src/app/examples';
import { EXAMPLES as EXAMPLES_DIR } from './bench';

describe('geometry', () => {
  const circuit = new Circuit();
  const library = new Library();
  const alu = circuit.find(circuit.add('alu', 10, 20))!;

  it('rotates parts like the desktop app', () => {
    const spec = specOf(alu, library); // 5 x 7
    alu.rotation = 0;
    expect(localToWorld(alu, spec, 5, 2)).toEqual({ x: 15, y: 22 });
    alu.rotation = 1;
    expect(localToWorld(alu, spec, 5, 2)).toEqual({ x: 15, y: 25 });
    expect(rotatedSize(alu, spec)).toEqual({ x: 7, y: 5 });
    alu.rotation = 2;
    expect(localToWorld(alu, spec, 5, 2)).toEqual({ x: 10, y: 25 });
    alu.rotation = 3;
    expect(localToWorld(alu, spec, 5, 2)).toEqual({ x: 12, y: 20 });
  });

  it('maps back from the grid to the part', () => {
    const spec = specOf(alu, library);
    for (let r = 0; r < 4; r++) {
      alu.rotation = r;
      for (const [x, y] of [[0, 0], [5, 2], [1.5, 6.25]]) {
        const w = localToWorld(alu, spec, x, y);
        const back = worldToLocal(alu, spec, w.x, w.y);
        expect(back.x).toBeCloseTo(x);
        expect(back.y).toBeCloseTo(y);
      }
    }
    alu.rotation = 0;
    expect(pinPosition(alu, spec, 3)).toEqual({ x: 15, y: 22 }); // Y
  });

  it('routes wires with a Z shape or through their bends', () => {
    expect(wirePath({ x: 0, y: 0 }, { x: 5, y: 0 }, [])).toEqual([{ x: 0, y: 0 }, { x: 5, y: 0 }]);
    expect(wirePath({ x: 0, y: 0 }, { x: 5, y: 3 }, [])).toEqual([
      { x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 3 }, { x: 5, y: 3 },
    ]);
    // Integer division truncates like C++
    expect(wirePath({ x: -5, y: 0 }, { x: 0, y: 1 }, [])[1]).toEqual({ x: -2, y: 0 });
    expect(wirePath({ x: 0, y: 0 }, { x: 6, y: 4 }, [{ x: 3, y: 2 }])).toEqual([
      { x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 2 }, { x: 3, y: 4 }, { x: 6, y: 4 },
    ]);
  });

  it('measures and cuts paths for pulses', () => {
    const path = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 2 }];
    expect(pathLength(path)).toBe(6);
    expect(cutPath(path, 0).head).toEqual({ x: 0, y: 0 });
    expect(cutPath(path, 2)).toEqual({ head: { x: 2, y: 0 }, done: [{ x: 0, y: 0 }, { x: 2, y: 0 }] });
    expect(cutPath(path, 5).head).toEqual({ x: 4, y: 1 });
    expect(cutPath(path, 5).done).toHaveLength(3);
    expect(cutPath(path, 99).head).toEqual({ x: 4, y: 2 });
    expect(gridPoints(path)).toHaveLength(7);
  });

  it('puts a dot where wires from one output split', () => {
    const c = new Circuit();
    const sw = c.add('switch', 0, 0);
    const a = c.add('led', 10, -1);
    const b = c.add('led', 10, 5);
    c.wires.push({ from: { component: sw, pin: 0 }, to: { component: a, pin: 0 }, bends: [] });
    c.wires.push({ from: { component: sw, pin: 0 }, to: { component: b, pin: 0 }, bends: [] });
    const dots = junctions(c, library);
    expect(dots).toHaveLength(1);
    expect(dots[0].at.y).toBe(1);
  });

  it('zooms around the mouse', () => {
    const camera = new Camera();
    camera.offset = { x: 100, y: 50 };
    const before = camera.toWorld({ x: 300, y: 200 });
    const zoomed = zoomedAt(camera, { x: 300, y: 200 }, 2);
    expect(zoomed.zoom).toBe(2);
    const after = zoomed.toWorld({ x: 300, y: 200 });
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(zoomedAt(camera, { x: 0, y: 0 }, 1000).zoom).toBe(5);
    expect(camera.zoom).toBe(1); // a copy
  });
});

describe('colours', () => {
  it('match the desktop app', () => {
    expect(valueColor(Value.x(1))).toBe(COLORS.unknown);
    expect(valueColor(Value.of(1, 1))).toBe(COLORS.one);
    expect(valueColor(Value.of(0, 4))).toBe(COLORS.zero);
    expect(valueColor(Value.make(1, 1, 4))).toBe(COLORS.partly);
    expect(parseColor('#ff8000', COLORS.one)).toEqual([255, 128, 0]);
    expect(parseColor('red', COLORS.one)).toBe(COLORS.one);
    expect(mix([0, 0, 0], [100, 200, 50], 0.5)).toEqual([50, 100, 25]);
  });
});

describe('animator', () => {
  it('runs a pulse along a net that changed and lets it finish', () => {
    const animator = new Animator();
    animator.ticksPerSecond = 5; // 200 ms per pulse
    animator.drivers.set(3, [7]);
    animator.netChanged(3, Value.of(1, 1), Value.of(0, 1), 1000);
    const half = animator.pulse(3, 1100)!;
    expect(half.pulse.from).toBe(COLORS.zero);
    expect(half.pulse.to).toBe(COLORS.one);
    expect(half.progress).toBeCloseTo(easeOut(0.5));
    expect(animator.glow(7, 1100)!.strength).toBeGreaterThan(0.5);
    expect(animator.busy()).toBe(true);
    expect(animator.pulse(3, 1200)).toBeNull();
    expect(animator.glow(7, 2000)).toBeUndefined();
    expect(animator.busy()).toBe(false);
  });

  it('leaves pulses out when too fast to see or when motion is reduced', () => {
    const animator = new Animator();
    animator.ticksPerSecond = 10000;
    animator.netChanged(1, Value.of(1, 1), Value.of(0, 1), 0);
    expect(animator.pulse(1, 1)).toBeNull();
    animator.ticksPerSecond = 2;
    expect(animator.pulseDuration()).toBe(450);
    animator.reduceMotion = true;
    animator.drivers.set(1, [4]);
    animator.netChanged(1, Value.of(1, 1), Value.of(0, 1), 0);
    expect(animator.pulse(1, 1)).toBeNull();
    expect(animator.glow(4, 1)).toBeUndefined();
    expect(animator.level(4, 1, 16)).toBe(1);
  });

  it('fades levels towards their target', () => {
    const animator = new Animator();
    expect(animator.level(1, 0, 16)).toBe(0);
    const step = animator.level(1, 1, 16);
    expect(step).toBeGreaterThan(0);
    expect(step).toBeLessThan(1);
    let level = step;
    for (let i = 0; i < 100; i++) level = animator.level(1, 1, 16);
    expect(level).toBe(1);
    expect(approach(0, 100)).toBe(0);
    expect(approach(16, 0)).toBe(1);
  });
});

describe('examples', () => {
  it('lists every example file', () => {
    const files = readdirSync(EXAMPLES_DIR).filter((f) => f.endsWith('.json')).sort();
    expect(EXAMPLES.map((e) => e.file).sort()).toEqual(files);
  });
});

describe('hover', () => {
  it('fades in what is under the pointer and out what was', () => {
    const fade = new HoverFade();
    fade.step('part 1', 30);
    expect(fade.level('part 1')).toBeGreaterThan(0.2);
    expect(fade.level('part 1')).toBeLessThan(0.8);
    for (let i = 0; i < 20; i++) fade.step('part 1', 30);
    expect(fade.level('part 1')).toBe(1);
    fade.step('wire 0', 30);
    expect(fade.level('part 1')).toBeLessThan(1);
    expect(fade.level('wire 0')).toBeGreaterThan(0);
    for (let i = 0; i < 20; i++) fade.step(null, 30);
    expect(fade.level('part 1')).toBe(0);
    expect(fade.level('wire 0')).toBe(0);
    fade.step('wire 2', 1, true); // reduced motion: at once
    expect(fade.level('wire 2')).toBe(1);
  });
});

describe('fit', () => {
  // A circuit 100 x 40 with a note of a fixed size in pixels centred on its right edge
  const layout = { x0: 0, y0: 0, x1: 100, y1: 40 };
  const note = (pixels: number) => (scale: number) => ({ ...layout, x1: Math.max(100, 100 + pixels / 2 / scale) });

  it('fills the view with the circuit', () => {
    const camera = fittedCamera(1030, 2000, layout, () => layout);
    expect(camera.scale).toBeCloseTo(10);
    expect(camera.toScreen({ x: 50, y: 20 })).toEqual({ x: 515, y: 1000 });
  });

  it('makes room for a note that stays large', () => {
    const camera = fittedCamera(1030, 2000, layout, note(200));
    expect(camera.toScreen({ x: 100, y: 0 }).x + 100).toBeLessThanOrEqual(1030);
    expect(camera.toScreen({ x: 0, y: 0 }).x).toBeGreaterThanOrEqual(0);
    expect(camera.scale).toBeGreaterThan(8.9); // and not more than needed
  });

  it('shows the circuit when the note cannot fit', () => {
    const camera = fittedCamera(1030, 2000, layout, note(3000));
    expect(camera.scale).toBeCloseTo(10);
    expect(camera.toScreen({ x: 50, y: 20 }).x).toBeCloseTo(515);
  });

  it('does not blow up a small circuit', () => {
    expect(fittedCamera(1000, 1000, { x0: 0, y0: 0, x1: 2, y1: 2 }, () => ({ x0: 0, y0: 0, x1: 2, y1: 2 })).zoom).toBe(2.5);
  });
});
