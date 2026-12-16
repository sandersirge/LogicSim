// The circuit canvas: draws the circuit every frame with its animations, runs the simulation, and
// handles panning, zooming (eased, with inertia) and clicks on switches, buttons and input pins.

import {
  AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, NgZone, OnDestroy, effect, inject,
  output, viewChild,
} from '@angular/core';

import { Component as Part, Point, specOf } from '../engine/circuit';
import { ComponentSpec } from '../engine/components';
import { SimulationService } from '../sim/simulation.service';
import { approach } from './animator';
import {
  Camera, GRID, MIN_ZOOM, Vec, circuitBounds, cutPath, junctions, pathLength, pinPosition, rotatedSize, wirePathOf, worldToLocal,
  zoomedAt,
} from './geometry';
import { COLORS, FONT, NOTE_PIXELS, css, drawComponent, drawGrid, strokePath, valueColor } from './painter';

interface WireView {
  path: Point[];
  length: number;
  net: number;
  bus: boolean;
}

const CAMERA_MS = 90; // time constant of zoom and fit easing
const INERTIA_MS = 260; // how long a flung pan keeps going

@Component({
  selector: 'app-circuit-canvas',
  template: `<canvas #canvas
    (pointerdown)="pointerDown($event)" (pointermove)="pointerMove($event)" (pointerup)="pointerUp($event)"
    (pointercancel)="pointerUp($event)" (wheel)="wheel($event)" (contextmenu)="$event.preventDefault()"></canvas>`,
  styles: `
    :host { display: block; position: relative; overflow: hidden; touch-action: none; }
    canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; cursor: grab; }
    canvas.panning { cursor: grabbing; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CircuitCanvas implements AfterViewInit, OnDestroy {
  /** What is under the mouse (a pin's value, a part's name), for the status bar */
  readonly hover = output<string>();

  private readonly sim = inject(SimulationService);
  private readonly zone = inject(NgZone);
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private ctx!: CanvasRenderingContext2D;
  private width = 0;
  private height = 0;
  private frame = 0;
  private last = 0;
  private resize?: ResizeObserver;
  private motionQuery?: MediaQueryList;

  /** The camera drawn now, and the one it eases towards */
  private camera = new Camera();
  private target = new Camera();
  private fitPending = true;

  private wires: WireView[] = [];
  private dots: { at: Point; component: number; pin: number }[] = [];
  private specs = new Map<number, ComponentSpec>();

  // Gestures
  private pointers = new Map<number, Vec>();
  private panning = false;
  private pressed: { component: Part; pointer: number } | null = null;
  private downAt: Vec = { x: 0, y: 0 };
  private velocity: Vec = { x: 0, y: 0 };
  private lastMove = 0;
  private pinchDistance = 0;
  private mouse: Vec = { x: -1, y: -1 };

  constructor() {
    // A new document or a recompile: refresh the cached wire layout; a loaded file is fitted
    let lastDocument = this.sim.document;
    effect(() => {
      this.sim.revision();
      this.layout();
      if (this.sim.document !== lastDocument) {
        lastDocument = this.sim.document;
        this.fitPending = true;
      }
    });
  }

  ngAfterViewInit(): void {
    const canvas = this.canvasRef().nativeElement;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof ResizeObserver === 'undefined') return; // no canvas (old browser, tests)
    this.ctx = ctx;
    if (typeof matchMedia === 'function') {
      this.motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
      this.sim.animator.reduceMotion = this.motionQuery.matches;
      this.motionQuery.addEventListener('change', this.motionChanged);
    }
    this.resize = new ResizeObserver(() => this.sizeCanvas());
    this.resize.observe(canvas);
    this.sizeCanvas();
    // The frame loop runs outside Angular's change detection; signals carry what the UI shows
    this.zone.runOutsideAngular(() => {
      this.last = performance.now();
      const loop = (now: number) => {
        this.tick(now);
        this.frame = requestAnimationFrame(loop);
      };
      this.frame = requestAnimationFrame(loop);
    });
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.frame);
    this.resize?.disconnect();
    this.motionQuery?.removeEventListener('change', this.motionChanged);
  }

  private readonly motionChanged = (e: MediaQueryListEvent) => {
    this.sim.animator.reduceMotion = e.matches;
  };

  /** Fits the whole circuit in view (eased) */
  fit(animate = true): void {
    if (!this.ctx) return;
    const next = new Camera();
    next.offset = { x: 40, y: 40 };
    // Notes are drawn at least 14 px tall, so zoomed out they grow past their boxes: a few rounds
    // of fitting with the notes measured at the zoom found in the round before
    let zoom = 1;
    for (let round = 0; round < 4; round++) {
      const bounds = this.boundsAt(zoom);
      if (!bounds || this.width === 0) break;
      const margin = 1.5;
      zoom = Math.min(
        this.width / ((bounds.x1 - bounds.x0 + 2 * margin) * GRID),
        this.height / ((bounds.y1 - bounds.y0 + 2 * margin) * GRID),
      );
      next.zoom = Math.min(Math.max(zoom, MIN_ZOOM), 2.5);
      next.offset = {
        x: this.width / 2 - ((bounds.x0 + bounds.x1) / 2) * next.scale,
        y: this.height / 2 - ((bounds.y0 + bounds.y1) / 2) * next.scale,
      };
      zoom = next.zoom;
    }
    this.target = next;
    this.velocity = { x: 0, y: 0 };
    if (!animate || this.sim.animator.reduceMotion) this.camera = next.copy();
  }

  /** The circuit's bounds with each note as wide as it is drawn at this zoom */
  private boundsAt(zoom: number): { x0: number; y0: number; x1: number; y1: number } | null {
    const doc = this.sim.document;
    const bounds = circuitBounds(doc.main, doc.library);
    if (!bounds) return null;
    const scale = GRID * zoom;
    for (const c of doc.main.components) {
      if (c.kind !== 'text') continue;
      const size = rotatedSize(c, this.specs.get(c.id) ?? specOf(c, doc.library));
      const pixels = Math.max(0.7 * scale, NOTE_PIXELS);
      this.ctx.font = `${pixels}px ${FONT}`;
      const lines = c.props.text.split('\n');
      const w = Math.max(...lines.map((l) => this.ctx.measureText(l).width)) / scale;
      const h = (lines.length * 1.2 * pixels) / scale;
      const cx = c.pos.x + size.x / 2;
      const cy = c.pos.y + size.y / 2;
      bounds.x0 = Math.min(bounds.x0, cx - w / 2);
      bounds.x1 = Math.max(bounds.x1, cx + w / 2);
      bounds.y0 = Math.min(bounds.y0, cy - h / 2);
      bounds.y1 = Math.max(bounds.y1, cy + h / 2);
    }
    return bounds;
  }

  zoomBy(factor: number): void {
    this.target = zoomedAt(this.target, { x: this.width / 2, y: this.height / 2 }, factor);
  }

  private sizeCanvas(): void {
    const canvas = this.canvasRef().nativeElement;
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.width = rect.width;
    this.height = rect.height;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private layout(): void {
    const doc = this.sim.document;
    this.specs.clear();
    for (const c of doc.main.components) this.specs.set(c.id, specOf(c, doc.library));
    this.wires = doc.main.wires.map((w) => {
      const path = wirePathOf(doc.main, doc.library, w);
      const net = this.sim.compiled.net(w.from.component, w.from.pin);
      const width = this.specs.get(w.from.component)?.pins[w.from.pin]?.width ?? 1;
      return { path, length: pathLength(path), net, bus: width > 1 };
    });
    this.dots = junctions(doc.main, doc.library).map((j) => ({ at: j.at, component: j.source.component, pin: j.source.pin }));
  }

  private tick(now: number): void {
    const dt = Math.min(now - this.last, 100);
    this.last = now;
    if (this.width === 0) return;
    if (this.fitPending && this.width > 0) {
      this.fitPending = false;
      this.fit(false);
    }
    const start = performance.now();
    this.sim.update(dt / 1000);
    const simulated = performance.now();
    this.moveCamera(dt);
    this.draw(now, dt);
    // Visible in the browser's performance tools
    performance.measure('logicsim:simulate', { start, end: simulated });
    performance.measure('logicsim:draw', { start: simulated });
    if (performance.getEntriesByType('measure').length > 600) performance.clearMeasures();
  }

  private moveCamera(dt: number): void {
    // Inertia after a flung pan
    if (!this.panning && (this.velocity.x !== 0 || this.velocity.y !== 0)) {
      this.target.offset.x += this.velocity.x * dt;
      this.target.offset.y += this.velocity.y * dt;
      const decay = Math.exp(-dt / INERTIA_MS);
      this.velocity = { x: this.velocity.x * decay, y: this.velocity.y * decay };
      if (Math.hypot(this.velocity.x, this.velocity.y) < 0.01) this.velocity = { x: 0, y: 0 };
    }
    const k = this.sim.animator.reduceMotion ? 1 : approach(dt, CAMERA_MS);
    this.camera.zoom += (this.target.zoom - this.camera.zoom) * k;
    this.camera.offset.x += (this.target.offset.x - this.camera.offset.x) * k;
    this.camera.offset.y += (this.target.offset.y - this.camera.offset.y) * k;
  }

  private draw(now: number, dt: number): void {
    const ctx = this.ctx;
    const camera = this.camera;
    const doc = this.sim.document;
    const animator = this.sim.animator;
    drawGrid(ctx, camera, this.width, this.height);

    // Wires: the old colour, the new one running along from the source, and a bright head
    for (const w of this.wires) {
      if (w.path.length < 2) continue;
      const value = w.net >= 0 ? this.sim.sim.value(w.net) : null;
      const color = value ? valueColor(value) : COLORS.unknown;
      const width = Math.max(1, (w.bus ? 0.2 : 0.11) * camera.scale);
      const screen = w.path.map((p) => camera.toScreen(p));
      const running = w.net >= 0 ? animator.pulse(w.net, now) : null;
      if (!running) {
        strokePath(ctx, screen, css(color), width);
        continue;
      }
      strokePath(ctx, screen, css(running.pulse.from), width);
      const { head, done } = cutPath(w.path, running.progress * w.length);
      strokePath(ctx, done.map((p) => camera.toScreen(p)), css(running.pulse.to), width);
      const s = camera.toScreen(head);
      ctx.save();
      ctx.shadowColor = css(running.pulse.to, 0.9);
      ctx.shadowBlur = camera.scale * 0.8;
      ctx.beginPath();
      ctx.arc(s.x, s.y, Math.max(2, camera.scale * 0.2), 0, Math.PI * 2);
      ctx.fillStyle = css([255, 255, 255], 0.85);
      ctx.fill();
      ctx.restore();
    }
    for (const dot of this.dots) {
      const v = this.sim.pinValue(dot.component, dot.pin);
      const s = camera.toScreen(dot.at);
      ctx.beginPath();
      ctx.arc(s.x, s.y, camera.scale * (v.width > 1 ? 0.22 : 0.17), 0, Math.PI * 2);
      ctx.fillStyle = css(valueColor(v));
      ctx.fill();
    }

    // Parts, with their glow and fading levels
    for (const c of doc.main.components) {
      const spec = this.specs.get(c.id);
      if (!spec) continue;
      let level: number | undefined;
      if (c.kind === 'led') level = animator.level(c.id, this.sim.pinValue(c.id, 0).isOne ? 1 : 0, dt);
      else if (c.kind === 'switch') level = animator.level(c.id, c.props.value & 1, dt);
      drawComponent(ctx, camera, c, spec, {
        pinValue: (pin) => this.sim.pinValue(c.id, pin),
        glow: animator.glow(c.id, now),
        level,
        error: this.sim.problems().length > 0 && this.sim.compiled.diagnostics.some((d) => d.error && d.component === c.id),
      }, doc.library);
    }
  }

  // ---------------------------------------------------------------------------------- Input

  private point(e: PointerEvent | WheelEvent): Vec {
    const rect = this.canvasRef().nativeElement.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private componentAt(world: Vec): Part | undefined {
    const parts = this.sim.document.main.components;
    for (let i = parts.length - 1; i >= 0; i--) {
      const c = parts[i];
      const size = rotatedSize(c, this.specs.get(c.id) ?? specOf(c, this.sim.document.library));
      if (world.x >= c.pos.x - 0.05 && world.x <= c.pos.x + size.x + 0.05 && world.y >= c.pos.y - 0.05 && world.y <= c.pos.y + size.y + 0.05) {
        return c;
      }
    }
    return undefined;
  }

  private pinAt(world: Vec): { component: Part; pin: number } | undefined {
    let best: { component: Part; pin: number } | undefined;
    let bestDistance = 0.45;
    for (const c of this.sim.document.main.components) {
      const spec = this.specs.get(c.id);
      if (!spec) continue;
      spec.pins.forEach((_, i) => {
        const p = pinPosition(c, spec, i);
        const d = Math.hypot(world.x - p.x, world.y - p.y);
        if (d < bestDistance) {
          bestDistance = d;
          best = { component: c, pin: i };
        }
      });
    }
    return best;
  }

  pointerDown(e: PointerEvent): void {
    const at = this.point(e);
    this.canvasRef().nativeElement.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, at);
    this.downAt = at;
    this.velocity = { x: 0, y: 0 };
    if (this.pointers.size === 2) {
      // Two fingers: pinch to zoom
      const [a, b] = [...this.pointers.values()];
      this.pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
      this.pressed = null;
      return;
    }
    const world = this.camera.toWorld(at);
    const c = e.button === 0 ? this.componentAt(world) : undefined;
    if (c && this.sim.isInteractive(c)) {
      this.pressed = { component: c, pointer: e.pointerId };
      this.sim.interact(c, true);
      return;
    }
    this.panning = true;
    this.lastMove = performance.now();
    this.canvasRef().nativeElement.classList.add('panning');
  }

  pointerMove(e: PointerEvent): void {
    const at = this.point(e);
    this.mouse = at;
    const previous = this.pointers.get(e.pointerId);
    if (previous) this.pointers.set(e.pointerId, at);
    if (this.pointers.size === 2 && previous) {
      const [a, b] = [...this.pointers.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinchDistance > 0) {
        const centre = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        this.target = zoomedAt(this.target, centre, distance / this.pinchDistance);
        this.camera = this.target.copy();
      }
      this.pinchDistance = distance;
      return;
    }
    if (this.panning && previous) {
      const dx = at.x - previous.x;
      const dy = at.y - previous.y;
      const now = performance.now();
      const elapsed = Math.max(now - this.lastMove, 1);
      this.lastMove = now;
      this.velocity = { x: dx / elapsed, y: dy / elapsed };
      this.target.offset.x += dx;
      this.target.offset.y += dy;
      this.camera.offset.x += dx;
      this.camera.offset.y += dy;
      return;
    }
    if (!previous) this.hover.emit(this.describe(this.camera.toWorld(at)));
  }

  pointerUp(e: PointerEvent): void {
    const at = this.point(e);
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinchDistance = 0;
    if (this.pressed && this.pressed.pointer === e.pointerId) {
      const c = this.pressed.component;
      if (c.kind === 'button') {
        this.sim.interact(c, false);
      } else if (Math.hypot(at.x - this.downAt.x, at.y - this.downAt.y) < 6) {
        let bit = 0;
        if (c.kind === 'input_pin') {
          const spec = this.specs.get(c.id)!;
          const local = worldToLocal(c, spec, ...this.worldXY(at));
          const width = c.props.width;
          const cell = Math.min(Math.max(Math.floor(local.x / (spec.w / width)), 0), width - 1);
          bit = width - 1 - cell;
        }
        this.sim.interact(c, false, bit);
      }
      this.pressed = null;
    }
    if (this.panning) {
      this.panning = false;
      this.canvasRef().nativeElement.classList.remove('panning');
      // Only a recent movement flings the view
      if (performance.now() - this.lastMove > 80) this.velocity = { x: 0, y: 0 };
    }
  }

  private worldXY(at: Vec): [number, number] {
    const w = this.camera.toWorld(at);
    return [w.x, w.y];
  }

  wheel(e: WheelEvent): void {
    e.preventDefault();
    const factor = Math.pow(1.0015, -e.deltaY);
    this.target = zoomedAt(this.target, this.point(e), factor);
  }

  private describe(world: Vec): string {
    const pin = this.pinAt(world);
    if (pin) {
      const spec = this.specs.get(pin.component.id)!;
      const p = spec.pins[pin.pin];
      const v = this.sim.pinValue(pin.component.id, pin.pin);
      let text = `${pin.component.label || pin.component.kind} pin ${p.name} (${p.output ? 'output' : 'input'}, ${p.width} bit${p.width > 1 ? 's' : ''}): ${v.binary()}`;
      if (v.width > 1) text += `  = ${v.hex()}  = ${v.decimal()}`;
      return text;
    }
    const c = this.componentAt(world);
    if (!c) return '';
    const problem = this.sim.compiled.diagnostics.find((d) => d.component === c.id);
    return problem ? `${c.kind}: ${problem.message}` : c.kind === 'chip' ? c.props.chip : c.label || c.kind;
  }
}
