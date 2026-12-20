// A menu bar: menus open on click (and on hover once one is open), close on a pick, Escape or a
// click elsewhere.
import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, inject, input, signal } from '@angular/core';

export interface MenuItem {
  label: string;
  shortcut?: string;
  action?: () => void;
  enabled?: boolean;
  separator?: boolean;
  /** Says more when hovered */
  hint?: string;
  /** Not an item: a line of text (help) */
  note?: boolean;
  items?: MenuItem[];
}

export interface Menu {
  label: string;
  items: MenuItem[];
}

@Component({
  selector: 'app-menu-bar',
  template: `
    <nav role="menubar">
      @for (menu of menus(); track menu.label) {
        <div class="menu">
          <button type="button" role="menuitem" [class.open]="open() === menu.label" aria-haspopup="true"
                  (click)="toggle(menu.label)" (mouseenter)="open() && open.set(menu.label)">{{ menu.label }}</button>
          @if (open() === menu.label) {
            <ng-container *ngTemplateOutlet="list; context: { $implicit: menu.items }" />
          }
        </div>
      }
    </nav>
    <ng-template #list let-items>
      <ul role="menu">
        @for (item of items; track $index) {
          @if (item.separator) {
            <li class="separator" role="separator"></li>
          } @else if (item.note) {
            <li class="note">{{ item.label }}</li>
          } @else if (item.items) {
            <li class="sub" role="menuitem" tabindex="-1">
              <span>{{ item.label }}</span><span class="shortcut">▸</span>
              <ng-container *ngTemplateOutlet="list; context: { $implicit: item.items }" />
            </li>
          } @else {
            <li>
              <button type="button" role="menuitem" [disabled]="item.enabled === false" (click)="pick(item)">
                <span>{{ item.label }}</span><span class="shortcut">{{ item.shortcut }}</span>
              </button>
            </li>
          }
        }
      </ul>
    </ng-template>
  `,
  styles: `
    nav { display: flex; gap: 2px; }
    .menu { position: relative; }
    .menu > button { background: none; padding: 5px 10px; }
    .menu > button:hover, .menu > button.open { background: var(--button); }
    ul {
      position: absolute; top: 100%; left: 0; z-index: 20; min-width: 230px; margin: 2px 0 0; padding: 4px;
      list-style: none; background: var(--raised); border: 1px solid var(--line); border-radius: 10px;
      box-shadow: var(--shadow); animation: drop var(--fast) ease-out;
    }
    li > button, li.sub {
      display: flex; justify-content: space-between; gap: 24px; width: 100%; background: none; padding: 6px 10px;
      border-radius: 5px; text-align: left; cursor: pointer; box-sizing: border-box; transition: background-color var(--fast) ease;
    }
    li > button:hover:not(:disabled), li.sub:hover { background: var(--accent-dim); box-shadow: none; }
    li > button:disabled { opacity: 0.4; cursor: default; }
    .shortcut { color: var(--muted); }
    .separator { height: 1px; background: var(--line); margin: 4px 6px; }
    .note { padding: 3px 10px; color: var(--muted); font-size: 13px; max-width: 360px; }
    li.sub { position: relative; }
    li.sub > ul { display: none; top: -5px; left: 100%; margin: 0 0 0 2px; }
    li.sub:hover > ul, li.sub:focus-within > ul { display: block; }
    @media (pointer: coarse) {
      .menu > button { padding: 9px 8px; }
      li > button, li.sub { padding: 11px 12px; }
    }
    @keyframes drop { from { opacity: 0; transform: translateY(-4px); } }
  `,
  imports: [NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'outside($event)', '(document:keydown.escape)': 'open.set(null)' },
})
export class MenuBar {
  readonly menus = input.required<Menu[]>();
  protected readonly open = signal<string | null>(null);
  private readonly host = inject(ElementRef<HTMLElement>);

  protected toggle(label: string): void {
    this.open.update((open) => (open === label ? null : label));
  }

  protected pick(item: MenuItem): void {
    this.open.set(null);
    item.action?.();
  }

  protected outside(e: Event): void {
    if (!this.host.nativeElement.contains(e.target as Node)) this.open.set(null);
  }
}
