// The toolbox: every part by category, and the chips of the document. Click one, then click on
// the grid to place it (Shift: place more).
import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';

import { countInstances } from '../engine/circuit';
import { CATEGORIES, Category, KindInfo, allKinds } from '../engine/components';
import { COLORS, HUES, parseColor, mix, css } from '../canvas/painter';
import { ICON_HEIGHT, ICON_WIDTH, partIcon } from '../canvas/part-icon';
import { EditorService } from '../editor/editor.service';
import { Icon } from './icon';
import { SettingsService } from './settings.service';

@Component({
  selector: 'app-toolbox',
  imports: [Icon],
  template: `
    <label class="search" [attr.data-focus]="focusRequests() || null">
      <app-icon name="search" />
      <input #searchInput type="text" placeholder="Search parts" aria-label="Search parts" title="Press S to search, Enter to place the first one"
             [value]="search()" (input)="search.set(searchInput.value)" (keydown.enter)="placeFirst()" (keydown.escape)="search.set(''); searchInput.blur()" />
      @if (search()) {
        <button type="button" class="clear" aria-label="Clear the search" (click)="search.set('')"><app-icon name="close" /></button>
      }
    </label>
    @for (group of shown(); track group.category) {
      <section [class.closed]="!isOpen(group.category)" [style.--hue]="group.hue">
        <button type="button" class="header" [attr.aria-expanded]="isOpen(group.category)" (click)="toggle(group.category)">
          <app-icon name="chevron" /><span class="dot"></span>{{ group.category }}
        </button>
        <div class="fold" [inert]="!isOpen(group.category)">
          <div class="parts">
            @for (kind of group.kinds; track kind.kind) {
              <button type="button" [class.active]="placing() === kind.kind" [attr.data-tour]="kind.kind" [title]="kind.tooltip"
                      (click)="place(kind)">
                @if (kind.icon) {
                  <img [src]="kind.icon" alt="" [width]="ICON_WIDTH" [height]="ICON_HEIGHT" draggable="false" />
                }
                <span>{{ kind.name }}</span>
              </button>
            }
          </div>
        </div>
      </section>
    } @empty {
      <p class="muted">No part is called that</p>
    }
    <section [class.closed]="!isOpen('Chips')" style="--hue: var(--chips)">
      <button type="button" class="header" [attr.aria-expanded]="isOpen('Chips')" (click)="toggle('Chips')">
        <app-icon name="chevron" /><span class="dot"></span>Chips
      </button>
      <div class="fold" [inert]="!isOpen('Chips')">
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
      </div>
    </section>
  `,
  styles: `
    :host { display: block; overflow-y: auto; padding: 0 10px 12px; }
    .search {
      position: sticky; top: 0; z-index: 6; display: flex; align-items: center; padding: 10px 0 8px; background: var(--panel); color: var(--muted);
      > app-icon { position: absolute; left: 9px; pointer-events: none; }
      input {
        flex: 1; min-width: 0; font: inherit; color: var(--text); background: var(--field); border: 1px solid var(--line);
        border-radius: var(--radius); padding: 6px 30px; outline: none;
        &:focus { border-color: var(--accent); }
      }
      .clear { position: absolute; right: 4px; padding: 4px; background: none; color: var(--muted); &:hover { color: var(--text); } }
    }
    .header {
      display: flex; align-items: center; gap: 5px; width: 100%; background: none; padding: 7px 0; font-weight: 600;
      color: var(--muted); text-transform: uppercase; font-size: 12px; letter-spacing: 0.04em;
      &:hover:not(:disabled) { background: none; box-shadow: none; color: var(--text); .dot { transform: scale(1.5); } }
      &:active:not(:disabled) { transform: none; }
      app-icon { transition: transform var(--slow) var(--ease); }
    }
    .dot { width: 7px; height: 7px; margin-right: 3px; border-radius: 50%; background: var(--hue); transition: transform var(--fast) var(--ease); }
    .closed .header app-icon { transform: rotate(-90deg); }
    .fold {
      display: grid; grid-template-rows: 1fr; transition: grid-template-rows var(--slow) var(--ease), opacity var(--slow) ease;
      > div { min-height: 0; }
    }
    .closed .fold { grid-template-rows: 0fr; opacity: 0; > div { overflow: hidden; } }
    .parts { display: grid; grid-template-columns: repeat(auto-fill, minmax(72px, 1fr)); gap: 6px; }
    .parts button {
      display: flex; flex-direction: column; align-items: center; gap: 3px; min-width: 0; padding: 7px 2px 6px;
      background: var(--raised); box-shadow: inset 0 0 0 1px transparent;
      img { transition: transform var(--fast) var(--ease); pointer-events: none; filter: var(--icon-filter, brightness(1.2)); }
      span { font-size: 11.5px; line-height: 14px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; color: var(--muted);
        transition: color var(--fast) ease; }
      &:hover:not(:disabled) {
        background: color-mix(in srgb, var(--hue) 22%, var(--raised));
        box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--hue) 75%, transparent), 0 2px 12px color-mix(in srgb, var(--hue) 22%, transparent);
        span { color: var(--text); }
        img { transform: scale(1.1); }
      }
    }
    .chips { display: grid; gap: 5px; }
    .chips button { padding: 6px 4px; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .chips .place:hover:not(:disabled) { filter: brightness(1.35); }
    .parts button.active, .parts button.active:hover, .chips button.active { background: var(--accent-dim); box-shadow: inset 0 0 0 1.5px var(--select); span { color: var(--text); } }
    .chip { position: relative; display: grid; grid-template-columns: 1fr auto; gap: 4px; }
    .more { padding: 6px 8px; }
    .menu {
      position: absolute; top: 100%; right: 0; z-index: 5; display: grid; gap: 2px; margin-top: 2px; padding: 4px;
      background: var(--panel); border: 1px solid var(--line); border-radius: 8px; box-shadow: var(--shadow);
      animation: open var(--fast) ease-out;
      button { background: none; text-align: left; }
      button:hover:not(:disabled) { background: var(--accent-dim); }
    }
    .muted { color: var(--muted); margin: 4px 2px; font-size: 13px; }
    @keyframes open { from { opacity: 0; transform: translateY(-4px); } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'outside($event)' },
})
export class Toolbox {
  private readonly service = inject(EditorService);
  private readonly settings = inject(SettingsService);
  protected readonly groups = computed(() => {
    this.settings.light(); // the pictures and hues are the theme's
    return CATEGORIES.filter((c) => c !== 'Chips').map((category) => ({
      category,
      hue: css(HUES[category]),
      kinds: allKinds()
        .filter((k) => k.category === category)
        .map((k) => ({ ...k, icon: partIcon(k.kind) })),
    }));
  });
  protected readonly ICON_WIDTH = ICON_WIDTH;
  protected readonly ICON_HEIGHT = ICON_HEIGHT;
  private readonly closed = signal(new Set<Category>());
  private readonly searchInput = viewChild.required<ElementRef<HTMLInputElement>>('searchInput');

  private readonly injector = inject(Injector);
  /** Read by the template, so that asking for the focus renders */
  protected readonly focusRequests = signal(0);

  /** What is typed in the search field: the parts whose name or category has it are shown */
  readonly search = signal('');
  protected readonly shown = computed(() => {
    const text = this.search().trim().toLowerCase();
    if (text === '') return this.groups();
    return this.groups()
      .map((g) => ({ ...g, kinds: g.category.toLowerCase().includes(text) ? g.kinds : g.kinds.filter((k) => k.name.toLowerCase().includes(text)) }))
      .filter((g) => g.kinds.length > 0);
  });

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
    this.settings.light();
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
        color: css(mix(COLORS.canvas, parseColor(def.color, [52, 70, 104]), 0.6)),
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

  /** Once the panel it is in has opened: a field in a hidden panel cannot take the focus */
  focusSearch(): void {
    afterNextRender({ read: () => this.searchInput().nativeElement.select() }, { injector: this.injector });
    this.focusRequests.update((n) => n + 1);
  }

  /** Enter in the search field */
  protected placeFirst(): void {
    const first = this.shown()[0]?.kinds[0];
    if (this.search().trim() === '' || !first) return;
    this.searchInput().nativeElement.blur(); // so that R and Esc reach the canvas
    this.place(first);
  }

  /** Every category with a match is open while searching */
  protected isOpen(category: Category): boolean {
    return (category !== 'Chips' && this.search().trim() !== '') || !this.closed().has(category);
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
