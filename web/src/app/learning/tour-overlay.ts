// The tour's callout and the glow around the part of the window it is about. Parts of the window
// are found by their data-tour attribute.
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { EditorService } from '../editor/editor.service';
import { LearningService } from './learning.service';
import { TOUR_STEPS } from './tour';

const WIDTH = 340;
const GAP = 14;

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

@Component({
  selector: 'app-tour-overlay',
  template: `
    @if (view(); as v) {
      @if (v.glow) {
        <div class="glow" [style.left.px]="v.glow.left - 4" [style.top.px]="v.glow.top - 4"
             [style.width.px]="v.glow.width + 8" [style.height.px]="v.glow.height + 8"></div>
      }
      <section class="callout" role="dialog" aria-labelledby="tour-title" [class.center]="!v.glow"
               [style.left.px]="v.left" [style.top.px]="v.top">
        <div class="count">TOUR {{ v.step + 1 }} / {{ v.count }}</div>
        @for (key of [v.step]; track key) {
          <div class="body">
            <h2 id="tour-title">{{ v.title }}</h2>
            <p>{{ v.text }}</p>
            @if (v.waits) {
              <p class="muted">Do it, and the tour goes on by itself.</p>
            }
          </div>
        }
        <div class="buttons">
          @if (v.step > 0) {
            <button type="button" (click)="learning.tourBack()">Back</button>
          }
          <button type="button" class="primary" (click)="learning.tourNext()">{{ v.last ? 'Done' : v.waits ? 'Skip this step' : 'Next' }}</button>
          @if (v.last) {
            <button type="button" class="go" (click)="openCourse()">Open the course</button>
          } @else {
            <span class="spacer"></span>
            <button type="button" class="link" (click)="learning.tourStop()">End the tour</button>
          }
        </div>
      </section>
    }
  `,
  styles: `
    :host { position: fixed; inset: 0; pointer-events: none; z-index: 50; }
    .glow {
      position: fixed; border-radius: 10px; border: 2px solid var(--accent);
      animation: pulse 1.4s ease-in-out infinite; transition: all 250ms ease;
    }
    .callout {
      position: fixed; width: min(${WIDTH}px, calc(100vw - 20px)); padding: 12px 14px; pointer-events: auto;
      color: var(--text); background: var(--panel); border: 1px solid var(--accent); border-radius: 12px;
      box-shadow: 0 16px 50px rgb(0 0 0 / 55%); transition: left 250ms ease, top 250ms ease;
      animation: appear 220ms ease-out;
    }
    .count { font-size: 11px; letter-spacing: 0.06em; color: var(--muted); }
    .body { animation: appear 200ms ease-out; }
    h2 { margin: 4px 0 6px; font-size: 16px; color: var(--accent); }
    p { margin: 0 0 8px; line-height: 1.45; white-space: pre-line; }
    .muted { color: var(--muted); font-size: 13px; }
    .buttons { display: flex; gap: 6px; align-items: center; margin-top: 4px; }
    .spacer { flex: 1; }
    .link { background: none; color: var(--muted); padding: 4px 2px; }
    @keyframes pulse {
      0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--accent) 55%, transparent), 0 0 18px color-mix(in srgb, var(--accent) 35%, transparent); }
      50% { box-shadow: 0 0 0 6px color-mix(in srgb, var(--accent) 0%, transparent), 0 0 26px color-mix(in srgb, var(--accent) 55%, transparent); }
    }
    @keyframes appear { from { opacity: 0; transform: translateY(6px); } }
    @media (prefers-reduced-motion: reduce) {
      .glow, .callout, .body { animation: none; transition: none; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:resize)': 'resized()' },
})
export class TourOverlay {
  protected readonly learning = inject(LearningService);
  private readonly service = inject(EditorService);

  protected readonly view = computed(() => {
    this.learning.changes();
    this.service.frame(); // follows the parts of the window as they move (drawers, scrolling)
    this.service.changes();
    const tour = this.learning.tour;
    if (!tour.active) return null;
    const step = TOUR_STEPS[tour.step];
    const glow = step.anchor ? rectOf(step.anchor) : null;
    const { left, top } = place(step.side, glow);
    return {
      step: tour.step,
      count: tour.count,
      title: step.title,
      text: step.text,
      waits: step.wait !== 'none',
      last: tour.step === tour.count - 1,
      glow,
      left,
      top,
    };
  });

  protected openCourse(): void {
    this.learning.tourStop();
    this.learning.learnOpen.set(true);
  }

  protected resized(): void {
    this.service.frame.update((n) => n + 1);
  }
}

function rectOf(anchor: string): Rect | null {
  // The first one that is shown (a drawer on a narrow screen may be hidden)
  for (const element of document.querySelectorAll(`[data-tour="${anchor}"]`)) {
    const r = element.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && getComputedStyle(element).visibility !== 'hidden') {
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    }
  }
  return null;
}

/** Where the callout goes (its top left), kept inside the window */
function place(side: string, box: Rect | null): { left: number; top: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(WIDTH, vw - 20);
  const height = 220; // about; only to keep it inside the window
  let left = (vw - width) / 2;
  let top = vh / 2 - height / 2;
  if (box) {
    switch (side) {
      case 'right': left = box.left + box.width + GAP; top = box.top - 20; break;
      case 'left': left = box.left - width - GAP; top = box.top + 20; break;
      case 'below': left = box.left + box.width / 2 - width / 2; top = box.top + box.height + GAP; break;
      case 'above': left = box.left + 20; top = box.top - height - GAP; break;
      case 'canvas-top': left = box.left + box.width / 2 - width / 2; top = box.top + 16; break;
    }
  }
  return {
    left: Math.round(Math.min(Math.max(left, 10), vw - width - 10)),
    top: Math.round(Math.min(Math.max(top, 10), vh - height - 10)),
  };
}
