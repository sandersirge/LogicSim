// Wire auto-routing: a route on the grid between two pins with only horizontal and vertical steps,
// around the bodies of parts and off the wires of other signals. A* over (point, direction) with
// costs for length, bends and crossings; bounded to a box around the two pins that grows when
// nothing is found inside it. A port of core/routing.hpp: both find the same routes.

import { Point } from './circuit';

/** Which way a pin faces: a wire leaves it (and arrives at it) along that direction */
export type Facing = 'any' | 'east' | 'south' | 'west' | 'north';

/** Corners, inclusive: the outline belongs to the box */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface RouteRequest {
  from: Point;
  to: Point;
  fromFacing: Facing;
  toFacing: Facing;
  /** Bodies the route may not touch (outline included) */
  parts: Box[];
  /** Text notes: it may cross them, at a cost */
  notes?: Box[];
  /** The corner points of the wires of other signals */
  others: Point[][];
  /** Pins of other signals */
  avoid: Point[];
}

export interface RouteCosts {
  step: number;
  bend: number;
  crossing: number;
  /** Each step onto a text note */
  note: number;
}

export const DEFAULT_COSTS: RouteCosts = { step: 10, bend: 40, crossing: 60, note: 30 };

export interface Route {
  /** from, the bends, to */
  corners: Point[];
  cost: number;
}

const FACINGS: Facing[] = ['any', 'east', 'south', 'west', 'north'];
const DX = [0, 1, 0, -1, 0];
const DY = [0, 0, 1, 0, -1];
const OFFSET = 1 << 20;

const key = (x: number, y: number) => (x + OFFSET) * 2 ** 21 + (y + OFFSET);

function opposite(f: Facing): Facing {
  return f === 'east' ? 'west' : f === 'west' ? 'east' : f === 'south' ? 'north' : f === 'north' ? 'south' : 'any';
}

const index = (f: Facing) => FACINGS.indexOf(f);

/** What is in the way, by grid point and grid edge */
class Obstacles {
  readonly blocked = new Set<number>(); // part bodies and other signals' pins
  readonly wire = new Set<number>(); // every point on another signal's wire
  readonly corner = new Set<number>(); // the corners and ends of other signals' wires
  readonly hEdge = new Set<number>(); // (x, y)-(x+1, y) on another signal's wire
  readonly vEdge = new Set<number>(); // (x, y)-(x, y+1)
  readonly note = new Set<number>(); // text notes

  constructor(private readonly r: RouteRequest) {
    for (const b of r.parts) {
      for (let x = b.x0; x <= b.x1; x++) for (let y = b.y0; y <= b.y1; y++) this.blocked.add(key(x, y));
    }
    for (const p of r.avoid) this.blocked.add(key(p.x, p.y));
    for (const b of r.notes ?? []) {
      for (let x = b.x0; x <= b.x1; x++) for (let y = b.y0; y <= b.y1; y++) this.note.add(key(x, y));
    }
    for (const path of r.others) {
      path.forEach((point, i) => {
        this.corner.add(key(point.x, point.y));
        if (i === 0) {
          this.wire.add(key(point.x, point.y));
          return;
        }
        const a = path[i - 1];
        const dx = Math.sign(point.x - a.x);
        const dy = Math.sign(point.y - a.y);
        let p = a;
        while (p.x !== point.x || p.y !== point.y) {
          const q = { x: p.x + dx, y: p.y + dy };
          if (dy === 0) this.hEdge.add(key(Math.min(p.x, q.x), p.y));
          else this.vEdge.add(key(p.x, Math.min(p.y, q.y)));
          this.wire.add(key(q.x, q.y));
          p = q;
        }
      });
    }
  }

  isEnd(x: number, y: number): boolean {
    return (x === this.r.from.x && y === this.r.from.y) || (x === this.r.to.x && y === this.r.to.y);
  }
  blockedAt(x: number, y: number): boolean {
    return !this.isEnd(x, y) && this.blocked.has(key(x, y));
  }
  edgeTaken(x: number, y: number, dx: number, dy: number): boolean {
    return dy === 0 ? this.hEdge.has(key(Math.min(x, x + dx), y)) : this.vEdge.has(key(x, Math.min(y, y + dy)));
  }
  /** Passing straight through a point (not turning there) */
  passable(x: number, y: number): boolean {
    return !this.blockedAt(x, y) && (this.isEnd(x, y) || !this.corner.has(key(x, y)));
  }
  turnable(x: number, y: number): boolean {
    return this.passable(x, y) && !this.wire.has(key(x, y));
  }
  crossing(x: number, y: number): boolean {
    return !this.isEnd(x, y) && this.wire.has(key(x, y));
  }
  onNote(x: number, y: number): boolean {
    return !this.isEnd(x, y) && this.note.has(key(x, y));
  }
}

/** The route a wire without bends takes: straight, or a Z through the middle column (as wirePath) */
function plainPath(from: Point, to: Point): Point[] {
  if (from.x === to.x || from.y === to.y) return [from, to];
  const middle = Math.trunc((from.x + to.x) / 2);
  return [from, { x: middle, y: from.y }, { x: middle, y: to.y }, to];
}

const reverses = (dir: number, last: number) => last !== 0 && Math.abs(dir - last) === 2;

function facingIndex(dx: number, dy: number): number {
  if (dx > 0) return 1;
  if (dy > 0) return 2;
  if (dx < 0) return 3;
  return 4;
}

/** The pin's facing from where it lies on its part's box */
export function facingOf(pin: Point, part: Box): Facing {
  if (pin.x <= part.x0) return 'west';
  if (pin.x >= part.x1) return 'east';
  if (pin.y <= part.y0) return 'north';
  if (pin.y >= part.y1) return 'south';
  return 'any';
}

function check(corners: Point[], r: RouteRequest, o: Obstacles, costs: RouteCosts): number | null {
  if (corners.length < 2) return null;
  const first = corners[0];
  const last = corners[corners.length - 1];
  if (first.x !== r.from.x || first.y !== r.from.y || last.x !== r.to.x || last.y !== r.to.y) return null;
  let cost = 0;
  let lastDir = 0;
  for (let i = 1; i < corners.length; i++) {
    const a = corners[i - 1];
    const b = corners[i];
    if (a.x === b.x && a.y === b.y) continue;
    if (a.x !== b.x && a.y !== b.y) return null;
    const dx = Math.sign(b.x - a.x);
    const dy = Math.sign(b.y - a.y);
    const dir = facingIndex(dx, dy);
    if (lastDir === 0 && r.fromFacing !== 'any' && dir !== index(r.fromFacing)) return null;
    if (lastDir !== 0 && dir !== lastDir) {
      if (reverses(dir, lastDir) || !o.turnable(a.x, a.y)) return null; // turning back, or a corner on another wire
      cost += costs.bend;
    }
    let p = a;
    while (p.x !== b.x || p.y !== b.y) {
      if (o.edgeTaken(p.x, p.y, dx, dy)) return null;
      p = { x: p.x + dx, y: p.y + dy };
      if (!o.passable(p.x, p.y)) return null;
      if ((p.x !== b.x || p.y !== b.y) && o.crossing(p.x, p.y)) cost += costs.crossing;
      if (o.onNote(p.x, p.y)) cost += costs.note;
      cost += costs.step;
    }
    lastDir = dir;
  }
  if (r.toFacing !== 'any' && lastDir !== index(opposite(r.toFacing))) return null;
  return cost;
}

/** Equal-cost routes differ in where they turn; the search finds one that turns as late as it can.
 *  Each middle segment of a step (its neighbours go the same way) slides to the middle of its range
 *  instead, as far as the rules let it at the same cost. */
function centre(corners: Point[], cost: number, r: RouteRequest, o: Obstacles, costs: RouteCosts): Point[] {
  for (let i = 1; i + 2 < corners.length; i++) {
    const before = corners[i - 1];
    const a = corners[i];
    const b = corners[i + 1];
    const after = corners[i + 2];
    const vertical = a.x === b.x;
    let lo = vertical ? before.x : before.y;
    let hi = vertical ? after.x : after.y;
    const at = vertical ? a.x : a.y;
    if (lo < at !== at < hi || lo === at || at === hi) continue;
    if (lo > hi) [lo, hi] = [hi, lo];
    const middle = lo + Math.trunc((hi - lo) / 2);
    const candidates: number[] = [];
    for (let c = lo + 1; c < hi; c++) candidates.push(c);
    // Stable: equally near candidates keep their order (smaller first)
    candidates.sort((p, q) => Math.abs(p - middle) - Math.abs(q - middle) || p - q);
    for (const c of candidates) {
      if (Math.abs(c - middle) >= Math.abs(at - middle)) break; // no nearer to the middle than where it is
      const moved = corners.map((p) => ({ ...p }));
      if (vertical) moved[i].x = moved[i + 1].x = c;
      else moved[i].y = moved[i + 1].y = c;
      if (check(moved, r, o, costs) === cost) {
        corners = moved;
        break;
      }
    }
  }
  return corners;
}

/** Whether a path keeps the rules (see route); its cost when it does */
export function checkRoute(corners: Point[], request: RouteRequest, costs: RouteCosts = DEFAULT_COSTS): number | null {
  return check(corners, request, new Obstacles(request), costs);
}

const BLOCKED = 1;
const WIRE = 2;
const CORNER = 4;
const H_EDGE = 8; // the edge to (x+1, y) is on another signal's wire
const V_EDGE = 16; // the edge to (x, y+1)
const NOTE = 32;

/** The obstacles inside a search box, as flags per cell (fast to look up) */
class Grid {
  private readonly flags: Uint8Array;
  private readonly width: number;

  constructor(private readonly o: Obstacles, private readonly x0: number, private readonly y0: number, x1: number, y1: number) {
    this.width = x1 - x0 + 2; // one more column and row for the edges leaving the box
    this.flags = new Uint8Array(this.width * (y1 - y0 + 2));
    const mark = (set: Set<number>, flag: number) => {
      for (const k of set) {
        const x = Math.floor(k / 2 ** 21) - OFFSET;
        const y = (k % 2 ** 21) - OFFSET;
        if (x >= x0 && x <= x1 + 1 && y >= y0 && y <= y1 + 1) this.flags[(y - y0) * this.width + (x - x0)] |= flag;
      }
    };
    mark(o.blocked, BLOCKED);
    mark(o.wire, WIRE);
    mark(o.corner, CORNER);
    mark(o.hEdge, H_EDGE);
    mark(o.vEdge, V_EDGE);
    mark(o.note, NOTE);
  }

  private at(x: number, y: number): number {
    return this.flags[(y - this.y0) * this.width + (x - this.x0)] ?? 0;
  }
  edgeTaken(x: number, y: number, dx: number, dy: number): boolean {
    return dy === 0 ? (this.at(Math.min(x, x + dx), y) & H_EDGE) !== 0 : (this.at(x, Math.min(y, y + dy)) & V_EDGE) !== 0;
  }
  passable(x: number, y: number): boolean {
    if (this.o.isEnd(x, y)) return true;
    return (this.at(x, y) & (BLOCKED | CORNER)) === 0;
  }
  turnable(x: number, y: number): boolean {
    return this.passable(x, y) && (this.at(x, y) & WIRE) === 0;
  }
  crossing(x: number, y: number): boolean {
    return !this.o.isEnd(x, y) && (this.at(x, y) & WIRE) !== 0;
  }
  onNote(x: number, y: number): boolean {
    return !this.o.isEnd(x, y) && (this.at(x, y) & NOTE) !== 0;
  }
}

interface Node {
  f: number;
  g: number;
  seq: number;
  x: number;
  y: number;
  dir: number;
}

/** Cheapest first; of equally cheap ones the one furthest along (fewer ties explored), then the oldest */
const earlier = (a: Node, b: Node) => (a.f !== b.f ? a.f < b.f : a.g !== b.g ? a.g > b.g : a.seq < b.seq);

/** A binary min-heap of nodes by (f, seq) */
class Heap {
  private items: Node[] = [];
  get size(): number {
    return this.items.length;
  }
  push(n: Node): void {
    const a = this.items;
    a.push(n);
    let i = a.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!earlier(a[i], a[parent])) break;
      [a[i], a[parent]] = [a[parent], a[i]];
      i = parent;
    }
  }
  pop(): Node {
    const a = this.items;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && earlier(a[l], a[m])) m = l;
        if (r < a.length && earlier(a[r], a[m])) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}

/**
 * The cheapest route, or null when there is none within the largest search box. The default L/Z
 * route (see wirePath) is kept when it follows the rules and costs no more, so simple wires look as
 * they always did.
 */
export function route(r: RouteRequest, costs: RouteCosts = DEFAULT_COSTS): Route | null {
  const { from, to } = r;
  if (from.x === to.x && from.y === to.y) return null;
  const o = new Obstacles(r);
  const plain = plainPath(from, to);
  const plainCost = check(plain, r, o, costs);
  const endDir = r.toFacing === 'any' ? 0 : index(opposite(r.toFacing));
  const startDir = r.fromFacing === 'any' ? 0 : index(r.fromFacing);
  // Everything that is in the way lies inside this box: beyond it there is only free space
  const all = { x0: Math.min(from.x, to.x), y0: Math.min(from.y, to.y), x1: Math.max(from.x, to.x), y1: Math.max(from.y, to.y) };
  const include = (p: Point) => {
    all.x0 = Math.min(all.x0, p.x);
    all.y0 = Math.min(all.y0, p.y);
    all.x1 = Math.max(all.x1, p.x);
    all.y1 = Math.max(all.y1, p.y);
  };
  for (const b of r.parts) {
    include({ x: b.x0, y: b.y0 });
    include({ x: b.x1, y: b.y1 });
  }
  for (const path of r.others) path.forEach(include);
  r.avoid.forEach(include);
  const h = (x: number, y: number) => (Math.abs(x - to.x) + Math.abs(y - to.y)) * costs.step;

  for (const margin of [4, 12, 32]) {
    const x0 = Math.min(from.x, to.x) - margin;
    const x1 = Math.max(from.x, to.x) + margin;
    const y0 = Math.min(from.y, to.y) - margin;
    const y1 = Math.max(from.y, to.y) + margin;
    const width = x1 - x0 + 1;
    const cells = width * (y1 - y0 + 1);
    // What the search needs of the obstacles, per cell of the box
    const grid = new Grid(o, x0, y0, x1, y1);
    const best = new Float64Array(cells * 5).fill(Infinity);
    const parent = new Int32Array(cells * 5).fill(-1);
    const open = new Heap();
    let seq = 0;
    const state = (x: number, y: number, dir: number) => ((y - y0) * width + (x - x0)) * 5 + dir;
    const push = (x: number, y: number, dir: number, g: number, came: number) => {
      const k = state(x, y, dir);
      if (best[k] <= g) return;
      best[k] = g;
      parent[k] = came;
      open.push({ f: g + h(x, y), g, seq: seq++, x, y, dir });
    };
    push(from.x, from.y, 0, 0, -1);
    let found: Node | null = null;
    let foundCost = 0;
    let reachedEdge = false; // else a bigger box would not find more
    while (open.size > 0) {
      const n = open.pop();
      const k = state(n.x, n.y, n.dir);
      const g = best[k];
      if (n.f !== g + h(n.x, n.y)) continue; // a better way here was found since
      if (n.x === to.x && n.y === to.y) {
        found = n;
        foundCost = g;
        break;
      }
      for (let dir = 1; dir <= 4; dir++) {
        if (n.dir === 0 && startDir !== 0 && dir !== startDir) continue;
        if (reverses(dir, n.dir)) continue; // no turning back
        const turn = n.dir !== 0 && dir !== n.dir;
        if (turn && !grid.turnable(n.x, n.y)) continue;
        const nx = n.x + DX[dir];
        const ny = n.y + DY[dir];
        if (nx < x0 || nx > x1 || ny < y0 || ny > y1) {
          reachedEdge = true;
          continue;
        }
        if (grid.edgeTaken(n.x, n.y, DX[dir], DY[dir]) || !grid.passable(nx, ny)) continue;
        const atEnd = nx === to.x && ny === to.y;
        if (atEnd && endDir !== 0 && dir !== endDir) continue;
        const step = costs.step + (turn ? costs.bend : 0) + (!atEnd && grid.crossing(nx, ny) ? costs.crossing : 0) + (grid.onNote(nx, ny) ? costs.note : 0);
        push(nx, ny, dir, g + step, k);
      }
    }
    if (!found) {
      // A bigger box helps only when the search got to the edge of this one and there is something
      // in the way beyond it (around everything there is room enough)
      if (!reachedEdge || (x0 < all.x0 && y0 < all.y0 && x1 > all.x1 && y1 > all.y1)) break;
      continue;
    }
    if (plainCost !== null && plainCost <= foundCost) return { corners: plain, cost: plainCost };
    // Walk back, keeping the corners
    const points: Point[] = [];
    for (let k = state(found.x, found.y, found.dir); k >= 0; k = parent[k]) {
      const cell = Math.floor(k / 5);
      points.push({ x: x0 + (cell % width), y: y0 + Math.floor(cell / width) });
    }
    points.reverse();
    let corners: Point[] = [points[0]];
    for (let i = 1; i + 1 < points.length; i++) {
      const a = corners[corners.length - 1];
      const b = points[i];
      const c = points[i + 1];
      const straight = (a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y);
      if (!straight) corners.push(b);
    }
    corners.push(points[points.length - 1]);
    corners = centre(corners, foundCost, r, o, costs);
    return { corners, cost: foundCost };
  }
  return plainCost !== null ? { corners: plain, cost: plainCost } : null;
}

/** The bends of a route for Wire.bends (its corners without the two ends) */
export function bendsOf(route: Route): Point[] {
  return route.corners.slice(1, -1).map((p) => ({ ...p }));
}
