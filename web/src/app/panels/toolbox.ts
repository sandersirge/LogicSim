// The toolbox: every part by category, and the chips of the document. Click one, then click on
// the grid to place it (Shift: place more).
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { CATEGORIES, Category, KindInfo, allKinds } from '../engine/components';
import { parseColor, dim, css } from '../canvas/painter';
import { EditorService } from '../editor/editor.service';

@Component({
  selector: 'app-toolbox',
  template: `
    @for (group of groups; track group.category) {
      <section>
        <button type="button" class="header" [attr.aria-expanded]="!closed().has(group.category)" (click)="toggle(group.category)">
          <span class="arrow" [class.closed]="closed().has(group.category)">▾</span>{{ group.category }}
        </button>
        @if (!closed().has(group.category)) {
          <div class="parts">
            @for (kind of group.kinds; track kind.kind) {
              <button type="button" [class.active]="placing() === kind.kind" [title]="kind.tooltip"
                      (click)="place(kind)">{{ kind.name }}</button>
            }
          </div>
        }
      </section>
    }
    <section>
      <button type="button" class="header" [attr.aria-expanded]="!closed().has('Chips')" (click)="toggle('Chips')">
        <span class="arrow" [class.closed]="closed().has('Chips')">▾</span>Chips
      </button>
      @if (!closed().has('Chips')) {
        <div class="chips">
          @for (chip of chips(); track chip.name) {
            <button type="button" [class.active]="placingChip() === chip.name" [disabled]="!chip.placeable"
                    [style.background]="chip.color" [title]="chip.tip" (click)="placeChip(chip.name)">{{ chip.name }}</button>
          } @empty {
            <p class="muted">No chips yet</p>
          }
        </div>
      }
    </section>
  `,
  styles: `
    :host { display: block; overflow-y: auto; padding: 6px 8px 12px; }
    section { margin-bottom: 4px; }
    .header {
      width: 100%; text-align: left; background: none; padding: 6px 2px; font-weight: 600; color: var(--muted);
      text-transform: uppercase; font-size: 12px; letter-spacing: 0.04em;
      &:hover { background: none; color: var(--text); }
    }
    .arrow { display: inline-block; width: 16px; transition: transform 150ms ease; }
    .arrow.closed { transform: rotate(-90deg); }
    .parts { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; animation: open 160ms ease-out; }
    .chips { display: grid; gap: 4px; animation: open 160ms ease-out; }
    .parts button, .chips button { padding: 6px 4px; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    button.active { background: var(--accent-dim); box-shadow: inset 0 0 0 1px var(--accent); }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .muted { color: var(--muted); margin: 4px 2px; font-size: 13px; }
    @keyframes open { from { opacity: 0; transform: translateY(-4px); } }
    @media (prefers-reduced-motion: reduce) { .parts, .chips { animation: none; } .arrow { transition: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Toolbox {
  private readonly service = inject(EditorService);
  protected readonly groups = CATEGORIES.filter((c) => c !== 'Chips').map((category) => ({
    category,
    kinds: allKinds().filter((k) => k.category === category),
  }));
  protected readonly closed = signal(new Set<Category>());

  protected readonly placing = computed(() => {
    this.service.changes();
    const e = this.service.editor;
    return e.mode === 'placing' && e.placeKind !== 'chip' ? e.placeKind : null;
  });
  protected readonly placingChip = computed(() => {
    this.service.changes();
    const e = this.service.editor;
    return e.mode === 'placing' && e.placeKind === 'chip' ? e.placeProps.chip : null;
  });
  protected readonly chips = computed(() => {
    this.service.changes();
    const e = this.service.editor;
    return e.doc.library.names().map((name) => {
      const def = e.doc.library.find(name)!;
      const placeable = e.canPlace(name);
      return {
        name,
        placeable,
        color: css(dim(parseColor(def.color, [52, 70, 104]), 0.6)),
        tip: (def.description || name) + (placeable ? '' : '\nCannot go here: a chip cannot contain itself'),
      };
    });
  });

  protected toggle(category: Category): void {
    this.closed.update((closed) => {
      const next = new Set(closed);
      if (!next.delete(category)) next.add(category);
      return next;
    });
  }

  protected place(kind: KindInfo): void {
    this.service.act((e) => e.startPlacing(kind.kind));
  }

  protected placeChip(name: string): void {
    this.service.act((e) => e.startPlacingChip(name));
  }
}
