// The toolbox: every part by category, and the chips of the document. Click one, then click on
// the grid to place it (Shift: place more).
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { countInstances } from '../engine/circuit';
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
              <button type="button" [class.active]="placing() === kind.kind" [attr.data-tour]="kind.kind" [title]="kind.tooltip"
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
          <button type="button" class="new" [disabled]="!hasSelection()" (click)="newChip()"
                  title="Select a circuit with its input and output pins: they become the pins of the chip, top to bottom">
            New chip from selection...
          </button>
          @for (chip of chips(); track chip.name) {
            <div class="chip" (contextmenu)="$event.preventDefault(); menuFor.set(chip.name)">
              <button type="button" class="place" [class.active]="placingChip() === chip.name" [disabled]="!chip.placeable"
                      [style.background]="chip.color" [title]="chip.tip" (click)="placeChip(chip.name)">{{ chip.name }}</button>
              <button type="button" class="more" [attr.aria-label]="'More for ' + chip.name" [attr.aria-expanded]="menuFor() === chip.name"
                      (click)="menuFor.set(menuFor() === chip.name ? null : chip.name)">⋯</button>
              @if (menuFor() === chip.name) {
                <div class="menu" role="menu">
                  <button type="button" role="menuitem" (click)="open(chip.name)">Open chip</button>
                  <button type="button" role="menuitem" [disabled]="chip.inUse" [title]="chip.inUse ? chip.usedTip : ''"
                          (click)="remove(chip.name)">Delete chip</button>
                </div>
              }
            </div>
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
    .chip { position: relative; display: grid; grid-template-columns: 1fr auto; gap: 4px; }
    .more { padding: 6px 8px; }
    .menu {
      position: absolute; top: 100%; right: 0; z-index: 5; display: grid; gap: 2px; margin-top: 2px; padding: 4px;
      background: var(--panel); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 8px 24px rgb(0 0 0 / 45%);
      animation: open 120ms ease-out;
      button { background: none; text-align: left; }
      button:hover:not(:disabled) { background: var(--accent-dim); }
    }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .muted { color: var(--muted); margin: 4px 2px; font-size: 13px; }
    @keyframes open { from { opacity: 0; transform: translateY(-4px); } }
    @media (prefers-reduced-motion: reduce) { .parts, .chips { animation: none; } .arrow { transition: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'outside($event)' },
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
      const uses = countInstances(e.doc, name);
      return {
        name,
        placeable,
        inUse: uses > 0 || e.editPath.includes(name),
        usedTip: `Only an unused chip can be deleted (used ${uses} time${uses === 1 ? '' : 's'})`,
        color: css(dim(parseColor(def.color, [52, 70, 104]), 0.6)),
        tip: (def.description || name) + (placeable ? '\nRight click or ⋯: open, delete' : '\nCannot go here: a chip cannot contain itself'),
      };
    });
  });

  /** The chip whose menu (open, delete) is open */
  protected readonly menuFor = signal<string | null>(null);
  protected readonly hasSelection = computed(() => (this.service.changes(), this.service.editor.selected.size > 0));

  /** A click anywhere but a chip menu closes it */
  protected outside(e: Event): void {
    if (!(e.target instanceof Element) || !e.target.closest('.chip')) this.menuFor.set(null);
  }

  protected newChip(): void {
    this.service.chipDialog.set(true);
  }

  protected open(name: string): void {
    this.menuFor.set(null);
    // The toolbox opens a chip from the main circuit
    this.service.act((e) => {
      e.leaveTo(0);
      e.enterChip(name);
    });
  }

  protected remove(name: string): void {
    this.menuFor.set(null);
    this.service.act((e) => e.deleteChip(name));
  }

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
