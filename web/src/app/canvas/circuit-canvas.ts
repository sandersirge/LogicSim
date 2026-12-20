// The circuit canvas: draws the circuit every frame with its animations, runs the simulation, and
// turns pointer input into editor gestures (placing, wiring, moving, selecting) or into panning
// and zooming (eased, with inertia, pinch on touch screens).

import {
  AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, NgZone, OnDestroy, effect, inject, output, signal, untracked, viewChild,
} from '@angular/core';

import { Component as Part, Point, Wire } from '../engine/circuit';
import { ComponentSpec } from '../engine/components';
import { EditorService } from '../editor/editor.service';
import { SettingsService } from '../panels/settings.service';
import { HoverFade, approach, easeOut } from './animator';
import {
  Bounds, Camera, GRID, Vec, circuitBounds, cutPath, fittedCamera, localToWorld, pathLength, rotatedSize, wirePath, zoomedAt,
} from './geometry';
import { drawMinimap, minimapCamera, outOfView, viewOf } from './minimap';
import { COLORS, css, drawComponent, drawGrid, mix, noteBox, strokePath, valueColor } from './painter';

const CAMERA_MS = 90; // time constant of zoom and fit easing
const INERTIA_MS = 260; // how long a flung pan keeps going
const SLIDE_MS = 45; // time constant of parts sliding into place
const GROW_MS = 260; // a new wire grows from its source
const DRAG_PIXELS = 4;
const IMAGE_SCALE = 40; // pixels per grid unit in a saved picture, as long as it is
const IMAGE_MOST = 8000; // no wider or higher than this
const LONG_PRESS_MS = 500; // a finger held still opens the menu of what is under it
const FOLLOW_MS = 70; // time constants of the light under the pointer: following it, and
const LIGHT_MS = 120; // coming and going

interface TextField {
  id: number;
  x: number;
  y: number;
  pixels: number;
  text: string;
  note: boolean;
  rows: number;
  cols: number;
}

/** A field as large as its text */
function fieldSize(text: string): { rows: number; cols: number } {
  const lines = text.split('\n');
  return { rows: lines.length, cols: Math.max(6, ...lines.map((l) => l.length + 1)) };
}

@Component({
  selector: 'app-circuit-canvas',
  template: `<canvas #canvas tabindex="0" aria-label="Circuit"
    (pointerdown)="pointerDown($event)" (pointermove)="pointerMove($event)" (pointerup)="pointerUp($event)"
    (pointercancel)="pointerUp($event)" (pointerleave)="leave()" (wheel)="wheel($event)"
    (dblclick)="doubleClick($event)" (contextmenu)="$event.preventDefault()"></canvas>
    <div class="corner">
      <canvas #minimap class="minimap" aria-hidden="true" title="The whole circuit: click or drag to move the view"
              (pointerdown)="minimapDown($event)" (pointermove)="minimapMove($event)"></canvas>
      <div class="zoom" role="group" aria-label="Zoom">
        <button type="button" aria-label="Zoom out" title="Zoom out (-)" (click)="zoomBy(0.8)">−</button>
        <button type="button" class="percent" aria-label="Zoom to 100%" title="Zoom to 100% (0)" (click)="zoomTo(1)">{{ zoomPercent() }}%</button>
        <button type="button" aria-label="Zoom in" title="Zoom in (+)" (click)="zoomBy(1.25)">+</button>
      </div>
    </div>
    @if (editingBox(); as box) {
      <textarea #text class="in-place" aria-label="Text of the part" spellcheck="false" wrap="off" [class.note]="box.note" [rows]="box.rows" [cols]="box.cols"
                [style.left.px]="box.x" [style.top.px]="box.y" [style.font-size.px]="box.pixels" [value]="box.text"
                (input)="resizeText(text)" (keydown)="textKey($event, text.value)" (blur)="finishText(text.value)"></textarea>
    }`,
  styles: `
    :host { display: block; position: relative; overflow: hidden; touch-action: none; }
    canvas:not(.minimap) { position: absolute; inset: 0; width: 100%; height: 100%; display: block; outline: none; }
    canvas.hot { cursor: pointer; }
    canvas.panning { cursor: grabbing; }
    canvas.placing, canvas.wiring { cursor: crosshair; }
    .corner { position: absolute; right: 12px; bottom: 12px; z-index: 4; display: grid; gap: 8px; justify-items: end; pointer-events: none; > * { pointer-events: auto; } }
    .minimap {
      width: 180px; height: 120px; box-sizing: border-box; border: 1px solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow);
      cursor: pointer; touch-action: none; transition: opacity var(--slow) ease, visibility var(--slow);
      &:not(.shown) { opacity: 0; visibility: hidden; }
    }
    .zoom {
      display: flex; background: var(--raised); border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden;
      button { min-width: 32px; padding: 4px 8px; border-radius: 0; background: none; color: var(--muted); &:hover { color: var(--text); } }
      .percent { min-width: 54px; font-variant-numeric: tabular-nums; }
    }
    @media (max-width: 900px) { .zoom { display: none; } .minimap { width: 120px; height: 84px; } }
    .in-place {
      position: absolute; z-index: 6; transform: translate(-50%, -50%); padding: 0.3em 0.6em; resize: none; overflow: hidden;
      font-family: inherit; line-height: 1.2; text-align: center; color: var(--text); background: var(--field);
      border: 1.5px solid var(--select); border-radius: 6px; outline: none;
      &.note { text-align: left; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CircuitCanvas implements AfterViewInit, OnDestroy {
  /** What is under the pointer (a pin's value, a part's name), for the status bar */
  readonly hover = output<string>();

  readonly service = inject(EditorService);
  readonly editor = this.service.editor;
  private readonly settings = inject(SettingsService);
  private readonly zone = inject(NgZone);
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private ctx: CanvasRenderingContext2D | null = null;
  private width = 0;
  private height = 0;
  private canvasLeft = 0; // where it starts in the window
  private frame = 0;
  private pointerOver = false; // the mouse is over the canvas (its hover text is kept up to date)
  private hoverShown = '';
  private last = 0;
  private resize?: ResizeObserver;
  private motionQuery?: MediaQueryList;

  /** The camera drawn now, the one it eases towards, and the views above an opened chip */
  private camera = new Camera();
  private target = new Camera();
  private parkedCameras: Camera[] = [];
  private shownView = -1;
  private shownDepth = 0;

  /** Where each part is drawn: it slides towards where it is */
  private drawnAt = new Map<number, Vec>();

  /** The light that follows the pointer, and what it lights up */
  private pointerAt: Vec = { x: 0, y: 0 };
  private light = { at: { x: 0, y: 0 }, strength: 0 };
  private readonly hovered = new HoverFade();
  private readonly signals = new HoverFade(); // the signal under the pointer, by net

  // Gestures
  private pointers = new Map<number, Vec>();
  private editing: number | null = null; // the pointer the editor follows
  private panning: number | null = null; // the pointer that pans
  private panButton = -1;
  private downAt: Vec = { x: 0, y: 0 };
  private dragged = false;
  private velocity: Vec = { x: 0, y: 0 };
  private lastMove = 0;
  private pinchDistance = 0;
  private longPress: ReturnType<typeof setTimeout> | undefined;

  /** The field over the part whose text is edited in place */
  protected readonly editingBox = signal<TextField | null>(null);
  private readonly textRef = viewChild<ElementRef<HTMLTextAreaElement>>('text');

  constructor() {
    effect(() => {
      const id = this.service.editingText();
      untracked(() => this.editingBox.set(id >= 0 ? this.fieldFor(id) : null));
    });
    effect(() => {
      const field = this.textRef()?.nativeElement;
      if (!field) return;
      this.keepInside(field);
      field.focus({ preventScroll: true });
      field.select();
    });
  }

  ngAfterViewInit(): void {
    const canvas = this.canvasRef().nativeElement;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof ResizeObserver === 'undefined') return; // no canvas (old browser, tests)
    this.ctx = ctx;
    if (typeof matchMedia === 'function') {
      this.motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
      this.service.animator.reduceMotion = this.motionQuery.matches;
      this.motionQuery.addEventListener('change', this.motionChanged);
    }
    this.resize = new ResizeObserver(() => this.sizeCanvas());
    this.resize.observe(canvas);
    this.sizeCanvas();
    // The frame loop runs outside Angular's change detection; signals carry what the panels show
    this.zone.runOutsideAngular(() => {
      this.last = performance.now();
      const loop = (now: number) => {
        this.tick(now);
        // The value under a still pointer changes as the simulation runs
        if (this.pointerOver) this.emitHover();
        this.frame = requestAnimationFrame(loop);
      };
      this.frame = requestAnimationFrame(loop);
    });
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.longPress);
    this.resize?.disconnect();
    this.motionQuery?.removeEventListener('change', this.motionChanged);
  }

  private readonly motionChanged = (e: MediaQueryListEvent) => {
    this.service.animator.reduceMotion = e.matches;
  };

  private get reduceMotion(): boolean {
    return this.service.animator.reduceMotion;
  }

  // ------------------------------------------------------------------------------------ View

  /** Fits the circuit in view (eased) */
  fit(animate = true): void {
    if (!this.ctx) return;
    let next = new Camera();
    next.offset = { x: 2 * GRID, y: 2 * GRID };
    const layout = circuitBounds(this.editor.current(), this.editor.doc.library);
    if (layout && this.width > 0) next = fittedCamera(this.width, this.height, layout, (scale) => this.withNotes(layout, scale));
    this.target = next;
    this.fitted = next.copy();
    this.velocity = { x: 0, y: 0 };
    if (!animate || this.reduceMotion) this.camera = next.copy();
  }

  /** The view Fit made, while the user has not moved it since: a resize fits again */
  private fitted: Camera | null = null;

  private stillFitted(): boolean {
    const f = this.fitted;
    const t = this.target;
    return !!f && Math.abs(f.zoom - t.zoom) < 1e-6 && Math.abs(f.offset.x - t.offset.x) < 0.5 && Math.abs(f.offset.y - t.offset.y) < 0.5;
  }

  /** The circuit's bounds with each note as large as it is drawn at this scale */
  private withNotes(layout: Bounds, scale: number): Bounds {
    const bounds = { ...layout };
    for (const c of this.editor.current().components) {
      if (c.kind !== 'text') continue;
      const size = rotatedSize(c, this.editor.specOf(c));
      const note = noteBox(this.ctx!, c.props.text, scale);
      const cx = c.pos.x + size.x / 2;
      const cy = c.pos.y + size.y / 2;
      bounds.x0 = Math.min(bounds.x0, cx - note.w / 2 / scale);
      bounds.x1 = Math.max(bounds.x1, cx + note.w / 2 / scale);
      bounds.y0 = Math.min(bounds.y0, cy - note.h / 2 / scale);
      bounds.y1 = Math.max(bounds.y1, cy + note.h / 2 / scale);
    }
    return bounds;
  }

  /** A picture is drawn: nothing that the pointer, the selection or a movement shows */
  private still = false;

  /** The whole circuit on a canvas of its own; null when it is empty */
  picture(): HTMLCanvasElement | null {
    const layout = circuitBounds(this.editor.current(), this.editor.doc.library);
    if (!layout || !this.ctx) return null;
    const room = (b: Bounds) => ({ w: b.x1 - b.x0 + 3, h: b.y1 - b.y0 + 3 });
    const large = room(this.withNotes(layout, IMAGE_SCALE));
    const scale = Math.min(IMAGE_SCALE, IMAGE_MOST / large.w, IMAGE_MOST / large.h);
    const bounds = this.withNotes(layout, scale);
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(room(bounds).w * scale);
    canvas.height = Math.ceil(room(bounds).h * scale);
    const shown = { ctx: this.ctx, camera: this.camera, width: this.width, height: this.height };
    const camera = new Camera();
    camera.zoom = scale / GRID;
    camera.offset = { x: (1.5 - bounds.x0) * scale, y: (1.5 - bounds.y0) * scale };
    Object.assign(this, { ctx: canvas.getContext('2d'), camera, width: canvas.width, height: canvas.height });
    this.still = true;
    try {
      this.draw(performance.now(), 0);
    } finally {
      this.still = false;
      Object.assign(this, shown);
    }
    return canvas;
  }

  /** The zoom for the button in the corner */
  protected readonly zoomPercent = signal(100);
  private readonly minimapRef = viewChild.required<ElementRef<HTMLCanvasElement>>('minimap');
  private minimap: Camera | null = null;

  zoomTo(zoom: number): void {
    this.zoomBy(zoom / this.target.zoom);
  }

  /** Puts a grid point in the middle of the view, at least at 100% when `close` */
  private centre(world: Vec, close = false): void {
    const next = this.target.copy();
    if (close) next.zoom = Math.max(next.zoom, 1);
    next.offset = { x: this.width / 2 - world.x * next.scale, y: this.height / 2 - world.y * next.scale };
    this.target = next;
    this.velocity = { x: 0, y: 0 };
  }

  /** Selects a part and shows it in the middle */
  goTo(id: number): void {
    const c = this.editor.current().find(id);
    if (!c) return;
    const size = rotatedSize(c, this.editor.specOf(c));
    this.service.act((ed) => {
      ed.cancel();
      ed.selected = new Set([id]);
    });
    this.centre({ x: c.pos.x + size.x / 2, y: c.pos.y + size.y / 2 }, true);
  }

  protected minimapDown(e: PointerEvent): void {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    this.minimapMove(e);
  }

  protected minimapMove(e: PointerEvent): void {
    if (e.buttons === 0 || !this.minimap) return;
    this.centre(this.minimap.toWorld({ x: e.offsetX, y: e.offsetY }));
  }

  private updateCorner(): void {
    const percent = Math.round(this.target.zoom * 100);
    if (percent !== this.zoomPercent()) this.zoomPercent.set(percent);
    const canvas = this.minimapRef().nativeElement;
    const bounds = this.settings.minimap() ? circuitBounds(this.editor.current(), this.editor.doc.library) : null;
    const view = viewOf(this.camera, this.width, this.height);
    const shown = bounds !== null && outOfView(bounds, view);
    canvas.classList.toggle('shown', shown);
    if (!bounds || !shown) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.minimap = minimapCamera(w, h, bounds);
    drawMinimap(ctx, w, h, this.minimap, this.editor, view);
  }

  zoomBy(factor: number): void {
    this.target = zoomedAt(this.target, { x: this.width / 2, y: this.height / 2 }, factor);
  }

  private sizeCanvas(): void {
    const canvas = this.canvasRef().nativeElement;
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    // A panel opened or closed beside the canvas: fit again if the view was fitted, else the
    // circuit stays where it is on the screen
    const fitted = this.stillFitted();
    if (this.width > 0) {
      for (const camera of fitted ? [this.camera] : [this.target, this.camera]) {
        camera.offset.x += this.canvasLeft - rect.left;
      }
    }
    this.canvasLeft = rect.left;
    this.width = rect.width;
    this.height = rect.height;
    if (fitted) this.fit();
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Resizing cleared it after this frame was drawn: without this it blinks while a panel slides
    if (this.ctx && this.width > 0 && this.shownView >= 0) this.draw(performance.now(), 0);
  }

  /** Another circuit is shown: fit it (a chip opened), or go back to the view above (left) */
  private viewChanged(): void {
    this.shownView = this.editor.view;
    const depth = this.editor.editPath.length;
    this.drawnAt.clear();
    this.hovered.clear();
    this.signals.clear();
    if (depth > this.shownDepth) {
      this.parkedCameras.push(this.target.copy());
      this.fit(false);
    } else if (depth < this.shownDepth && this.parkedCameras.length > depth) {
      this.parkedCameras.length = depth + 1;
      this.target = this.parkedCameras.pop()!;
      this.camera = this.target.copy();
    } else {
      this.parkedCameras = [];
      this.fit(false);
    }
    this.shownDepth = depth;
  }

  // ----------------------------------------------------------------------------------- Frames

  private tick(now: number): void {
    const dt = Math.min(now - this.last, 100);
    this.last = now;
    if (this.width === 0) return;
    if (this.editor.view !== this.shownView) this.viewChanged();
    const start = performance.now();
    this.service.update(dt / 1000, now);
    const simulated = performance.now();
    this.moveCamera(dt);
    this.draw(now, dt);
    this.updateCorner();
    // Visible in the browser's performance tools
    performance.measure('logicsim:simulate', { start, end: simulated });
    performance.measure('logicsim:draw', { start: simulated });
    if (performance.getEntriesByType('measure').length > 600) performance.clearMeasures();
  }

  private moveCamera(dt: number): void {
    if (this.panning === null && (this.velocity.x !== 0 || this.velocity.y !== 0)) {
      this.target.offset.x += this.velocity.x * dt;
      this.target.offset.y += this.velocity.y * dt;
      const decay = Math.exp(-dt / INERTIA_MS);
      this.velocity = { x: this.velocity.x * decay, y: this.velocity.y * decay };
      if (Math.hypot(this.velocity.x, this.velocity.y) < 0.01) this.velocity = { x: 0, y: 0 };
    }
    const k = this.reduceMotion ? 1 : approach(dt, CAMERA_MS);
    this.camera.zoom += (this.target.zoom - this.camera.zoom) * k;
    this.camera.offset.x += (this.target.offset.x - this.camera.offset.x) * k;
    this.camera.offset.y += (this.target.offset.y - this.camera.offset.y) * k;
  }

  /** Where a part is drawn this frame: it slides towards its place */
  private slide(c: Part, dt: number): Vec {
    if (this.still) return c.pos;
    const at = this.drawnAt.get(c.id);
    if (!at || this.reduceMotion) {
      this.drawnAt.set(c.id, { ...c.pos });
      return c.pos;
    }
    const k = approach(dt, SLIDE_MS);
    at.x += (c.pos.x - at.x) * k;
    at.y += (c.pos.y - at.y) * k;
    if (Math.abs(at.x - c.pos.x) < 0.01 && Math.abs(at.y - c.pos.y) < 0.01) {
      at.x = c.pos.x;
      at.y = c.pos.y;
    }
    return at;
  }

  private moveLight(dt: number): void {
    const on = this.pointerOver ? 1 : 0;
    if (this.light.strength === 0) this.light.at = { ...this.pointerAt }; // it appears where the pointer is
    const k = this.reduceMotion ? 1 : approach(dt, FOLLOW_MS);
    this.light.at.x += (this.pointerAt.x - this.light.at.x) * k;
    this.light.at.y += (this.pointerAt.y - this.light.at.y) * k;
    this.light.strength += (on - this.light.strength) * (this.reduceMotion ? 1 : approach(dt, LIGHT_MS));
    if (on === 0 && this.light.strength < 0.01) this.light.strength = 0;
    const target = this.pointerOver && this.panning === null && this.pointers.size <= 1 ? this.editor.hoverTarget() : null;
    this.hovered.step(target && `${target.kind} ${target.id}`, dt, this.reduceMotion);
    const net = this.pointerOver && this.panning === null && this.pointers.size <= 1 ? this.editor.hoverNet() : -1;
    this.signals.step(net >= 0 ? String(net) : null, dt, this.reduceMotion);
  }

  private draw(now: number, dt: number): void {
    const ctx = this.ctx!;
    const camera = this.camera;
    const editor = this.editor;
    const circuit = editor.current();
    const animator = this.service.animator;
    if (!this.still) this.moveLight(dt);
    drawGrid(ctx, camera, this.width, this.height, this.still ? undefined : { ...this.light, now: this.reduceMotion ? null : now });

    // Where every part is drawn, and the offset of each from its place (wires follow)
    const drawn = new Map<number, { part: Part; spec: ComponentSpec; dx: number; dy: number }>();
    for (const c of circuit.components) {
      const at = this.slide(c, dt);
      drawn.set(c.id, { part: at === c.pos ? c : { ...c, pos: { x: at.x, y: at.y } }, spec: editor.specOf(c), dx: at.x - c.pos.x, dy: at.y - c.pos.y });
    }
    const pinAt = (id: number, pin: number): Vec | null => {
      const d = drawn.get(id);
      const p = d?.spec.pins[pin];
      return d && p ? localToWorld(d.part, d.spec, p.x, p.y) : null;
    };
    const pathOf = (w: Wire): Point[] => {
      const a = drawn.get(w.from.component);
      const b = drawn.get(w.to.component);
      if (!a || !b || (a.dx === 0 && a.dy === 0 && b.dx === 0 && b.dy === 0)) return editor.wirePath(w);
      const from = pinAt(w.from.component, w.from.pin);
      const to = pinAt(w.to.component, w.to.pin);
      if (!from || !to) return [];
      // Bends move with the parts when both ends moved together
      const together = Math.abs(a.dx - b.dx) < 0.01 && Math.abs(a.dy - b.dy) < 0.01;
      const bends = w.bends.map((p) => (together ? { x: p.x + a.dx, y: p.y + a.dy } : p));
      return wirePath(from, to, bends);
    };

    // Tunnels of the signal under the pointer light up with its wires
    const signalOf = (net: number) => (net >= 0 && !this.still ? 0.8 * this.signals.level(String(net)) : 0);
    const lookOf = (id: number, tunnel = false) => ({
      selected: !this.still && editor.selected.has(id),
      error: editor.errorComponents.has(id),
      hover: this.still ? 0 : Math.max(this.hovered.level(`part ${id}`), tunnel ? signalOf(editor.compiled.net(id, 0)) : 0),
    });
    // Notes are cards under the circuit: they never cover a wire or part
    for (const { part, spec } of drawn.values()) {
      if (part.kind === 'text') drawComponent(ctx, camera, part, spec, lookOf(part.id), editor.doc.library);
    }

    // Wires of different signals on top of each other: an orange halo under them
    if (editor.mode !== 'moving') {
      for (const s of editor.overlaps) {
        strokePath(ctx, [camera.toScreen(s.a), camera.toScreen(s.b)], css(COLORS.warning, 0.85), Math.max(2, 0.55 * camera.scale));
      }
    }

    circuit.wires.forEach((w, i) => {
      const path = pathOf(w);
      if (path.length < 2) return;
      const net = editor.compiled.net(w.from.component, w.from.pin);
      const value = editor.pinValue(w.from.component, w.from.pin);
      const hover = this.still ? 0 : Math.max(this.hovered.level(`wire ${i}`), signalOf(net));
      const selected = !this.still && i === editor.selectedWire;
      const width = Math.max(1, (value.width > 1 ? 0.2 : 0.11) * camera.scale) * (1 + 0.4 * hover);
      let screen = path.map((p) => camera.toScreen(p));
      // A new wire grows from its source
      const born = this.service.grown.get(w);
      if (born !== undefined && !this.reduceMotion) {
        const t = (now - born) / GROW_MS;
        if (t < 1) screen = cutPath(path, easeOut(t) * pathLength(path)).done.map((p) => camera.toScreen(p));
      }
      if (selected) {
        strokePath(ctx, screen, css(COLORS.selected, 0.22), width + Math.max(9, 0.6 * camera.scale));
        strokePath(ctx, screen, css(COLORS.selected), width + Math.max(3, 0.18 * camera.scale));
      } else if (hover > 0) {
        strokePath(ctx, screen, css(mix(valueColor(value), COLORS.lit, 0.5), 0.35 * hover), width + Math.max(6, 0.4 * camera.scale));
      }
      const running = net >= 0 && !this.still ? animator.pulse(net, now) : null;
      if (!running) {
        const clash = net >= 0 && editor.sim.conflict(net) !== 0;
        strokePath(ctx, screen, css(mix(clash ? COLORS.error : valueColor(value), COLORS.lit, 0.35 * hover)), width);
        return;
      }
      // A pulse: the old colour, the new one running along from the source, a bright head
      strokePath(ctx, screen, css(running.pulse.from), width);
      const { head, done } = cutPath(path, running.progress * pathLength(path));
      strokePath(ctx, done.map((p) => camera.toScreen(p)), css(running.pulse.to), width);
      const s = camera.toScreen(head);
      ctx.save();
      ctx.shadowColor = css(running.pulse.to, 0.9);
      ctx.shadowBlur = camera.scale * 0.8;
      ctx.beginPath();
      ctx.arc(s.x, s.y, Math.max(2, camera.scale * 0.2), 0, Math.PI * 2);
      ctx.fillStyle = css(COLORS.lit, 0.85);
      ctx.fill();
      ctx.restore();
    });

    if (editor.mode !== 'moving') {
      for (const dot of editor.junctions) {
        const v = editor.pinValue(dot.source.component, dot.source.pin);
        const s = camera.toScreen(dot.at);
        ctx.beginPath();
        ctx.arc(s.x, s.y, camera.scale * (v.width > 1 ? 0.22 : 0.17), 0, Math.PI * 2);
        ctx.fillStyle = css(valueColor(v));
        ctx.fill();
      }
    }

    // Parts, with their glow and fading levels
    for (const { part, spec } of drawn.values()) {
      const id = part.id;
      if (part.kind === 'text') continue;
      let level: number | undefined;
      if (part.kind === 'led') level = animator.level(id, editor.pinValue(id, 0).isOne ? 1 : 0, dt);
      else if (part.kind === 'switch') level = animator.level(id, part.props.value & 1, dt);
      drawComponent(ctx, camera, part, spec, {
        ...lookOf(id, part.kind === 'tunnel'),
        pinValue: (pin) => editor.pinValue(id, pin),
        glow: this.still ? undefined : animator.glow(id, now),
        level,
      }, editor.doc.library);
    }

    if (this.still) return;

    // What the gesture in progress shows
    const preview = editor.wirePreview();
    if (preview) strokePath(ctx, preview.map((p) => camera.toScreen(p)), css(COLORS.selected, 0.75), Math.max(1, 0.09 * camera.scale));
    const ghost = editor.ghost();
    if (ghost) {
      ghost.pos = this.slide({ ...ghost, id: 0 }, dt) as Point;
      drawComponent(ctx, camera, ghost, editor.specOf(ghost), { ghost: true }, editor.doc.library);
    } else {
      this.drawnAt.delete(0);
    }
    if (editor.mode === 'selecting' && this.editing !== null) {
      const a = camera.toScreen(editor.pressWorld);
      const b = camera.toScreen(editor.mouse);
      ctx.fillStyle = css(COLORS.selected, 0.1);
      ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
      ctx.strokeStyle = css(COLORS.selected, 0.65);
      ctx.lineWidth = 1;
      ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    }
    const ring = this.pointers.size <= 1 ? editor.hoverPin() : null;
    if (ring) {
      const s = camera.toScreen(ring);
      ctx.beginPath();
      ctx.arc(s.x, s.y, camera.scale * 0.3, 0, Math.PI * 2);
      ctx.fillStyle = css(COLORS.selected, 0.25);
      ctx.fill();
      ctx.strokeStyle = css(COLORS.selected);
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (editor.editPath.length > 0) {
      // Inside a chip: a frame around the canvas
      ctx.strokeStyle = css(COLORS.spotlight, 0.7);
      ctx.lineWidth = 3;
      ctx.strokeRect(1.5, 1.5, this.width - 3, this.height - 3);
    }
    const canvas = this.canvasRef().nativeElement;
    canvas.classList.toggle('placing', editor.mode === 'placing');
    canvas.classList.toggle('hot', this.pointerOver && editor.hoverTarget() !== null);
    canvas.classList.toggle('wiring', editor.mode === 'wiring');
  }

  // --------------------------------------------------------------------------- Text in place

  private fieldFor(id: number): TextField | null {
    const c = this.editor.current().find(id);
    if (!c) return null;
    const size = rotatedSize(c, this.editor.specOf(c));
    const inside = c.kind === 'text' || c.kind === 'tunnel';
    const pixels = Math.max(13, (c.kind === 'text' ? 0.7 : 0.55) * this.camera.scale);
    const at = this.camera.toScreen({ x: c.pos.x + size.x / 2, y: inside ? c.pos.y + size.y / 2 : c.pos.y });
    const text = this.editor.textOf(id);
    return { id, x: at.x, y: inside ? at.y : at.y - pixels, pixels, text, note: c.kind === 'text', ...fieldSize(text) };
  }

  protected resizeText(field: HTMLTextAreaElement): void {
    const { rows, cols } = fieldSize(field.value);
    field.rows = rows;
    field.cols = cols;
    this.keepInside(field);
  }

  /** Centred on its part, but not past the canvas's edges */
  private keepInside(field: HTMLElement): void {
    const box = untracked(this.editingBox);
    if (!box) return;
    const within = (at: number, size: number, all: number) => Math.max(size / 2 + 4, Math.min(at, all - size / 2 - 4));
    field.style.left = `${within(box.x, field.offsetWidth, this.width)}px`;
    field.style.top = `${within(box.y, field.offsetHeight, this.height)}px`;
  }

  protected textKey(e: KeyboardEvent, text: string): void {
    e.stopPropagation();
    // Enter starts a new line in a note
    const done = e.key === 'Enter' && !e.shiftKey && (!this.editingBox()?.note || e.ctrlKey || e.metaKey);
    if (done) this.finishText(text);
    else if (e.key === 'Escape') this.finishText(null);
    else return;
    e.preventDefault();
    this.canvasRef().nativeElement.focus({ preventScroll: true });
  }

  /** Closes the field; null leaves the text as it was */
  protected finishText(text: string | null): void {
    const field = this.editingBox();
    if (!field) return;
    this.editingBox.set(null);
    this.service.editingText.set(-1);
    if (text === null || text === field.text) return;
    this.service.act((ed) => ed.setText(field.id, field.note ? text : text.replace(/\s+/g, ' ').trim()));
  }

  /** The grid point at a place on the canvas */
  worldAt(at: Vec): Vec {
    return this.camera.toWorld(at);
  }

  private openMenu(at: Vec): void {
    const world = this.world(at);
    this.service.act((ed) => ed.secondaryClick(world));
    const target = this.editor.contextTarget;
    if (target) this.service.contextMenu.set({ ...at, target });
  }

  // ---------------------------------------------------------------------------------- Input

  private point(e: PointerEvent | WheelEvent | MouseEvent): Vec {
    const rect = this.canvasRef().nativeElement.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private world(at: Vec): Vec {
    return this.camera.toWorld(at);
  }

  pointerDown(e: PointerEvent): void {
    this.service.contextMenu.set(null);
    clearTimeout(this.longPress);
    const at = this.point(e);
    const canvas = this.canvasRef().nativeElement;
    canvas.setPointerCapture(e.pointerId);
    canvas.focus({ preventScroll: true });
    this.pointers.set(e.pointerId, at);
    this.velocity = { x: 0, y: 0 };
    if (this.pointers.size === 2) {
      // A second finger: pinch to zoom; the gesture of the first one ends
      if (this.editing !== null) {
        this.service.act((ed) => ed.endGesture(false));
        this.editing = null;
      }
      const [a, b] = [...this.pointers.values()];
      this.pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
      this.panning = null;
      return;
    }
    if (this.pointers.size > 2) return;
    this.downAt = at;
    this.dragged = false;
    const world = this.world(at);
    const mode = this.editor.mode;
    if (e.pointerType === 'touch' && mode !== 'placing' && mode !== 'wiring') {
      this.longPress = setTimeout(() => {
        if (this.dragged || this.pointers.size !== 1) return;
        this.service.act((ed) => ed.endGesture(true));
        this.editing = this.panning = null;
        this.openMenu(at);
      }, LONG_PRESS_MS);
    }
    const touchOnEmpty = e.pointerType === 'touch' && mode !== 'placing' && mode !== 'wiring' && this.editor.emptyAt(world);
    if (e.button === 1 || e.button === 2 || touchOnEmpty) {
      this.panning = e.pointerId;
      this.panButton = e.button;
      this.lastMove = performance.now();
      canvas.classList.add('panning');
      return;
    }
    if (e.button !== 0) return;
    this.editing = e.pointerId;
    this.service.act((ed) => ed.pointerDown(world, e.shiftKey));
  }

  pointerMove(e: PointerEvent): void {
    const at = this.point(e);
    const previous = this.pointers.get(e.pointerId);
    this.pointerAt = at;
    this.pointerOver = true;
    if (previous) this.pointers.set(e.pointerId, at);
    if (Math.hypot(at.x - this.downAt.x, at.y - this.downAt.y) > DRAG_PIXELS) this.dragged = true;

    if (this.pointers.size === 2 && previous) {
      const [a, b] = [...this.pointers.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinchDistance > 0) {
        const centre = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const middleBefore = { x: centre.x - (at.x - previous.x) / 2, y: centre.y - (at.y - previous.y) / 2 };
        this.target = zoomedAt(this.target, centre, distance / this.pinchDistance);
        this.target.offset.x += centre.x - middleBefore.x;
        this.target.offset.y += centre.y - middleBefore.y;
        this.camera = this.target.copy();
      }
      this.pinchDistance = distance;
      return;
    }
    if (this.panning === e.pointerId && previous) {
      const dx = at.x - previous.x;
      const dy = at.y - previous.y;
      const now = performance.now();
      const elapsed = Math.max(now - this.lastMove, 1);
      this.lastMove = now;
      this.velocity = { x: dx / elapsed, y: dy / elapsed };
      for (const camera of [this.target, this.camera]) {
        camera.offset.x += dx;
        camera.offset.y += dy;
      }
      return;
    }
    const world = this.world(at);
    if (this.editing === e.pointerId) {
      const before = this.editor.mode;
      this.editor.pointerMove(world, this.dragged);
      if (this.editor.mode !== before || before === 'moving') this.service.changed();
    } else if (this.pointers.size === 0) {
      this.editor.pointerMove(world, false); // hovering: the ghost, wire preview and pin ring follow
    }
    this.emitHover();
  }

  /** The status bar's text about what is under the pointer (sent when it changes) */
  private emitHover(): void {
    const text = this.editor.hoverText();
    if (text === this.hoverShown) return;
    this.hoverShown = text;
    this.hover.emit(text);
  }

  pointerUp(e: PointerEvent): void {
    const at = this.point(e);
    this.pointers.delete(e.pointerId);
    clearTimeout(this.longPress);
    if (this.pointers.size < 2) this.pinchDistance = 0;
    if (this.panning === e.pointerId) {
      this.panning = null;
      this.canvasRef().nativeElement.classList.remove('panning');
      // Only a recent movement flings the view
      if (performance.now() - this.lastMove > 80) this.velocity = { x: 0, y: 0 };
      if (!this.dragged && this.panButton === 2) this.openMenu(at);
      if (!this.dragged && e.pointerType === 'touch') this.service.act((ed) => ed.cancel()); // a tap on empty space
      return;
    }
    if (this.editing === e.pointerId) {
      this.editing = null;
      const world = this.world(at);
      this.service.act((ed) => ed.pointerUp(world, this.dragged));
    }
  }

  leave(): void {
    if (this.pointers.size > 0) return;
    this.pointerOver = false;
    this.hoverShown = '';
    this.hover.emit('');
  }

  doubleClick(e: MouseEvent): void {
    const world = this.world(this.point(e));
    const id = this.service.act((ed) => ed.doubleClick(world));
    if (id >= 0) this.service.editingText.set(id);
  }

  wheel(e: WheelEvent): void {
    e.preventDefault();
    this.service.contextMenu.set(null);
    if (this.editingBox()) this.canvasRef().nativeElement.focus({ preventScroll: true }); // its text is kept
    if (e.ctrlKey || Math.abs(e.deltaX) < 1 || e.deltaMode !== 0) {
      // A mouse wheel or a pinch on a touchpad: zoom around the pointer
      this.target = zoomedAt(this.target, this.point(e), Math.pow(1.0015, -e.deltaY * (e.deltaMode === 1 ? 20 : 1)));
    } else {
      // Two fingers on a touchpad: pan
      this.target.offset.x -= e.deltaX;
      this.target.offset.y -= e.deltaY;
    }
  }
}
