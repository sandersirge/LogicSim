// Help > Keyboard and mouse (the ? key): every shortcut and gesture, and what the wire colours mean.
import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, viewChild } from '@angular/core';

import { EditorService } from '../editor/editor.service';

type Row = [keys: string, what: string];
const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: 'Mouse',
    rows: [
      ['Click a part, then the grid', 'place it (Shift: place more)'],
      ['Drag from pin to pin', 'a wire; a click on the grid adds a bend'],
      ['Drag from a wire', 'a branch of it'],
      ['Drag a part', 'move it; on the grid: select an area'],
      ['Click a switch or input pin', 'flip it; hold a button'],
      ['Double click', 'open a chip; edit a label or note'],
      ['Right click', 'a menu; or stop placing and wiring'],
      ['Right or middle drag', 'move the view'],
      ['Wheel', 'zoom'],
    ],
  },
  {
    title: 'Editing',
    rows: [
      ['Ctrl+Z  Ctrl+Y', 'undo, redo'],
      ['Ctrl+C  Ctrl+X  Ctrl+V', 'copy, cut, paste'],
      ['Ctrl+D', 'duplicate'],
      ['Ctrl+A', 'select all'],
      ['Arrow keys', 'move the selection (Shift: by 5)'],
      ['R', 'rotate'],
      ['F2', 'edit the label or note'],
      ['Del', 'delete'],
      ['Esc', 'stop, select nothing'],
    ],
  },
  {
    title: 'Simulation',
    rows: [
      ['Space', 'run or pause'],
      ['.', 'one tick'],
    ],
  },
  {
    title: 'View and window',
    rows: [
      ['Ctrl+K', 'search all commands'],
      ['F', 'fit the circuit'],
      ['+  -  0', 'zoom in, out, to 100%'],
      ['T  P', 'toolbox, properties'],
      ['S', 'search the parts'],
      ['F1', 'lessons'],
      ['?', 'this window'],
      ['Ctrl+N  Ctrl+O  Ctrl+S', 'new, open, save'],
    ],
  },
  {
    title: 'Touch',
    rows: [
      ['Drag on empty space', 'move the view'],
      ['Two fingers', 'zoom'],
      ['Hold still', 'the menu of a part or wire'],
    ],
  },
];

@Component({
  selector: 'app-shortcuts-dialog',
  template: `
    <dialog #dialog aria-labelledby="shortcuts-title" (close)="service.shortcutsOpen.set(false)" (click)="$event.target === dialog && dialog.close()">
      <div class="head">
        <h2 id="shortcuts-title">Keyboard and mouse</h2>
        <button type="button" (click)="dialog.close()">Close</button>
      </div>
      <div class="groups">
        @for (group of groups; track group.title) {
          <section>
            <h3>{{ group.title }}</h3>
            <dl>
              @for (row of group.rows; track row[0]) {
                <dt>{{ row[0] }}</dt>
                <dd>{{ row[1] }}</dd>
              }
            </dl>
          </section>
        }
        <section>
          <h3>Wire colours</h3>
          <dl class="colours">
            <dt><i style="background: var(--wire-one)"></i>bright green</dt><dd>1</dd>
            <dt><i style="background: var(--wire-zero)"></i>dark green</dt><dd>0</dd>
            <dt><i style="background: var(--wire-unknown)"></i>blue</dt><dd>unknown (X)</dd>
            <dt><i style="background: var(--wire-partly)"></i>yellow</dt><dd>some bits unknown</dd>
            <dt><i style="background: var(--wire-floating)"></i>grey</dt><dd>nothing drives it (Z)</dd>
            <dt><i style="background: var(--wire-error)"></i>red</dt><dd>driven to two values at once</dd>
          </dl>
        </section>
      </div>
    </dialog>
  `,
  styles: `
    dialog { width: min(860px, 94vw); max-height: 88vh; padding: 0; overflow: hidden auto; }
    .head { position: sticky; top: 0; display: flex; align-items: center; justify-content: space-between; padding: 14px 20px; background: var(--panel); border-bottom: 1px solid var(--line); }
    h2 { margin: 0; font-size: 17px; }
    h3 { margin: 0 0 8px; font-size: 12px; letter-spacing: 0.04em; text-transform: uppercase; color: var(--accent); }
    .groups { columns: 2 340px; column-gap: 32px; padding: 18px 20px 6px; }
    section { break-inside: avoid; margin-bottom: 20px; }
    dl { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 6px 14px; margin: 0; }
    dt { font-weight: 600; }
    dd { margin: 0; color: var(--muted); }
    i { display: inline-block; width: 18px; height: 4px; margin-right: 8px; border-radius: 2px; vertical-align: middle; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShortcutsDialog {
  protected readonly service = inject(EditorService);
  protected readonly groups = GROUPS;
  private readonly dialogRef = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    effect(() => {
      const dialog = this.dialogRef().nativeElement;
      if (this.service.shortcutsOpen() && !dialog.open) dialog.showModal?.();
      else if (!this.service.shortcutsOpen() && dialog.open) dialog.close();
    });
  }
}
