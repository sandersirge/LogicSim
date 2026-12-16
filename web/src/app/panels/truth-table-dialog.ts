// Tools > Truth table: the table of the circuit (or of the selected parts) in binary, hex or
// decimal, rows with a 1 highlighted, copy as text, Markdown or CSV, and the simplest expression
// of each one-bit output. Only the rows in view are drawn (there can be 65 536).
import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';

import { EditorService } from '../editor/editor.service';
import { TableBase, TableFormat, TruthTable, cellText, expressions, formatTable, inputBits, truthTable } from '../engine/truth-table';
import { Value } from '../engine/value';

const ROW_HEIGHT = 24;
const VIEW_ROWS = 14;

interface ShownRow {
  index: number;
  cells: { text: string; one: boolean; input: boolean; unsettled: boolean }[];
  lit: boolean;
}

@Component({
  selector: 'app-truth-table-dialog',
  template: `
    <dialog #dialog aria-labelledby="truth-title" (close)="closed()" (cancel)="closed()">
      @if (table(); as t) {
        <h2 id="truth-title">Truth table of {{ what() }}</h2>
        @if (t.error) {
          <p class="error" role="alert">{{ t.error }}</p>
        } @else {
          <p class="muted">{{ summary() }}</p>
          @if (t.sequential) {
            <p class="warning">The circuit stores values (flip-flops, latches, memory or a clock): an output can depend on
              the rows before it, which were made in this order.</p>
          }
          <div class="options">
            <span role="radiogroup" aria-label="Show values in">
              @for (b of bases; track b.value) {
                <label class="choice"><input type="radio" name="base" [checked]="base() === b.value" (change)="base.set(b.value)" /> {{ b.label }}</label>
              }
            </span>
            <label class="choice"><input type="checkbox" [checked]="highlight()" (change)="highlight.set(!highlight())" /> Highlight rows with a 1</label>
          </div>
          <div class="buttons left">
            <button type="button" (click)="copy('text')">Copy as text</button>
            <button type="button" (click)="copy('markdown')">Copy as Markdown</button>
            <button type="button" (click)="copy('csv')">Copy as CSV</button>
            <button type="button" (click)="make()" title="After changing the circuit">Make it again</button>
            <span class="muted copied" aria-live="polite">{{ copied() }}</span>
          </div>
          <div class="grid" role="table" [attr.aria-rowcount]="t.rows.length + 1" [style.--columns]="columns()" (scroll)="scrolled($event)" #grid>
            <div class="row head" role="row">
              @for (c of t.inputs; track $index) {
                <span role="columnheader" class="input" title="An input">{{ c.name }}</span>
              }
              @for (c of t.outputs; track $index) {
                <span role="columnheader" title="An output">{{ c.name }}</span>
              }
            </div>
            <div class="rows" [style.height.px]="t.rows.length * rowHeight">
              @for (r of shown(); track r.index) {
                <div class="row" role="row" [class.lit]="highlight() && r.lit" [style.top.px]="r.index * rowHeight" [attr.aria-rowindex]="r.index + 2">
                  @for (c of r.cells; track $index) {
                    <span role="cell" [class.input]="c.input" [class.one]="c.one" [class.unsettled]="c.unsettled"
                          [attr.title]="c.unsettled ? 'Does not settle: the circuit oscillates with these inputs' : null">{{ c.text }}</span>
                  }
                </div>
              }
            </div>
          </div>
          @if (exprs().length > 0) {
            <p class="muted">Simplest expressions (' is NOT, · is AND, + is OR):
              <button type="button" class="small" (click)="copyExpressions()">Copy</button></p>
            <pre class="expressions">{{ exprs().join('\\n') }}</pre>
          }
        }
        <div class="buttons">
          @if (t.error) {
            <button type="button" (click)="make()">Make it again</button>
          }
          <button type="button" class="primary" (click)="dialog.close()">Close</button>
        </div>
      }
    </dialog>
  `,
  styles: `
    dialog {
      width: min(640px, 94vw); max-height: 92vh; padding: 18px 20px; color: var(--text); background: var(--panel);
      border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 20px 60px rgb(0 0 0 / 55%);
    }
    dialog[open] { animation: appear 180ms ease-out; }
    dialog::backdrop { background: rgb(0 0 0 / 45%); animation: fade 180ms ease-out; }
    h2 { margin: 0 0 6px; font-size: 17px; }
    p { margin: 0 0 8px; }
    .muted { color: var(--muted); }
    .warning { color: #f6963c; line-height: 1.45; }
    .error { color: #f06464; line-height: 1.45; }
    .options { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 6px 0; }
    .choice { margin-right: 10px; color: var(--text); cursor: pointer; }
    .choice input { accent-color: var(--accent); }
    .buttons { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; align-items: center; margin-top: 12px; }
    .buttons.left { justify-content: flex-start; margin: 6px 0 10px; }
    .primary { background: var(--accent-dim); min-width: 90px; }
    .small { font-size: 12px; padding: 1px 8px; margin-left: 6px; }
    .grid {
      position: relative; height: ${ROW_HEIGHT * (VIEW_ROWS + 1)}px; overflow: auto; background: var(--field);
      border: 1px solid var(--line); border-radius: 6px; font-family: ui-monospace, Consolas, monospace; font-size: 13px;
    }
    .row {
      display: grid; grid-template-columns: var(--columns); height: ${ROW_HEIGHT}px; align-items: center; min-width: max-content;
    }
    .row span { padding: 0 10px; white-space: pre; overflow: hidden; border-right: 1px solid var(--line); }
    .head { position: sticky; top: 0; z-index: 1; background: var(--panel); font-weight: 600; }
    .rows { position: relative; }
    .rows .row { position: absolute; left: 0; right: 0; }
    .rows .row:nth-child(even) { background: rgb(255 255 255 / 3%); }
    .row.lit { background: rgb(60 140 90 / 28%) !important; }
    .input { color: var(--muted); }
    .one { color: #5ad980; }
    .unsettled { color: #f6963c; }
    .expressions {
      margin: 0; padding: 8px 10px; max-height: 140px; overflow: auto; background: var(--field);
      border: 1px solid var(--line); border-radius: 6px; font-size: 13px;
    }
    @keyframes appear { from { opacity: 0; transform: translateY(8px) scale(0.97); } }
    @keyframes fade { from { opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { dialog[open], dialog::backdrop { animation: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TruthTableDialog {
  private readonly service = inject(EditorService);
  private readonly dialogRef = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  protected readonly rowHeight = ROW_HEIGHT;
  protected readonly bases: { value: TableBase; label: string }[] = [
    { value: 'binary', label: 'Binary' },
    { value: 'hex', label: 'Hex' },
    { value: 'decimal', label: 'Decimal' },
  ];
  protected readonly table = signal<TruthTable | null>(null);
  protected readonly what = signal('');
  protected readonly base = signal<TableBase>('binary');
  protected readonly highlight = signal(true);
  protected readonly copied = signal('');
  private readonly scrollTop = signal(0);

  protected readonly bits = computed(() => (this.table() ? inputBits(this.table()!) : 0));
  protected readonly summary = computed(() => {
    const t = this.table();
    if (!t) return '';
    const n = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
    return `${n(t.inputs.length, 'input')} (${n(this.bits(), 'bit')}), ${n(t.outputs.length, 'output')}, ${n(t.rows.length, 'row')}`;
  });
  protected readonly exprs = computed(() => (this.table() ? expressions(this.table()!) : []));

  /** Each column as wide as its name or its widest value (in characters) */
  protected readonly columns = computed(() => {
    const t = this.table();
    if (!t) return '';
    const base = this.base();
    const chars = (width: number) =>
      base === 'binary' ? width : base === 'hex' ? Math.ceil(width / 4) : String(2 ** width - 1).length;
    return [...t.inputs, ...t.outputs].map((c) => `calc(${Math.max(chars(c.width), c.name.length)}ch + 21px)`).join(' ');
  });

  /** The rows in view, and a few more on each side */
  protected readonly shown = computed<ShownRow[]>(() => {
    const t = this.table();
    if (!t || t.error) return [];
    const base = this.base();
    const first = Math.max(0, Math.floor(this.scrollTop() / ROW_HEIGHT) - 4);
    const last = Math.min(t.rows.length, first + VIEW_ROWS + 10);
    const rows: ShownRow[] = [];
    for (let index = first; index < last; index++) {
      const r = t.rows[index];
      const cells = [
        ...r.inputs.map((v, i) => ({ text: cellText(Value.of(v, t.inputs[i].width), base), one: false, input: true, unsettled: false })),
        ...r.outputs.map((v) => ({
          text: r.settled ? cellText(v, base) : '~',
          one: r.settled && v.fullyKnown && v.bits !== 0,
          input: false,
          unsettled: !r.settled,
        })),
      ];
      rows.push({ index, cells, lit: r.settled && r.outputs.some((v) => v.fullyKnown && v.bits !== 0) });
    }
    return rows;
  });

  constructor() {
    effect(() => {
      const dialog = this.dialogRef().nativeElement;
      if (this.service.truthTableOpen() && !dialog.open) {
        this.make();
        dialog.showModal?.();
      } else if (!this.service.truthTableOpen() && dialog.open) {
        dialog.close();
      }
    });
  }

  /** Makes the table of what is on screen (of the selected parts, if any) */
  protected make(): void {
    const editor = this.service.editor;
    const selection = [...editor.selected];
    const circuit = editor.current();
    this.what.set(selection.length > 0 ? 'the selected parts' : circuit.name !== '' ? circuit.name : 'the circuit');
    this.table.set(truthTable(circuit, editor.doc.library, selection));
    this.copied.set('');
    this.scrollTop.set(0);
  }

  protected scrolled(e: Event): void {
    this.scrollTop.set((e.target as HTMLElement).scrollTop);
  }

  protected copy(format: TableFormat): void {
    const t = this.table();
    if (!t) return;
    void navigator.clipboard?.writeText(formatTable(t, format, this.base()));
    this.copied.set(`Copied as ${format === 'text' ? 'text' : format === 'markdown' ? 'Markdown' : 'CSV'}`);
  }

  protected copyExpressions(): void {
    void navigator.clipboard?.writeText(this.exprs().join('\n') + '\n');
    this.copied.set('Copied the expressions');
  }

  protected closed(): void {
    this.service.truthTableOpen.set(false);
  }
}
