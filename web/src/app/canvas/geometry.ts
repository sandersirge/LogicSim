// Where parts, pins and wires are on the grid, and the camera mapping grid units to pixels. A port
// of gui/geometry.hpp, plus easing for smooth zoom and pan.

import { Circuit, Component, Library, Point, Wire, specOf } from '../engine/circuit';
import { ComponentSpec } from '../engine/components';

/** Pixels per grid unit at zoom 1 */
export const GRID = 20;

export interface Vec {
  x: number;
  y: number;
}

export class Camera {
  offset: Vec = { x: 0, y: 0 }; // screen position of grid point (0, 0)
  zoom = 1;

  get scale(): number {
    return GRID * this.zoom;
  }
  toScreen(world: Vec): Vec {
    return { x: this.offset.x + world.x * this.scale, y: this.offset.y + world.y * this.scale };
  }
  toWorld(screen: Vec): Vec {
    return { x: (screen.x - this.offset.x) / this.scale, y: (screen.y - this.offset.y) / this.scale };
  }
  copy(): Camera {
    const c = new Camera();
    c.offset = { ...this.offset };
    c.zoom = this.zoom;
    return c;
  }
}

export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 5;

/** The camera after zooming by `factor` around a screen point (which stays where it is) */
export function zoomedAt(camera: Camera, screen: Vec, factor: number): Camera {
  const world = camera.toWorld(screen);
  const next = camera.copy();
  next.zoom = Math.min(Math.max(camera.zoom * factor, MIN_ZOOM), MAX_ZOOM);
  next.offset = { x: screen.x - world.x * next.scale, y: screen.y - world.y * next.scale };
  return next;
}

/** A point in the part's own layout (facing east) -> grid position, with rotation applied */
export function localToWorld(c: Component, spec: ComponentSpec, x: number, y: number): Vec {
  const w = spec.w;
  const h = spec.h;
  let rx = x;
  let ry = y;
  switch (c.rotation & 3) {
    case 1: rx = h - y; ry = x; break;
    case 2: rx = w - x; ry = h - y; break;
    case 3: rx = y; ry = w - x; break;
    default: break;
  }
  return { x: c.pos.x + rx, y: c.pos.y + ry };
}

/** The inverse of localToWorld: a grid position -> the part's own layout */
export function worldToLocal(c: Component, spec: ComponentSpec, wx: number, wy: number): Vec {
  const dx = wx - c.pos.x;
  const dy = wy - c.pos.y;
  switch (c.rotation & 3) {
    case 1: return { x: dy, y: spec.h - dx };
    case 2: return { x: spec.w - dx, y: spec.h - dy };
    case 3: return { x: spec.w - dy, y: dx };
    default: return { x: dx, y: dy };
  }
}

export function rotatedSize(c: Component, spec: ComponentSpec): Vec {
  const turned = (c.rotation & 1) !== 0;
  return { x: turned ? spec.h : spec.w, y: turned ? spec.w : spec.h };
}

export function pinPosition(c: Component, spec: ComponentSpec, pin: number): Point {
  const p = spec.pins[pin];
  const world = localToWorld(c, spec, p.x, p.y);
  return { x: Math.round(world.x), y: Math.round(world.y) };
}

/** The corners of a wire from pin to pin: its bends with L-shaped steps, or a Z shape without bends */
export function wirePath(from: Point, to: Point, bends: Point[]): Point[] {
  const corners: Point[] = [from];
  if (bends.length === 0) {
    if (from.x !== to.x && from.y !== to.y) {
      const middle = Math.trunc((from.x + to.x) / 2);
      corners.push({ x: middle, y: from.y }, { x: middle, y: to.y });
    }
  } else {
    for (const b of bends) {
      const last = corners[corners.length - 1];
      if (last.x !== b.x && last.y !== b.y) corners.push({ x: b.x, y: last.y });
      corners.push(b);
    }
    const last = corners[corners.length - 1];
    if (last.x !== to.x && last.y !== to.y) corners.push({ x: last.x, y: to.y });
  }
  corners.push(to);
  return corners;
}

export function wirePathOf(circuit: Circuit, library: Library, wire: Wire): Point[] {
  const a = circuit.find(wire.from.component);
  const b = circuit.find(wire.to.component);
  if (!a || !b) return [];
  const sa = specOf(a, library);
  const sb = specOf(b, library);
  if (wire.from.pin >= sa.pins.length || wire.to.pin >= sb.pins.length) return [];
  return wirePath(pinPosition(a, sa, wire.from.pin), pinPosition(b, sb, wire.to.pin), wire.bends);
}

export function distanceToSegment(p: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length > 0 ? Math.min(Math.max(((p.x - a.x) * dx + (p.y - a.y) * dy) / length, 0), 1) : 0;
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
}

/** The total length of a path in grid units */
export function pathLength(path: Point[]): number {
  let length = 0;
  for (let i = 1; i < path.length; i++) length += Math.abs(path[i].x - path[i - 1].x) + Math.abs(path[i].y - path[i - 1].y);
  return length;
}

/** The point at distance `d` along a path, and the path cut there (for pulses running along wires) */
export function cutPath(path: Point[], d: number): { head: Vec; done: Vec[] } {
  const done: Vec[] = [path[0]];
  let left = d;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const segment = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (left <= segment) {
      const t = segment > 0 ? left / segment : 0;
      const head = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      done.push(head);
      return { head, done };
    }
    left -= segment;
    done.push(b);
  }
  return { head: path[path.length - 1], done };
}

/** Every grid point a wire passes, in order */
export function gridPoints(path: Point[]): Point[] {
  const points: Point[] = [];
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i];
    const b = path[i + 1];
    const steps = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    for (let k = 0; k < steps; k++) {
      points.push({ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps });
    }
  }
  if (path.length > 0) points.push(path[path.length - 1]);
  return points;
}

/** Where wires from the same output run together and then split: a dot there */
export function junctions(circuit: Circuit, library: Library): { at: Point; source: { component: number; pin: number } }[] {
  const bySource = new Map<string, { source: { component: number; pin: number }; paths: Point[][] }>();
  for (const w of circuit.wires) {
    const key = `${w.from.component}/${w.from.pin}`;
    if (!bySource.has(key)) bySource.set(key, { source: { ...w.from }, paths: [] });
    bySource.get(key)!.paths.push(gridPoints(wirePathOf(circuit, library, w)));
  }
  const result: { at: Point; source: { component: number; pin: number } }[] = [];
  for (const { source, paths } of bySource.values()) {
    for (let i = 0; i < paths.length; i++) {
      for (let j = i + 1; j < paths.length; j++) {
        const a = paths[i];
        const b = paths[j];
        let same = 0;
        while (same < a.length && same < b.length && a[same].x === b[same].x && a[same].y === b[same].y) same++;
        if (same > 1 && same < a.length && same < b.length) result.push({ at: a[same - 1], source });
      }
    }
  }
  return result;
}

/** The smallest box around every part and bend (for fitting the view) */
export function circuitBounds(circuit: Circuit, library: Library): { x0: number; y0: number; x1: number; y1: number } | null {
  if (circuit.components.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const c of circuit.components) {
    const size = rotatedSize(c, specOf(c, library));
    x0 = Math.min(x0, c.pos.x);
    y0 = Math.min(y0, c.pos.y - 1);
    x1 = Math.max(x1, c.pos.x + size.x);
    y1 = Math.max(y1, c.pos.y + size.y);
  }
  for (const w of circuit.wires) {
    for (const b of w.bends) {
      x0 = Math.min(x0, b.x);
      y0 = Math.min(y0, b.y);
      x1 = Math.max(x1, b.x);
      y1 = Math.max(y1, b.y);
    }
  }
  return { x0, y0, x1, y1 };
}
