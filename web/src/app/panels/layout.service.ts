// The side panels' layout as signals, kept in the browser's storage.
import { Injectable, computed, inject, signal } from '@angular/core';

import { LearningService } from '../learning/learning.service';
import { Layout, LIMITS, Panel, Side, dragged, loadLayout, saveLayout, shownWidth } from './layout';

const LAYOUT_KEY = 'logicsim.layout';

@Injectable({ providedIn: 'root' })
export class LayoutService {
  private readonly learning = inject(LearningService);
  private readonly layout = signal<Layout>(loadLayout(read()));
  private readonly windowWidth = signal(window.innerWidth);
  /** The panel whose edge is being dragged (it follows the pointer without easing) */
  readonly dragging = signal<Side | null>(null);
  /** The layout when the drag began: collapsing keeps the width from then, not one on the way in */
  private before: Layout | null = null;

  readonly open = computed(() => this.layout().open);
  /** Narrow screens: the panels are drawers over the canvas (the same width as in app.scss) */
  readonly narrow = computed(() => this.windowWidth() <= 900);
  /** The widths on the screen when open */
  readonly left = computed(() => shownWidth('toolbox', this.layout().widths.toolbox, this.windowWidth()));
  readonly right = computed(() => {
    const panel = this.panelAt('right');
    return shownWidth(panel, this.layout().widths[panel], this.windowWidth());
  });

  constructor() {
    window.addEventListener('resize', () => this.windowWidth.set(window.innerWidth));
  }

  panelAt(side: Side): Panel {
    if (side === 'left') return 'toolbox';
    this.learning.changes();
    return this.learning.session() ? 'lesson' : 'properties';
  }

  width(side: Side): number {
    return side === 'left' ? this.left() : this.right();
  }

  toggle(side: Side): void {
    this.setOpen(side, !this.layout().open[side]);
  }

  setOpen(side: Side, open: boolean): void {
    if (this.layout().open[side] !== open) this.change({ ...this.layout(), open: { ...this.layout().open, [side]: open } });
  }

  /** The panel's edge was dragged (or moved with the arrow keys) to make it this wide */
  resize(side: Side, width: number): void {
    const panel = this.panelAt(side);
    // No wider than it would be shown, so that dragging back responds at once
    const most = shownWidth(panel, LIMITS[panel].max, this.windowWidth());
    this.change(dragged(this.before ?? this.layout(), side, panel, Math.min(width, most)));
  }

  startDrag(side: Side): void {
    this.before = this.layout();
    this.dragging.set(side);
  }

  endDrag(): void {
    this.before = null;
    this.dragging.set(null);
  }

  resetWidth(side: Side): void {
    this.resize(side, LIMITS[this.panelAt(side)].initial);
  }

  private change(layout: Layout): void {
    this.layout.set(layout);
    try {
      localStorage.setItem(LAYOUT_KEY, saveLayout(layout));
    } catch {
      // Storage full or blocked: the layout lasts for this visit
    }
  }
}

function read(): string | null {
  try {
    return localStorage.getItem(LAYOUT_KEY);
  } catch {
    return null;
  }
}
