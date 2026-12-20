// The menu of a right click or long press on the canvas: what can be done with the part, wire, pin
// or place under it.
import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, computed, inject, input, output, signal } from '@angular/core';

import type { MenuItem } from './menu-bar';

@Component({
  selector: 'app-context-menu',
  template: `
    @for (item of items(); track $index) {
      @if (item.separator) {
        <div class="separator" role="separator"></div>
      } @else {
        <button type="button" role="menuitem" [disabled]="item.enabled === false" [title]="item.hint ?? ''" (click)="pick(item)">
          <span>{{ item.label }}</span><span class="shortcut">{{ item.shortcut }}</span>
        </button>
      }
    }
  `,
  styles: `
    :host {
      position: absolute; z-index: 7; min-width: 190px; padding: 4px; background: var(--raised); border: 1px solid var(--line);
      border-radius: 10px; box-shadow: var(--shadow); animation: drop var(--fast) ease-out;
    }
    button {
      display: flex; justify-content: space-between; gap: 24px; width: 100%; padding: 6px 10px; border-radius: 5px;
      background: none; text-align: left; white-space: nowrap;
      &:hover:not(:disabled), &:focus-visible {
        background: var(--accent-dim); color: var(--on-accent); box-shadow: none; outline: none;
        .shortcut { color: inherit; }
      }
    }
    .shortcut { color: var(--muted); }
    .separator { height: 1px; margin: 4px 6px; background: var(--line); }
    @media (pointer: coarse) { button { padding: 11px 12px; } }
    @keyframes drop { from { opacity: 0; transform: translateY(-4px); } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    role: 'menu',
    'aria-label': 'Canvas',
    '[style.left.px]': 'place().x',
    '[style.top.px]': 'place().y',
    '(pointerdown)': '$event.stopPropagation()',
    '(contextmenu)': '$event.preventDefault()',
    '(keydown)': 'key($event)',
    '(document:pointerdown)': 'closed.emit()',
  },
})
export class ContextMenu {
  readonly items = input.required<MenuItem[]>();
  readonly at = input.required<{ x: number; y: number }>();
  readonly closed = output<void>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly size = signal({ w: 0, h: 0 });

  /** Where it opened, moved in from the canvas's edges */
  protected readonly place = computed(() => {
    const { w, h } = this.size();
    const room = this.host.nativeElement.parentElement;
    const fit = (at: number, size: number, all: number) => Math.max(4, Math.min(at, all - size - 4));
    return { x: fit(this.at().x, w, room?.clientWidth ?? Infinity), y: fit(this.at().y, h, room?.clientHeight ?? Infinity) };
  });

  constructor() {
    afterRenderEffect(() => {
      this.at();
      const host = this.host.nativeElement;
      this.size.set({ w: host.offsetWidth, h: host.offsetHeight });
      this.buttons()[0]?.focus({ preventScroll: true });
    });
  }

  private buttons(): HTMLButtonElement[] {
    return [...this.host.nativeElement.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  }

  protected pick(item: MenuItem): void {
    this.close();
    item.action?.();
  }

  /** The keyboard goes back to the canvas, so that the arrow keys move the selection */
  private close(): void {
    this.host.nativeElement.parentElement?.querySelector('canvas')?.focus({ preventScroll: true });
    this.closed.emit();
  }

  protected key(e: KeyboardEvent): void {
    e.stopPropagation(); // Space does not also run the simulation
    if (e.key === 'Enter' || e.key === ' ') return; // the button's click
    e.preventDefault();
    const buttons = this.buttons();
    const here = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: here + 1, ArrowUp: here - 1, Home: 0, End: -1 }[e.key];
    if (to !== undefined) buttons[(to + buttons.length) % buttons.length]?.focus();
    else if (e.key === 'Escape' || e.key === 'Tab') this.close();
  }
}
