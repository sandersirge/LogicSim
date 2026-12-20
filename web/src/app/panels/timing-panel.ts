// View > Timing diagram: a panel under the canvas with the chosen signals over time. One-bit
// signals are high/low lines (unknown shaded, a one-tick glitch still a visible spike), buses are
// boxes with their value in hex. It follows the simulation while it runs; the wheel zooms, a drag
// scrolls, clicks set two marks to measure the time between them. A port of gui/timing_panel.cpp.
import {
  AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, effect, inject, signal, viewChild,
} from '@angular/core';

import { EditorService } from '../editor/editor.service';
import { COLORS, FONT, css } from '../canvas/painter';
import { timingCsv, timingLabel } from '../engine/timing';
import { Value } from '../engine/value';

const ROW_HEIGHT = 30;
const AXIS_HEIGHT = 20;
const MIN_TICKS_PER_PIXEL = 1 / 64;
const MAX_TICKS_PER_PIXEL = 1e6;

/** A step for the time axis: 1, 2 or 5 times a power of ten, at least minTicks */
function niceStep(minTicks: number): number {
  const power = Math.pow(10, Math.floor(Math.log10(Math.max(minTicks, 1))));
  for (const f of [1, 2, 5, 10]) if (f * power >= minTicks) return Math.max(1, f * power);
  return 10 * power;
}

@Component({
  selector: 'app-timing-panel',
  template: `
    <div class="bar">
      <strong>Timing diagram</strong>
      <label class="choice" title="Keep the newest ticks in view while the simulation runs">
        <input type="checkbox" [checked]="follow()" (change)="follow.set(!follow()); draw()" /> Follow</label>
      <button type="button" (click)="zoom(1 / 1.5)">Zoom in</button>
      <button type="button" (click)="zoom(1.5)">Zoom out</button>
      <button type="button" (click)="clear()" title="Forget what was recorded so far (Reset does too)">Clear</button>
      <button type="button" (click)="copy()" title="Every tick at which a signal changed, with the value of each">Copy as CSV</button>
      <span class="muted" aria-live="polite">{{ copied() }}</span>
      <span class="marks muted" aria-live="polite">{{ marksText() }}</span>
      <button type="button" class="close" (click)="service.timingOpen.set(false)" aria-label="Close the timing diagram" title="Close">✕</button>
    </div>
    @if (inChip()) {
      <p class="muted empty">The timing diagram shows the main circuit's signals: go back to it to see them.</p>
    } @else if (rows().length === 0) {
      <p class="muted empty">Right-click a wire or a pin and choose <em>Show in timing diagram</em>, or select a part and
        press <em>Show in timing diagram</em> in its properties. The signals are drawn here over time.</p>
    }
    <div class="body" [hidden]="inChip() || rows().length === 0">
      <ol class="names" aria-label="Signals">
        @for (r of rows(); track $index; let i = $index; let first = $first; let last = $last) {
          <li>
            @if (renaming() === i) {
              <input #rename type="text" aria-label="Signal name" [value]="r" (keydown.enter)="rename.blur()"
                     (keydown.escape)="renaming.set(-1)" (blur)="renamed(i, rename.value)" />
            } @else {
              <span class="name" (dblclick)="startRename(i)" title="Double-click to rename">{{ r }}</span>
              <span class="row-buttons">
                <button type="button" (click)="startRename(i)" [attr.aria-label]="'Rename ' + r" title="Rename">✎</button>
                <button type="button" (click)="move(i, -1)" [disabled]="first" [attr.aria-label]="'Move ' + r + ' up'" title="Move up">↑</button>
                <button type="button" (click)="move(i, 1)" [disabled]="last" [attr.aria-label]="'Move ' + r + ' down'" title="Move down">↓</button>
                <button type="button" (click)="remove(i)" [attr.aria-label]="'Remove ' + r" title="Remove">✕</button>
              </span>
            }
          </li>
        }
      </ol>
      <div class="waves" #waves>
        <canvas #canvas aria-label="Signals over time" (pointerdown)="down($event)" (pointermove)="moved($event)"
                (pointerup)="up($event)" (pointercancel)="up($event)" (pointerleave)="left()" (wheel)="wheel($event)"></canvas>
        @if (cursor(); as c) {
          <div class="cursor-values" role="status" [style.left.px]="c.x" [style.top.px]="c.y">
            @for (line of c.lines; track $index) {
              <div>{{ line }}</div>
            }
          </div>
        }
      </div>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; background: var(--panel); border-top: 1px solid var(--line); min-height: 0; }
    .bar { display: flex; align-items: center; gap: 8px; padding: 6px 10px; flex-wrap: wrap; }
    .bar .marks { flex: 1; text-align: right; }
    .bar .close { padding: 2px 8px; }
    .empty { padding: 4px 12px; margin: 0; }
    .body { display: flex; flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; }
    .body[hidden] { display: none; }
    .names { list-style: none; margin: 0; padding: ${AXIS_HEIGHT}px 0 0; width: 170px; flex: none; }
    .names li { height: ${ROW_HEIGHT}px; display: flex; align-items: center; gap: 2px; padding: 0 6px 0 10px; }
    .names .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: default; }
    .names input { width: 100%; }
    .row-buttons { display: flex; opacity: 0; transition: opacity 120ms; }
    .names li:hover .row-buttons, .names li:focus-within .row-buttons { opacity: 1; }
    .row-buttons button { padding: 0 5px; min-width: 0; font-size: 12px; line-height: 20px; }
    .waves { position: relative; flex: 1; min-width: 0; }
    canvas { display: block; width: 100%; cursor: crosshair; touch-action: none; }
    .cursor-values { position: absolute; pointer-events: none; background: var(--field); border: 1px solid var(--line);
      padding: 4px 8px; border-radius: 4px; font: 12px ui-monospace, monospace; white-space: pre; z-index: 1; }
    @media (hover: none) { .row-buttons { opacity: 1; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TimingPanel implements AfterViewInit, OnDestroy {
  readonly service = inject(EditorService);
  private readonly editor = this.service.editor;
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly wavesRef = viewChild.required<ElementRef<HTMLElement>>('waves');

  readonly follow = signal(true);
  readonly renaming = signal(-1);
  readonly copied = signal('');
  readonly marks = signal<number[]>([]);
  readonly cursor = signal<{ x: number; y: number; lines: string[] } | null>(null);

  readonly inChip = computed(() => {
    this.service.changes();
    return this.editor.editPath.length > 0;
  });
  readonly rows = computed(() => {
    this.service.changes();
    return this.editor.timingSignals.map((_, i) => this.editor.signalName(i));
  });
  readonly marksText = computed(() => {
    const m = this.marks();
    if (m.length === 2) return `Marks at ${m[0]} and ${m[1]}: ${Math.abs(m[1] - m[0])} ticks apart`;
    if (m.length === 1) return `Mark at ${m[0]}: click again for a second mark`;
    return 'Click: marks · wheel: zoom · drag: scroll';
  });

  private ticksPerPixel = 0.25;
  private end = 0; // the tick at the right edge (when not following)
  private width = 0;
  private resize?: ResizeObserver;
  private drag: { id: number; x: number; moved: boolean } | null = null;
  private pointerX: number | null = null;

  constructor() {
    effect(() => {
      this.service.frame();
      this.service.changes();
      this.marks();
      this.draw();
    });
  }

  ngAfterViewInit(): void {
    if (typeof ResizeObserver === 'undefined') return;
    this.resize = new ResizeObserver(() => this.draw());
    this.resize.observe(this.wavesRef().nativeElement);
  }

  ngOnDestroy(): void {
    this.resize?.disconnect();
  }

  // ------------------------------------------------------------------------------------ Commands

  zoom(factor: number): void {
    this.ticksPerPixel = Math.min(MAX_TICKS_PER_PIXEL, Math.max(MIN_TICKS_PER_PIXEL, this.ticksPerPixel * factor));
    this.draw();
  }

  clear(): void {
    this.service.act((e) => e.clearHistories());
    this.marks.set([]);
  }

  async copy(): Promise<void> {
    const e = this.editor;
    const tracks = e.timingSignals.map((_, i) => ({ name: e.signalName(i), width: e.signalWidth(i), history: e.signalHistory(i) }));
    try {
      await navigator.clipboard.writeText(timingCsv(tracks, e.sim.now()));
      this.copied.set('Copied');
    } catch {
      this.copied.set('The browser did not allow copying');
    }
  }

  startRename(i: number): void {
    this.renaming.set(i);
    queueMicrotask(() => {
      const input = document.querySelector<HTMLInputElement>('app-timing-panel .names input');
      input?.focus();
      input?.select();
    });
  }

  renamed(i: number, name: string): void {
    if (this.renaming() !== i) return;
    this.renaming.set(-1);
    this.service.act((e) => e.renameSignal(i, name.trim() === e.signalName(i) ? e.timingSignals[i].name : name.trim()));
  }

  move(i: number, by: number): void {
    this.service.act((e) => e.moveSignal(i, by));
  }

  remove(i: number): void {
    this.service.act((e) => e.removeSignal(i));
  }

  // ------------------------------------------------------------------------------------- Pointer

  private left0(): number {
    return this.end - this.width * this.ticksPerPixel;
  }

  private tickAt(x: number): number {
    return Math.max(0, Math.round(this.left0() + x * this.ticksPerPixel));
  }

  private localX(e: PointerEvent | WheelEvent): number {
    return e.clientX - this.canvasRef().nativeElement.getBoundingClientRect().left;
  }

  down(e: PointerEvent): void {
    this.canvasRef().nativeElement.setPointerCapture?.(e.pointerId);
    this.drag = { id: e.pointerId, x: e.clientX, moved: false };
  }

  moved(e: PointerEvent): void {
    this.pointerX = this.localX(e);
    if (this.drag && this.drag.id === e.pointerId) {
      const dx = e.clientX - this.drag.x;
      if (this.drag.moved || Math.abs(dx) > 3) {
        this.drag.moved = true;
        this.drag.x = e.clientX;
        this.follow.set(false);
        this.end = Math.max(this.width * this.ticksPerPixel * 0.25, this.end - dx * this.ticksPerPixel);
      }
    }
    this.draw();
  }

  up(e: PointerEvent): void {
    if (!this.drag || this.drag.id !== e.pointerId) return;
    const clicked = !this.drag.moved;
    this.drag = null;
    if (!clicked) return;
    if (e.button === 2) {
      this.marks.set([]);
      return;
    }
    const tick = this.tickAt(this.localX(e));
    const m = this.marks();
    this.marks.set(m.length === 1 ? [m[0], tick] : [tick]);
  }

  left(): void {
    this.pointerX = null;
    this.cursor.set(null);
    this.draw();
  }

  wheel(e: WheelEvent): void {
    e.preventDefault();
    const x = this.localX(e);
    const at = this.left0() + x * this.ticksPerPixel;
    this.zoom(e.deltaY < 0 ? 1 / 1.25 : 1.25);
    this.end = at + (this.width - x) * this.ticksPerPixel;
    this.follow.set(this.end >= this.editor.sim.now());
    this.draw();
  }

  // ------------------------------------------------------------------------------------- Drawing

  draw(): void {
    const canvas = this.canvasRef?.()?.nativeElement;
    const e = this.editor;
    if (!canvas || typeof canvas.getContext !== 'function') return;
    const count = e.editPath.length > 0 ? 0 : e.timingSignals.length;
    const cssWidth = this.wavesRef().nativeElement.clientWidth;
    const cssHeight = AXIS_HEIGHT + ROW_HEIGHT * count;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(cssWidth * ratio) || canvas.height !== Math.round(cssHeight * ratio)) {
      canvas.width = Math.round(cssWidth * ratio);
      canvas.height = Math.round(cssHeight * ratio);
      canvas.style.height = `${cssHeight}px`;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    this.width = cssWidth;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);
    if (count === 0 || cssWidth === 0) return;

    const now = e.sim.now();
    const span = cssWidth * this.ticksPerPixel;
    if (this.follow()) this.end = Math.max(now, span);
    const left = this.end - span;
    const xOf = (tick: number) => (tick - left) / this.ticksPerPixel;

    // Time axis and grid
    ctx.font = `11px ${FONT}`;
    ctx.textBaseline = 'top';
    const step = niceStep(70 * this.ticksPerPixel);
    for (let t = Math.max(0, Math.ceil(left / step) * step); t <= this.end; t += step) {
      const x = Math.round(xOf(t)) + 0.5;
      ctx.strokeStyle = 'rgba(255,255,255,0.09)';
      ctx.beginPath();
      ctx.moveTo(x, AXIS_HEIGHT - 4);
      ctx.lineTo(x, cssHeight);
      ctx.stroke();
      ctx.fillStyle = css(COLORS.muted);
      ctx.fillText(String(t), x + 3, 3);
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.beginPath();
    ctx.moveTo(xOf(now), 0);
    ctx.lineTo(xOf(now), cssHeight);
    ctx.stroke();

    ctx.textBaseline = 'middle';
    for (let i = 0; i < count; i++) {
      const top = AXIS_HEIGHT + ROW_HEIGHT * i + 6;
      const bottom = top + ROW_HEIGHT - 12;
      const mid = (top + bottom) / 2;
      const h = e.signalHistory(i);
      const width = e.signalWidth(i);
      if (!h || h.changes.length === 0) {
        ctx.fillStyle = css(COLORS.muted);
        ctx.fillText('not connected', 6, mid);
        continue;
      }
      const changes = h.changes;
      // The first change in view
      let lo = 0;
      let hi = changes.length;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (changes[m].tick <= Math.max(0, left)) lo = m + 1;
        else hi = m;
      }
      let previousY = -1;
      for (let k = Math.max(0, lo - 1); k < changes.length; k++) {
        const from = changes[k].tick;
        const to = k + 1 < changes.length ? changes[k + 1].tick : now;
        if (from > this.end) break;
        if (to < left) continue;
        const x0 = Math.max(xOf(from), -2);
        const x1 = Math.max(Math.min(xOf(to), cssWidth + 2), x0 + 1); // a one-tick glitch stays visible
        const v = changes[k].value;
        if (width === 1) {
          if (!v.fullyKnown) {
            ctx.fillStyle = css(COLORS.unknown, 0.25);
            ctx.fillRect(x0, top, x1 - x0, bottom - top);
            this.line(ctx, x0, mid, x1, mid, css(COLORS.unknown), 1.5);
            previousY = mid;
          } else {
            const y = v.bits ? top : bottom;
            const color = css(v.bits ? COLORS.one : COLORS.zero);
            if (previousY >= 0 && previousY !== y) this.line(ctx, x0, previousY, x0, y, color, 1.5);
            this.line(ctx, x0, y, x1, y, color, 2);
            previousY = y;
          }
        } else {
          // A bus: a box with slanted ends and its value in hex
          const slant = Math.min(4, (x1 - x0) / 2);
          ctx.beginPath();
          ctx.moveTo(x0, mid);
          ctx.lineTo(x0 + slant, top);
          ctx.lineTo(x1 - slant, top);
          ctx.lineTo(x1, mid);
          ctx.lineTo(x1 - slant, bottom);
          ctx.lineTo(x0 + slant, bottom);
          ctx.closePath();
          if (!v.fullyKnown) {
            ctx.fillStyle = css(COLORS.unknown, 0.25);
            ctx.fill();
          }
          ctx.strokeStyle = v.fullyKnown ? css(COLORS.spotlight) : css(COLORS.unknown);
          ctx.lineWidth = 1.5;
          ctx.stroke();
          const label = timingLabel(v);
          const visible0 = Math.max(x0, 0);
          const visible1 = Math.min(x1, cssWidth);
          const textWidth = ctx.measureText(label).width;
          if (visible1 - visible0 > textWidth + 10) {
            ctx.fillStyle = css(COLORS.text);
            ctx.fillText(label, (visible0 + visible1 - textWidth) / 2, mid);
          }
        }
      }
    }

    // Marks and the cursor with every value at its tick
    for (const mark of this.marks()) this.line(ctx, xOf(mark), 0, xOf(mark), cssHeight, 'rgba(246,170,60,0.9)', 1.5);
    if (this.pointerX !== null && !this.drag?.moved) {
      const tick = this.tickAt(this.pointerX);
      this.line(ctx, xOf(tick), 0, xOf(tick), cssHeight, 'rgba(255,255,255,0.45)', 1);
      const lines = [`Tick ${tick}`];
      for (let i = 0; i < count; i++) {
        const h = e.signalHistory(i);
        const v = h && tick <= now ? h.at(tick, e.signalWidth(i)) : Value.x(e.signalWidth(i));
        lines.push(`${e.signalName(i)}: ${timingLabel(v)}`);
      }
      const m = this.marks();
      if (m.length > 0) lines.push(`${tick - m[0]} ticks from the mark`);
      const flip = this.pointerX > cssWidth - 160;
      const next = { x: flip ? this.pointerX - 150 : this.pointerX + 12, y: AXIS_HEIGHT, lines };
      const shown = this.cursor();
      if (!shown || shown.x !== next.x || shown.lines.join() !== lines.join()) this.cursor.set(next);
    }
  }

  private line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, width: number): void {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
}
