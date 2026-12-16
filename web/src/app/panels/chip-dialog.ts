// The New chip dialog: the selection becomes a chip with a name, a colour and a description.
import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, signal, viewChild } from '@angular/core';

import { EditorService } from '../editor/editor.service';

const DEFAULT_COLOR = '#334569';

@Component({
  selector: 'app-chip-dialog',
  template: `
    <dialog #dialog aria-labelledby="chip-title" (close)="closed()" (cancel)="closed()">
      <form method="dialog" (submit)="create($event)">
        <h2 id="chip-title">New chip</h2>
        <p class="hint">The selected parts become a chip. Its input and output pins are the pins of the chip (top to
          bottom, named by their labels). The circuit itself stays as it is; place the chip from the toolbox.</p>
        <label>Name
          <input #name name="name" autocomplete="off" [value]="chipName()" (input)="chipName.set(name.value)" />
        </label>
        <label>Colour
          <input type="color" name="color" [value]="color()" (input)="color.set($any($event.target).value)" />
        </label>
        <label class="column">Description
          <textarea name="description" rows="3" [value]="description()" (input)="description.set($any($event.target).value)"></textarea>
        </label>
        @if (error()) {
          <p class="error" role="alert">{{ error() }}</p>
        }
        <div class="buttons">
          <button type="submit" class="primary">Create</button>
          <button type="button" (click)="dialog.close()">Cancel</button>
        </div>
      </form>
    </dialog>
  `,
  styles: `
    dialog {
      width: min(440px, 92vw); padding: 18px 20px; color: var(--text); background: var(--panel);
      border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 20px 60px rgb(0 0 0 / 55%);
    }
    dialog[open] { animation: appear 180ms ease-out; }
    dialog::backdrop { background: rgb(0 0 0 / 45%); animation: fade 180ms ease-out; }
    h2 { margin: 0 0 8px; font-size: 17px; }
    .hint { color: var(--muted); line-height: 1.45; margin: 0 0 12px; }
    label { display: grid; grid-template-columns: 96px 1fr; align-items: center; gap: 8px; margin: 8px 0; color: var(--muted); }
    label.column { grid-template-columns: 1fr; }
    input, textarea {
      font: inherit; color: var(--text); background: var(--field); border: 1px solid var(--line); border-radius: 5px;
      padding: 6px 8px; min-width: 0;
      &:focus { outline: none; border-color: var(--accent); }
    }
    input[type='color'] { width: 56px; height: 30px; padding: 2px; }
    textarea { resize: vertical; }
    .error { color: #f06464; margin: 8px 0 0; }
    .buttons { display: flex; gap: 8px; justify-content: flex-end; margin-top: 16px; }
    .primary { background: var(--accent-dim); min-width: 90px; }
    @keyframes appear { from { opacity: 0; transform: translateY(8px) scale(0.97); } }
    @keyframes fade { from { opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { dialog[open], dialog::backdrop { animation: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChipDialog {
  private readonly service = inject(EditorService);
  private readonly dialogRef = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly nameRef = viewChild.required<ElementRef<HTMLInputElement>>('name');
  protected readonly chipName = signal('');
  protected readonly color = signal(DEFAULT_COLOR);
  protected readonly description = signal('');
  protected readonly error = signal('');

  constructor() {
    effect(() => {
      const dialog = this.dialogRef().nativeElement;
      if (this.service.chipDialog() && !dialog.open) {
        this.chipName.set('');
        this.description.set('');
        this.error.set('');
        dialog.showModal?.();
        this.nameRef().nativeElement.focus();
      } else if (!this.service.chipDialog() && dialog.open) {
        dialog.close();
      }
    });
  }

  protected create(e: Event): void {
    e.preventDefault();
    const error = this.service.act((ed) => ed.createChip(this.chipName().trim(), this.color(), this.description().trim()));
    this.error.set(error);
    if (error === '') this.service.chipDialog.set(false);
  }

  protected closed(): void {
    this.service.chipDialog.set(false);
  }
}
