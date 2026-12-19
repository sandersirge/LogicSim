// The edge of a side panel: drag it to resize the panel (far in: collapse it), double-click for the
// usual width, arrow keys when focused; and the tab on it with double arrow heads that collapses
// the panel and brings it back.
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';

import { Icon } from './icon';
import { LIMITS, Side } from './layout';
import { LayoutService } from './layout.service';

const KEY_STEP = 16;

@Component({
  selector: 'app-splitter',
  imports: [Icon],
  template: `
    <div class="edge" role="separator" aria-orientation="vertical" tabindex="0" [attr.aria-label]="'Resize the ' + name()"
         [attr.aria-valuenow]="open() ? layout.width(side()) : 0" [attr.aria-valuemin]="0" [attr.aria-valuemax]="limits().max"
         title="Drag to resize, double-click for the usual width"
         (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up($event)" (pointercancel)="up($event)"
         (dblclick)="layout.resetWidth(side())" (keydown)="key($event)"></div>
    <button type="button" class="tab" [attr.aria-expanded]="open()" [attr.aria-label]="label()"
            [title]="label() + (side() === 'left' ? ' (T)' : ' (P)')" (click)="layout.toggle(side())">
      <app-icon name="chevrons" [class.flip]="open() === (side() === 'left')" />
    </button>
  `,
  styles: `
    :host { position: absolute; top: 0; bottom: 0; width: 0; z-index: 4; }
    :host(.left) { left: 0; }
    :host(.right) { right: 0; }
    .edge {
      position: absolute; top: 0; bottom: 0; left: -5px; width: 10px; cursor: col-resize; touch-action: none; outline: none;
      &::after {
        content: ''; position: absolute; top: 0; bottom: 0; left: 4px; width: 2px; background: var(--accent); opacity: 0;
        transition: opacity var(--fast) ease;
      }
      &:hover::after, &:focus-visible::after { opacity: 0.8; }
    }
    :host(.dragging) .edge::after { opacity: 1; }
    .tab {
      position: absolute; top: 50%; width: 18px; height: 52px; margin-top: -26px; padding: 0; display: grid; place-items: center;
      background: var(--raised); color: var(--muted); border: 1px solid var(--line);
      &:hover:not(:disabled) { color: var(--text); width: 22px; }
      &:active:not(:disabled) { transform: none; }
    }
    :host(.left) .tab { left: 0; border-left: none; border-radius: 0 8px 8px 0; }
    :host(.right) .tab { right: 0; border-right: none; border-radius: 8px 0 0 8px; }
    app-icon { transition: transform var(--slow) var(--ease); }
    .flip { transform: rotate(180deg); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class]': 'side()', '[class.dragging]': 'layout.dragging() === side()' },
})
export class Splitter {
  readonly side = input.required<Side>();
  protected readonly layout = inject(LayoutService);
  protected readonly open = computed(() => this.layout.open()[this.side()]);
  protected readonly name = computed(() => (this.side() === 'left' ? 'toolbox' : 'properties'));
  protected readonly label = computed(() => `${this.open() ? 'Collapse' : 'Show'} the ${this.name()}`);
  protected readonly limits = computed(() => LIMITS[this.layout.panelAt(this.side())]);
  private start: { x: number; width: number } | null = null;

  protected down(e: PointerEvent): void {
    if (e.button !== 0) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    this.start = { x: e.clientX, width: this.open() ? this.layout.width(this.side()) : 0 };
  }

  protected move(e: PointerEvent): void {
    if (!this.start) return;
    const moved = (e.clientX - this.start.x) * (this.side() === 'left' ? 1 : -1);
    if (this.layout.dragging() === null) {
      if (Math.abs(moved) < 3) return; // a click, or the first one of a double click
      this.layout.startDrag(this.side());
    }
    this.layout.resize(this.side(), this.start.width + moved);
  }

  protected up(e: PointerEvent): void {
    (e.target as Element).releasePointerCapture?.(e.pointerId);
    this.start = null;
    this.layout.endDrag();
  }

  protected key(e: KeyboardEvent): void {
    const grow = this.side() === 'left' ? 'ArrowRight' : 'ArrowLeft';
    const shrink = this.side() === 'left' ? 'ArrowLeft' : 'ArrowRight';
    if (e.key === 'Enter') {
      this.layout.toggle(this.side());
    } else if (e.key === grow) {
      if (this.open()) this.layout.resize(this.side(), this.layout.width(this.side()) + KEY_STEP);
      else this.layout.setOpen(this.side(), true);
    } else if (e.key === shrink) {
      if (this.layout.width(this.side()) > this.limits().min) this.layout.resize(this.side(), this.layout.width(this.side()) - KEY_STEP);
      else this.layout.setOpen(this.side(), false);
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
}
