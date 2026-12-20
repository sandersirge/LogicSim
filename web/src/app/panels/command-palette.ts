// The command list (Ctrl+K): type a few letters of a menu command, a part to place, a labelled part
// to go to or a lesson, and press Enter.
import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';

import { EditorService } from '../editor/editor.service';
import { Command, findCommands } from './commands';
import { Icon } from './icon';

const MOST = 60;

@Component({
  selector: 'app-command-palette',
  imports: [Icon],
  template: `
    <dialog #dialog aria-label="Commands" (close)="service.commandsOpen.set(false)" (click)="$event.target === dialog && dialog.close()">
      @if (service.commandsOpen()) {
        <label>
          <app-icon name="search" />
          <input #field type="text" role="combobox" aria-expanded="true" aria-controls="command-list" aria-label="Search commands, parts and labels"
                 placeholder="Search commands, parts and labels" autocomplete="off" spellcheck="false" [value]="query()"
                 [attr.aria-activedescendant]="found().length > 0 ? 'command-' + at() : null"
                 (input)="query.set(field.value); at.set(0)" (keydown)="key($event)" />
        </label>
        <ul id="command-list" role="listbox" aria-label="Commands">
          @for (c of found(); track $index) {
            <li role="option" [id]="'command-' + $index" [attr.aria-selected]="$index === at()" (pointermove)="at.set($index)" (click)="run(c)">
              <span class="group">{{ c.group }}</span><span class="title">{{ c.title }}</span>
              @if (c.shortcut) {
                <kbd>{{ c.shortcut }}</kbd>
              }
            </li>
          } @empty {
            <li class="none">Nothing is called that</li>
          }
        </ul>
      }
    </dialog>
  `,
  styles: `
    dialog { width: min(560px, 94vw); margin-top: min(14vh, 120px); padding: 0; overflow: hidden; background: var(--raised); }
    label { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--line); color: var(--muted); }
    input { flex: 1; min-width: 0; font: inherit; font-size: 16px; color: var(--text); background: none; border: none; outline: none; }
    label input:focus { box-shadow: none !important; }
    ul { list-style: none; margin: 0; padding: 6px; max-height: min(52vh, 420px); overflow-y: auto; }
    li { display: flex; align-items: baseline; gap: 10px; padding: 7px 10px; border-radius: 6px; cursor: pointer; }
    li[aria-selected='true'] { background: var(--accent-dim); color: var(--on-accent); .group, kbd { color: inherit; } }
    .group { flex: none; min-width: 92px; color: var(--muted); font-size: 12.5px; }
    .title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    kbd { font: inherit; font-size: 12.5px; color: var(--muted); }
    .none { color: var(--muted); cursor: default; }
    @media (pointer: coarse) { li { padding: 11px 10px; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommandPalette {
  readonly commands = input.required<Command[]>();
  protected readonly service = inject(EditorService);
  private readonly dialogRef = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');
  protected readonly query = signal('');
  /** The command that Enter runs */
  protected readonly at = signal(0);
  protected readonly found = computed(() => (this.service.commandsOpen() ? findCommands(this.commands(), this.query()).slice(0, MOST) : []));

  constructor() {
    effect(() => {
      const dialog = this.dialogRef().nativeElement;
      if (this.service.commandsOpen() && !dialog.open) {
        this.query.set('');
        this.at.set(0);
        dialog.showModal?.();
      } else if (!this.service.commandsOpen() && dialog.open) {
        dialog.close();
      }
    });
    effect(() => this.field()?.nativeElement.focus());
  }

  protected key(e: KeyboardEvent): void {
    const count = this.found().length;
    const by = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
    if (by !== undefined && count > 0) {
      const next = Math.abs(by) === 1 ? (this.at() + by + count) % count : Math.min(Math.max(this.at() + by, 0), count - 1);
      this.at.set(next);
      this.dialogRef().nativeElement.querySelector(`#command-${next}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      const command = this.found()[this.at()];
      if (command) this.run(command);
    } else {
      return;
    }
    e.preventDefault();
  }

  protected run(command: Command): void {
    this.dialogRef().nativeElement.close();
    this.service.commandsOpen.set(false);
    command.run();
  }
}
