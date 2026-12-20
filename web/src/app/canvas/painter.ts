// Drawing the circuit on a 2D canvas: the grid, gate shapes, boxes, displays and wires, coloured by
// the live signal values. A port of gui/draw.cpp; the animated parts (glow, LED level, switch knob)
// come in through Look.

import { Component, Library, Point } from '../engine/circuit';
import type { Category } from '../engine/components';
import { ComponentSpec, info, pinIndex } from '../engine/components';
import { Value } from '../engine/value';
import { Camera, Vec, localToWorld } from './geometry';

export type Rgb = readonly [number, number, number];

/** The colours now (setLight changes them), here as in the dark theme. The same in the desktop app:
    gui/draw.hpp and gui/theme.cpp (engine-tests/theme.spec.ts checks that they agree) */
export const COLORS = {
  canvas: [14, 17, 24] as Rgb,
  gridDot: [46, 55, 80] as Rgb,
  body: [30, 37, 56] as Rgb,
  outline: [138, 152, 186] as Rgb,
  text: [232, 236, 248] as Rgb,
  muted: [152, 164, 194] as Rgb,
  selected: [69, 224, 255] as Rgb,
  error: [255, 92, 108] as Rgb,
  zero: [32, 122, 78] as Rgb,
  zeroText: [82, 184, 128] as Rgb, // a 0 written on a part: lighter, so that it can be read
  one: [92, 240, 138] as Rgb,
  unknown: [98, 126, 255] as Rgb,
  partly: [222, 184, 84] as Rgb,
  floating: [112, 120, 146] as Rgb, // Z: nothing drives it
  warning: [255, 160, 46] as Rgb,
  display: [10, 12, 18] as Rgb,
  label: [24, 31, 49] as Rgb, // the boxes of names and notes
  spotlight: [110, 168, 255] as Rgb, // the light that follows the pointer
  ledDefault: [255, 70, 60] as Rgb,
  lit: [255, 255, 255] as Rgb, // what lit things are mixed with
  well: [28, 32, 40] as Rgb, // a switch's track, a probe's screen
  onValue: [15, 20, 25] as Rgb, // a bit written on its value's colour
};

/** A hue for each category of parts: the colours of styles.scss */
export const HUES: Record<Category, Rgb> = {
  Gates: [110, 168, 255],
  'Input / output': [255, 180, 84],
  Wiring: [163, 184, 220],
  Plexers: [177, 140, 255],
  'Flip-flops': [255, 126, 182],
  Memory: [255, 143, 107],
  Arithmetic: [155, 220, 92],
  Chips: [127, 147, 255],
};

const DARK = { colors: { ...COLORS }, hues: { ...HUES } };
export const LIGHT: typeof DARK = {
  colors: {
    canvas: [243, 245, 250],
    gridDot: [190, 199, 219],
    body: [255, 255, 255],
    outline: [93, 106, 138],
    text: [27, 35, 53],
    muted: [86, 97, 125],
    selected: [0, 136, 196],
    error: [212, 36, 58],
    zero: [44, 92, 70],
    zeroText: [44, 92, 70],
    one: [0, 160, 72],
    unknown: [72, 96, 240],
    partly: [160, 112, 0],
    floating: [134, 142, 164],
    warning: [232, 128, 0],
    display: [20, 24, 34],
    label: [255, 255, 255],
    spotlight: [70, 130, 240],
    ledDefault: [255, 70, 60],
    lit: [16, 26, 52],
    well: [222, 228, 240],
    onValue: [255, 255, 255],
  },
  hues: {
    Gates: [47, 108, 214],
    'Input / output': [190, 110, 0],
    Wiring: [88, 108, 150],
    Plexers: [122, 78, 216],
    'Flip-flops': [204, 54, 130],
    Memory: [206, 80, 40],
    Arithmetic: [82, 146, 26],
    Chips: [76, 96, 222],
  },
};

/** Changes what is drawn from now on to the light or the dark theme */
export function setLight(light: boolean): void {
  Object.assign(COLORS, (light ? LIGHT : DARK).colors);
  Object.assign(HUES, (light ? LIGHT : DARK).hues);
}

export function css(c: Rgb, alpha = 1): string {
  return `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
}

export function dim(c: Rgb, f: number): Rgb {
  return [c[0] * f, c[1] * f, c[2] * f];
}

export function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function valueColor(v: Value): Rgb {
  if (v.isZ) return COLORS.floating;
  if (v.isX) return COLORS.unknown;
  if (!v.fullyKnown) return COLORS.partly;
  return v.bits !== 0 ? COLORS.one : COLORS.zero;
}

/** The colour of a value written as text */
export function valueTextColor(v: Value): Rgb {
  const color = valueColor(v);
  return color === COLORS.zero ? COLORS.zeroText : color;
}

export function parseColor(hex: string, fallback: Rgb): Rgb {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return fallback;
  const rgb = parseInt(hex.slice(1), 16);
  return [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255];
}

// Text sizes in pixels that keep the canvas readable when zoomed out
const PIN_LABEL_PIXELS = 9;
const TITLE_PIXELS = 11;
const NOTE_PIXELS = 14;
const LONG_NOTE_PIXELS = 8; // notes of more than two lines, zoomed far out: larger they would cover each other
export const FONT = 'system-ui, "Segoe UI", sans-serif';

export interface Look {
  selected?: boolean;
  /** How much it is lit by the pointer over it, 0..1 (fades) */
  hover?: number;
  error?: boolean;
  ghost?: boolean;
  /** The value on each pin (undefined while there is no simulation) */
  pinValue?: (pin: number) => Value;
  /** A glow around the part, 0..1, in this colour (its output just changed) */
  glow?: { strength: number; color: Rgb };
  /** LED brightness 0..1 (fades), switch knob position 0..1 (slides) */
  level?: number;
}

function textWidth(ctx: CanvasRenderingContext2D, s: string, pixels: number): number {
  ctx.font = `${pixels}px ${FONT}`;
  return Math.max(...s.split('\n').map((l) => ctx.measureText(l).width));
}

/** How a note is drawn at a scale (pixels per grid unit): the height of its text, and its card, in pixels */
export function noteBox(ctx: CanvasRenderingContext2D, text: string, scale: number): { pixels: number; w: number; h: number } {
  const lines = text.split('\n').length;
  const pixels = Math.max(0.7 * scale, lines > 2 ? Math.min(Math.max(scale, LONG_NOTE_PIXELS), NOTE_PIXELS) : NOTE_PIXELS);
  return { pixels, w: textWidth(ctx, text, pixels) + pixels * 1.2, h: pixels * (1.2 * lines + 0.6) };
}

class Painter {
  readonly alpha: number;
  readonly hue: Rgb;
  readonly body: Rgb;
  constructor(
    readonly ctx: CanvasRenderingContext2D,
    readonly camera: Camera,
    readonly c: Component,
    readonly spec: ComponentSpec,
    readonly look: Look,
    readonly library: Library,
  ) {
    this.alpha = look.ghost ? 0.5 : 1;
    const chip = c.kind === 'chip' ? library.find(c.props.chip) : undefined;
    this.hue = chip ? mix(parseColor(chip.color, HUES.Chips), COLORS.lit, 0.4) : HUES[info(c.kind).category];
    this.body = mix(COLORS.body, this.hue, 0.1);
  }

  get w(): number {
    return this.spec.w;
  }
  get h(): number {
    return this.spec.h;
  }
  px(units: number): number {
    return units * this.camera.scale;
  }
  at(x: number, y: number): Vec {
    return this.camera.toScreen(localToWorld(this.c, this.spec, x, y));
  }
  col(c: Rgb, alpha = 1): string {
    return css(c, alpha * this.alpha);
  }
  outline(): string {
    return this.col(this.outlineColor());
  }
  outlineColor(): Rgb {
    if (this.look.error) return COLORS.error;
    if (this.look.selected) return COLORS.selected;
    return mix(mix(COLORS.outline, this.hue, 0.6), mix(this.hue, COLORS.lit, 0.3), this.hover);
  }
  get hover(): number {
    return this.look.hover ?? 0;
  }
  lineWidth(): number {
    return Math.max(1, this.px(this.look.selected ? 0.13 : 0.08 + 0.05 * this.hover));
  }
  /** Strokes the path made last: the part's edge, with a glow when it is selected or hovered */
  edge(): void {
    const ctx = this.ctx;
    const strength = this.look.selected ? 1 : this.hover;
    if (strength > 0.01) {
      ctx.strokeStyle = this.col(this.look.selected ? COLORS.selected : this.hue, 0.28 * strength);
      ctx.lineWidth = this.lineWidth() + Math.max(4, this.px(0.36));
      ctx.stroke();
    }
    ctx.strokeStyle = this.outline();
    ctx.lineWidth = this.lineWidth();
    ctx.stroke();
  }
  pin(which: number | string): Value {
    const index = typeof which === 'string' ? pinIndex(this.spec, which) : which;
    if (index < 0) return Value.x(1);
    return this.look.pinValue ? this.look.pinValue(index) : Value.x(this.spec.pins[index].width);
  }

  polygon(local: Vec[], fill: Rgb): void {
    const ctx = this.ctx;
    ctx.beginPath();
    local.forEach((p, i) => {
      const s = this.at(p.x, p.y);
      if (i === 0) ctx.moveTo(s.x, s.y);
      else ctx.lineTo(s.x, s.y);
    });
    ctx.closePath();
    ctx.fillStyle = this.col(fill);
    ctx.fill();
    ctx.lineJoin = 'round';
    this.edge();
  }

  polyline(local: Vec[], color: string, width: number): void {
    const ctx = this.ctx;
    ctx.beginPath();
    local.forEach((p, i) => {
      const s = this.at(p.x, p.y);
      if (i === 0) ctx.moveTo(s.x, s.y);
      else ctx.lineTo(s.x, s.y);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  line(x1: number, y1: number, x2: number, y2: number, color: Rgb, thickness: number, alpha = 1): void {
    const a = this.at(x1, y1);
    const b = this.at(x2, y2);
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = this.col(color, alpha);
    ctx.lineWidth = Math.max(1, this.px(thickness));
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  /** Axis-aligned on screen whatever the rotation */
  box(x1: number, y1: number, x2: number, y2: number, fill: Rgb | null, rounding = 0.25, border = true): void {
    const a = this.at(x1, y1);
    const b = this.at(x2, y2);
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    const w = Math.abs(b.x - a.x);
    const h = Math.abs(b.y - a.y);
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.min(this.px(rounding), w / 2, h / 2));
    if (fill) {
      ctx.fillStyle = this.col(fill);
      ctx.fill();
    }
    if (border) {
      this.edge();
    }
  }

  circle(x: number, y: number, r: number, fill: Rgb, border = true, alpha = 1): void {
    const s = this.at(x, y);
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.arc(s.x, s.y, Math.max(0.5, this.px(r)), 0, Math.PI * 2);
    ctx.fillStyle = this.col(fill, alpha);
    ctx.fill();
    if (border) {
      this.edge();
    }
  }

  text(x: number, y: number, s: string, size: number, color: Rgb): void {
    this.textAt(this.at(x, y), s, size, color);
  }

  /** A name or value that stays readable zoomed out (at least TITLE_PIXELS while it fits `width`) */
  title(x: number, y: number, s: string, size: number, color: Rgb, width: number): void {
    this.textAt(this.at(x, y), s, size, color, 3, TITLE_PIXELS, this.px(width));
  }

  textAt(center: Vec, s: string, size: number, color: Rgb, hideBelow = 6, atLeast = 0, maxWidth = Infinity): void {
    const pixels = this.textPixels(s, size, hideBelow, atLeast, maxWidth);
    if (pixels > 0) this.drawText(center, s, pixels, color);
  }

  /** The height the text is drawn at (0: left out) */
  textPixels(s: string, size: number, hideBelow = 6, atLeast = 0, maxWidth = Infinity): number {
    const natural = this.px(size);
    if (natural < hideBelow || s === '') return 0;
    let pixels = natural;
    if (atLeast > natural) {
      const large = this.textWidth(s, atLeast);
      const fit = large > maxWidth ? (atLeast * maxWidth) / large : atLeast;
      if (fit > natural) pixels = fit;
    }
    return pixels < 6 ? 0 : pixels;
  }

  textWidth(s: string, pixels: number): number {
    return textWidth(this.ctx, s, pixels);
  }

  /** Centred; several lines start at the same place, so that tables in notes line up */
  drawText(center: Vec, s: string, pixels: number, color: Rgb): void {
    const ctx = this.ctx;
    const lines = s.split('\n');
    const x = lines.length > 1 ? center.x - this.textWidth(s, pixels) / 2 : center.x;
    ctx.font = `${pixels}px ${FONT}`;
    ctx.fillStyle = this.col(color);
    ctx.textAlign = lines.length > 1 ? 'left' : 'center';
    ctx.textBaseline = 'middle';
    lines.forEach((l, i) => ctx.fillText(l, x, center.y + (i - (lines.length - 1) / 2) * pixels * 1.2));
  }

  /** Text in a box with a border, w by h pixels around its centre */
  boxedText(center: Vec, s: string, pixels: number, w: number, h: number, fill: number, border: number): void {
    const ctx = this.ctx;
    const lit = this.look.selected || this.look.error ? 1 : this.hover;
    ctx.beginPath();
    ctx.roundRect(center.x - w / 2, center.y - h / 2, w, h, Math.min(pixels * 0.4, h / 2));
    ctx.fillStyle = this.col(COLORS.label, fill);
    ctx.fill();
    ctx.strokeStyle = this.col(this.outlineColor(), border + (1 - border) * lit);
    ctx.lineWidth = 1 + 0.5 * lit;
    ctx.stroke();
    this.drawText(center, s, pixels, COLORS.text);
  }

  /** The part's name in a box above it */
  label(): void {
    const s = this.c.label;
    const pixels = this.textPixels(s, 0.55, 3, TITLE_PIXELS);
    if (pixels === 0) return;
    const a = this.at(0, 0);
    const b = this.at(this.w, this.h);
    const h = pixels * 1.4;
    const at = { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) - Math.max(2, this.px(0.1)) - h / 2 };
    this.boxedText(at, s, pixels, this.textWidth(s, pixels) + pixels * 0.9, h, 0.9, 0.7);
  }

  /** A text note: a card as large as its text */
  note(center: Vec): void {
    const { pixels, w, h } = noteBox(this.ctx, this.c.props.text, this.camera.scale);
    this.boxedText(center, this.c.props.text, pixels, w, h, 0.8, 0.55);
  }

  /** The frame and tint around a selected part */
  selection(): void {
    const a = this.at(0, 0);
    const b = this.at(this.w, this.h);
    const m = Math.max(4, this.px(0.35));
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.roundRect(Math.min(a.x, b.x) - m, Math.min(a.y, b.y) - m, Math.abs(b.x - a.x) + 2 * m, Math.abs(b.y - a.y) + 2 * m, m);
    ctx.fillStyle = css(COLORS.selected, 0.12);
    ctx.fill();
    ctx.strokeStyle = css(COLORS.selected, 0.6);
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  pinLabels(size = 0.5): void {
    for (const p of this.spec.pins) {
      const dx = p.x === 0 ? 1 : p.x === this.spec.w ? -1 : 0;
      const dy = dx !== 0 ? 0 : p.y === 0 ? 1 : -1;
      const inset = dx !== 0 ? 0.2 + size * 0.32 * p.name.length : 0.45;
      this.textAt(this.at(p.x + dx * inset, p.y + dy * inset), p.name, size, COLORS.muted, PIN_LABEL_PIXELS);
    }
  }

  pins(): void {
    this.spec.pins.forEach((p, i) => {
      const color = this.look.pinValue ? valueColor(this.pin(i)) : COLORS.outline;
      this.circle(p.x, p.y, p.width > 1 ? 0.16 : 0.12, color, false);
    });
  }

  clockMarks(): void {
    for (const p of this.spec.pins) {
      if (p.name === 'CLK' && p.x === 0) {
        this.polyline([{ x: 0, y: p.y - 0.3 }, { x: 0.4, y: p.y }, { x: 0, y: p.y + 0.3 }], this.outline(), this.lineWidth());
      }
    }
  }

  /** A soft halo around the part's box (the part's output just changed) */
  halo(strength: number, color: Rgb): void {
    if (strength <= 0.01) return;
    const a = this.at(0, 0);
    const b = this.at(this.w, this.h);
    const ctx = this.ctx;
    ctx.save();
    ctx.shadowColor = css(color, 0.9 * strength);
    ctx.shadowBlur = this.px(0.9) * strength;
    ctx.strokeStyle = css(color, 0.55 * strength);
    ctx.lineWidth = Math.max(1, this.px(0.12));
    ctx.beginPath();
    ctx.roundRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y), this.px(0.3));
    ctx.stroke();
    ctx.restore();
  }
}

function quadratic(out: Vec[], a: Vec, q: Vec, b: Vec, steps = 12): void {
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    out.push({ x: u * u * a.x + 2 * u * t * q.x + t * t * b.x, y: u * u * a.y + 2 * u * t * q.y + t * t * b.y });
  }
}

function drawGate(p: Painter): void {
  const kind = p.c.kind;
  const inverted = kind === 'nand' || kind === 'nor' || kind === 'xnor';
  const top = 0.3;
  const bottom = p.h - 0.3;
  const mid = p.h / 2;
  const back = kind === 'xor' || kind === 'xnor' ? 0.65 : 0.3;
  const front = inverted ? p.w - 0.5 : p.w;
  const shape: Vec[] = [];
  const curvedBack = kind !== 'and' && kind !== 'nand';
  if (!curvedBack) {
    const ry = (bottom - top) / 2;
    const rx = Math.min(ry, (front - back) * 0.6);
    shape.push({ x: back, y: top });
    for (let i = 0; i <= 16; i++) {
      const angle = -Math.PI / 2 + (Math.PI * i) / 16;
      shape.push({ x: front - rx + rx * Math.cos(angle), y: mid + ry * Math.sin(angle) });
    }
    shape.push({ x: back, y: bottom });
  } else {
    const span = front - back;
    shape.push({ x: back, y: top });
    quadratic(shape, { x: back, y: top }, { x: back + span * 0.6, y: top }, { x: front, y: mid });
    quadratic(shape, { x: front, y: mid }, { x: back + span * 0.6, y: bottom }, { x: back, y: bottom });
    quadratic(shape, { x: back, y: bottom }, { x: back + 0.8, y: mid }, { x: back, y: top });
    shape.pop();
  }
  for (const pin of p.spec.pins) {
    if (pin.output) continue;
    const t = (pin.y - top) / (bottom - top);
    const x = curvedBack ? back + 1.6 * t * (1 - t) : back;
    p.line(0, pin.y, x, pin.y, valueColor(p.pin(pin.name)), 0.08);
  }
  p.polygon(shape, p.body);
  if (kind === 'xor' || kind === 'xnor') {
    const local: Vec[] = [{ x: 0.3, y: top }];
    quadratic(local, { x: 0.3, y: top }, { x: 1.1, y: mid }, { x: 0.3, y: bottom });
    p.polyline(local, p.outline(), p.lineWidth());
  }
  if (inverted) p.circle(p.w - 0.25, mid, 0.22, p.body);
}

function drawTriangle(p: Painter): void {
  const inverted = p.c.kind === 'not';
  const tip = inverted ? 1.5 : 1.95;
  p.polygon([{ x: 0.15, y: 0.3 }, { x: tip, y: 1 }, { x: 0.15, y: 1.7 }], p.body);
  if (inverted) p.circle(1.75, 1, 0.22, p.body);
}

function drawSevenSegment(p: Painter): void {
  p.box(0, 0, p.w, p.h, COLORS.display);
  const on = parseColor(p.c.props.color, COLORS.ledDefault);
  const off: Rgb = [48, 40, 44];
  const [l, r, t, m, b] = [1.4, 4.1, 1, 4.5, 8];
  const segments = [[l, t, r, t], [r, t, r, m], [r, m, r, b], [l, b, r, b], [l, m, l, b], [l, t, l, m], [l, m, r, m]];
  segments.forEach(([x1, y1, x2, y2], i) => {
    const lit = p.pin(i).isOne;
    const dx = x1 === x2 ? 0 : 0.25;
    const dy = y1 === y2 ? 0 : 0.25;
    p.line(x1 + dx, y1 + dy, x2 - dx, y2 - dy, lit ? on : off, 0.32);
  });
  p.circle(r + 0.5, b, 0.2, p.pin(7).isOne ? on : off, false);
  p.pinLabels(0.4);
}

const bitsText = (v: Value) => (v.width === 1 ? v.binary() : v.hex());

function drawBody(p: Painter): void {
  const c = p.c;
  const { w, h } = p;
  switch (c.kind) {
    case 'and': case 'or': case 'nand': case 'nor': case 'xor': case 'xnor':
      drawGate(p);
      break;
    case 'not': case 'buffer':
      drawTriangle(p);
      break;
    case 'tri_state':
      p.line(1, 0, 1, 0.62, valueColor(p.pin('EN')), 0.08);
      drawTriangle(p);
      break;
    case 'pull_up': case 'pull_down': {
      // A resistor to 1 or 0
      p.box(0.15, 0.35, w - 0.1, h - 0.35, p.body);
      const zigzag = [{ x: 0.85, y: 1 }];
      for (let i = 0; i < 5; i++) zigzag.push({ x: 0.95 + 0.18 * i, y: i % 2 === 0 ? 0.8 : 1.2 });
      zigzag.push({ x: w, y: 1 });
      p.polyline(zigzag, p.col(COLORS.outline), Math.max(1, p.px(0.07)));
      p.text(0.5, 1, c.kind === 'pull_up' ? '1' : '0', 0.6, COLORS.text);
      break;
    }
    case 'switch': {
      const on = p.pin('out').isOne;
      const knob = p.look.level ?? (on ? 1 : 0);
      p.box(0.1, 0.1, w - 0.1, h - 0.1, p.body);
      p.box(0.4, 0.65, 1.6, 1.35, mix(COLORS.well, dim(COLORS.one, 0.6), knob), 0.35, false);
      p.circle(0.75 + 0.5 * knob, 1, 0.28, mix(COLORS.muted, COLORS.one, knob), false);
      break;
    }
    case 'button': {
      const on = p.pin('out').isOne;
      p.box(0.1, 0.1, w - 0.1, h - 0.1, p.body);
      p.circle(1, 1, on ? 0.5 : 0.55, on ? COLORS.one : [150, 60, 60]);
      break;
    }
    case 'constant':
      p.box(0.2, 0.3, w, h - 0.3, p.body);
      p.title(1.1, 1, bitsText(Value.of(c.props.value, c.props.width)), c.props.width > 4 ? 0.45 : 0.7, COLORS.text, w - 0.3);
      break;
    case 'clock': {
      p.box(0.1, 0.1, w - 0.1, h - 0.1, p.body);
      const wave = [[0.4, 1.3], [0.7, 1.3], [0.7, 0.7], [1.1, 0.7], [1.1, 1.3], [1.4, 1.3], [1.4, 0.7], [1.6, 0.7]];
      p.polyline(wave.map(([x, y]) => ({ x, y })), p.col(valueColor(p.pin('out'))), Math.max(1, p.px(0.1)));
      break;
    }
    case 'led': {
      const on = parseColor(c.props.color, COLORS.ledDefault);
      const v = p.pin('in');
      const level = p.look.level ?? (v.isOne ? 1 : 0);
      const off: Rgb = v.isX && level < 0.01 ? [40, 46, 70] : dim(on, 0.25);
      if (level > 0.01) p.circle(1.1, 1, 0.95, on, false, 0.25 * level);
      p.circle(1.1, 1, 0.75, mix(off, on, level));
      break;
    }
    case 'input_pin':
    case 'output_pin': {
      const input = c.kind === 'input_pin';
      const v = p.pin(input ? 'out' : 'in');
      p.box(0, 0.1, w, h - 0.1, p.body, input ? 0.1 : 0.6);
      const width = c.props.width;
      const cell = w / Math.max(width, 1);
      if (width === 1) {
        p.box(0.45, 0.45, w - 0.45, h - 0.45, valueColor(v), input ? 0.08 : 0.5, false);
        p.text(w / 2, 1, v.binary(), 0.6, COLORS.onValue);
      } else {
        for (let i = 0; i < width; i++) {
          const bit = width - 1 - i;
          const b = Value.make(v.bits >>> bit, v.known >>> bit, 1);
          p.text(cell * (i + 0.5), 1, b.binary(), 0.6, valueTextColor(b));
        }
      }
      break;
    }
    case 'probe': {
      const v = p.pin('in');
      p.box(0, 0.3, w, h - 0.3, COLORS.well, 0.2);
      const s = v.width === 1 ? v.binary() : `${v.hex()} ${v.decimal()}`;
      p.title(w / 2, 1, s, v.width > 8 ? 0.42 : 0.55, valueTextColor(v), w - 0.2);
      break;
    }
    case 'seven_segment':
      drawSevenSegment(p);
      break;
    case 'hex_display': {
      const v = p.pin('in');
      p.box(0, 0, w, h, COLORS.display);
      const on = parseColor(c.props.color, COLORS.ledDefault);
      p.text(w / 2, h / 2, v.fullyKnown ? (v.bits & 15).toString(16).toUpperCase() : '?', 3.6, v.fullyKnown ? on : COLORS.unknown);
      break;
    }
    case 'splitter':
    case 'merger': {
      const split = c.kind === 'splitter';
      p.line(1, 0.5, 1, h - 0.5, p.outlineColor(), 0.22 + 0.06 * p.hover);
      for (const pin of p.spec.pins) {
        p.line(pin.x, pin.y, 1, pin.y, valueColor(p.pin(pin.name)), 0.08);
        if (pin.width < c.props.width) p.text(split ? 1.55 : 0.45, pin.y - 0.35, pin.name, 0.4, COLORS.muted);
      }
      break;
    }
    case 'tunnel':
      p.polygon([{ x: 0, y: 1 }, { x: 0.7, y: 0.35 }, { x: w, y: 0.35 }, { x: w, y: 1.65 }, { x: 0.7, y: 1.65 }], p.body);
      p.title(1.8, 1, c.props.text, 0.55, valueTextColor(p.pin('io')), w - 0.7);
      break;
    case 'text':
      p.note(p.at(w / 2, h / 2));
      break;
    case 'mux':
      p.polygon([{ x: 0, y: 0 }, { x: w, y: 1 }, { x: w, y: h - 1 }, { x: 0, y: h }], p.body);
      p.title(w / 2, h / 2, 'MUX', 0.6, COLORS.text, w - 0.6);
      p.pinLabels(0.48);
      break;
    case 'demux':
      p.polygon([{ x: 0, y: 1 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h - 1 }], p.body);
      p.title(w / 2, h / 2, 'DMX', 0.6, COLORS.text, w - 0.6);
      p.pinLabels(0.48);
      break;
    case 'decoder':
    case 'priority_encoder':
      p.box(0, 0, w, h, p.body, 0.15);
      p.title(w / 2, 0.6, c.kind === 'decoder' ? 'DEC' : 'PRI', 0.6, COLORS.text, w - 0.4);
      p.pinLabels(0.48);
      break;
    case 'alu':
      p.polygon(
        [{ x: 0, y: 0 }, { x: w, y: 1.5 }, { x: w, y: h - 1.5 }, { x: 0, y: h }, { x: 0, y: h * 0.58 }, { x: 0.9, y: h / 2 }, { x: 0, y: h * 0.42 }],
        p.body,
      );
      p.line(2, h, 2, h - 0.6, valueColor(p.pin('OP')), 0.08);
      p.text(w * 0.58, h / 2, 'ALU', 0.6, COLORS.text);
      p.pinLabels(0.42);
      break;
    case 'chip': {
      const def = p.library.find(c.props.chip);
      const tint = def ? parseColor(def.color, [52, 70, 104]) : COLORS.error;
      p.box(0, 0, w, h, mix(COLORS.canvas, tint, 0.55), 0.2);
      p.title(w / 2, 0.55, c.props.chip, 0.5, COLORS.text, w - 0.4);
      p.pinLabels(0.5);
      break;
    }
    default: {
      p.box(0, 0, w, h, p.body, 0.15);
      const titles: Partial<Record<string, string>> = {
        sr_latch: 'SR', d_latch: 'D latch', d_flip_flop: 'D FF', jk_flip_flop: 'JK FF', t_flip_flop: 'T FF',
        register: 'REG', counter: 'CNT', ram: 'RAM', rom: 'ROM', adder: 'ADD', comparator: 'CMP',
      };
      const showsValue = c.kind === 'register' || c.kind === 'counter';
      p.title(w / 2, h / 2 - (showsValue ? 0.45 : 0), titles[c.kind] ?? '', 0.6, COLORS.text, w - 0.6);
      if (showsValue) {
        const q = p.pin('Q');
        p.title(w / 2, h / 2 + 0.45, q.hex(), 0.6, valueTextColor(q), w - 0.6);
      }
      p.pinLabels(0.5);
      p.clockMarks();
      break;
    }
  }
}

/** The light that follows the pointer: where it is on the screen, how bright (0..1), and the time that
    its rings run on (null: no rings) */
export interface Spotlight {
  at: Vec;
  strength: number;
  now: number | null;
}
const SPOT_RADIUS = 180; // pixels
const RING_MS = 2800; // a ring runs from the pointer to the edge of the light
const DOT_SHADES = 12;

/** The background: the light under the pointer, its rings and the grid's dots (brighter in the light) */
export function drawGrid(ctx: CanvasRenderingContext2D, camera: Camera, width: number, height: number, spot?: Spotlight): void {
  ctx.fillStyle = css(COLORS.canvas);
  ctx.fillRect(0, 0, width, height);
  const lit = spot && spot.strength > 0.01 ? spot : null;
  if (lit) drawSpotlight(ctx, lit);
  const step = camera.scale;
  const every = step < 8 ? 4 : 1;
  const first = camera.toWorld({ x: 0, y: 0 });
  const last = camera.toWorld({ x: width, y: height });
  const r = Math.max(1, step * 0.05);
  const shades = Array.from({ length: DOT_SHADES + 1 }, (_, i) => css(mix(COLORS.gridDot, COLORS.spotlight, (0.8 * i) / DOT_SHADES)));
  ctx.fillStyle = shades[0];
  let shade = 0;
  for (let y = Math.floor(first.y); y <= Math.ceil(last.y); y++) {
    if (y % every !== 0) continue;
    for (let x = Math.floor(first.x); x <= Math.ceil(last.x); x++) {
      if (x % every !== 0) continue;
      const s = camera.toScreen({ x, y });
      const near = lit ? Math.max(0, 1 - Math.hypot(s.x - lit.at.x, s.y - lit.at.y) / SPOT_RADIUS) * lit.strength : 0;
      const wanted = Math.round(near * DOT_SHADES);
      if (wanted !== shade) ctx.fillStyle = shades[(shade = wanted)];
      ctx.fillRect(s.x - r / 2, s.y - r / 2, r, r);
    }
  }
}

function drawSpotlight(ctx: CanvasRenderingContext2D, spot: Spotlight): void {
  const { at, strength, now } = spot;
  const light = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, SPOT_RADIUS);
  for (let i = 0; i <= 6; i++) light.addColorStop(i / 6, css(COLORS.spotlight, 0.28 * strength * (1 - i / 6) ** 2));
  ctx.fillStyle = light;
  ctx.fillRect(at.x - SPOT_RADIUS, at.y - SPOT_RADIUS, 2 * SPOT_RADIUS, 2 * SPOT_RADIUS);
  if (now === null) return;
  for (const offset of [0, 0.5]) {
    const t = (now / RING_MS + offset) % 1;
    ctx.beginPath();
    ctx.arc(at.x, at.y, 10 + (SPOT_RADIUS - 10) * t, 0, Math.PI * 2);
    ctx.strokeStyle = css(COLORS.spotlight, 0.5 * strength * Math.min(1, 8 * t) * (1 - t) ** 2);
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

export function drawComponent(
  ctx: CanvasRenderingContext2D, camera: Camera, c: Component, spec: ComponentSpec, look: Look, library: Library,
): void {
  const p = new Painter(ctx, camera, c, spec, look, library);
  if (look.glow) p.halo(look.glow.strength, look.glow.color);
  if (look.selected && c.kind !== 'text') p.selection();
  drawBody(p);
  p.pins();
  if (c.kind !== 'text') p.label();
}

/** A wire as a polyline with round corners; `screen` points are already on the screen */
export function strokePath(ctx: CanvasRenderingContext2D, screen: Vec[], color: string, width: number): void {
  if (screen.length < 2) return;
  ctx.beginPath();
  screen.forEach((s, i) => (i === 0 ? ctx.moveTo(s.x, s.y) : ctx.lineTo(s.x, s.y)));
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
}

export function drawWire(ctx: CanvasRenderingContext2D, camera: Camera, path: Point[], color: Rgb, thickness: number): void {
  strokePath(ctx, path.map((p) => camera.toScreen(p)), css(color), Math.max(1, thickness * camera.scale));
}
