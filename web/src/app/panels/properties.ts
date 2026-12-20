// The properties panel: the settings of the selected part (one undo step per field edit), a wire's
// value, the chip being edited, and the problems in the circuit.
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';

import { INSTRUCTIONS, WORD_BITS, assemble, errorText, listing } from '../engine/assembler';
import { Component as Part, countInstances } from '../engine/circuit';
import { Props, cloneProps, hasProp, info, partWidths } from '../engine/components';
import { css, parseColor, valueTextColor } from '../canvas/painter';
import { EditorService } from '../editor/editor.service';

const hex2 = (n: number) => n.toString(16).padStart(2, '0');
const toHex = (c: readonly [number, number, number]) => `#${hex2(Math.round(c[0]))}${hex2(Math.round(c[1]))}${hex2(Math.round(c[2]))}`;

/** The selected ROM's tabs: which one shows, the assembly being edited, what Assemble found wrong */
interface RomState {
  id: number;
  tab: 'contents' | 'assembly';
  text: string;
  errors: string[];
  instructions: boolean;
}

const INSTRUCTION_TABLE =
  INSTRUCTIONS.map((ins, i) => `${i.toString(16).toUpperCase()}  ${(ins.name + (ins.operand === 'number' ? ' n' : ins.operand === 'address' ? ' a' : '')).padEnd(7)}${ins.what}`).join('\n') +
  '\n\nloop:  a label     ; a comment\n.byte 0x123  a raw word\nNumbers: 12, 0x0C, 0b1100';

@Component({
  selector: 'app-properties',
  templateUrl: './properties.html',
  styleUrl: './properties.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Properties {
  protected readonly service = inject(EditorService);
  private readonly editor = this.service.editor;

  /** What the panel shows */
  protected readonly view = computed(() => {
    this.service.changes();
    const e = this.editor;
    if (e.selected.size > 1) return { type: 'many' as const, count: e.selected.size };
    if (e.selected.size === 1) {
      const c = e.current().find([...e.selected][0]);
      if (c) return { type: 'part' as const, part: c };
    }
    if (e.selectedWire >= 0 && e.selectedWire < e.current().wires.length) return { type: 'wire' as const, wire: e.current().wires[e.selectedWire] };
    if (e.editPath.length > 0) return { type: 'chip' as const, name: e.editPath[e.editPath.length - 1] };
    return { type: 'none' as const };
  });

  protected readonly problems = computed(() => {
    this.service.changes();
    return this.editor.compiled.diagnostics.filter((d) => d.error).map((d) => d.message);
  });
  protected readonly overlaps = computed(() => (this.service.changes(), this.editor.overlaps.length));
  /** Shared wires driven to different values now */
  protected readonly conflicts = computed(() => (this.service.changes(), this.service.frame(), this.editor.sim.conflicts().length));

  /** Live values: the selected wire's value, a memory's contents */
  protected readonly live = computed(() => {
    this.service.frame();
    this.service.changes();
    const v = this.view();
    const e = this.editor;
    if (v.type === 'wire') {
      const value = e.pinValue(v.wire.from.component, v.wire.from.pin);
      return { value: value.binary(), more: value.width > 1 ? `= ${value.hex()} = ${value.decimal()}` : '', color: css(valueTextColor(value)), memory: [] as string[] };
    }
    if (v.type === 'part' && (v.part.kind === 'ram' || v.part.kind === 'rom')) {
      const prim = e.compiled.prim(v.part.id);
      if (prim < 0) return null;
      const memory = e.sim.prim(prim).memory;
      const rows: string[] = [];
      for (let i = 0; i < memory.length && i < 4096; i += 4) {
        rows.push(`${i.toString(16).toUpperCase().padStart(4, '0')}: ${memory.slice(i, i + 4).map((m) => m.hex().slice(2)).join(' ')}`);
      }
      return { value: '', more: '', color: '', memory: rows };
    }
    return null;
  });

  protected readonly info = info;
  protected readonly has = hasProp;
  protected readonly wordBits = WORD_BITS;
  protected readonly instructionTable = INSTRUCTION_TABLE;

  /** The selected ROM's tabs; a ROM that holds a program opens on Assembly */
  protected readonly rom = signal<RomState>({ id: -1, tab: 'contents', text: '', errors: [], instructions: false });

  constructor() {
    effect(() => {
      const v = this.view();
      if (v.type !== 'part' || v.part.kind !== 'rom' || v.part.id === this.rom().id) return;
      const source = v.part.props.source;
      this.rom.set({ id: v.part.id, tab: source !== '' ? 'assembly' : 'contents', text: source, errors: [], instructions: false });
    });
  }

  protected title(c: Part): string {
    return c.kind === 'chip' ? c.props.chip : info(c.kind).name;
  }
  protected locked(c: Part): boolean {
    return this.editor.isLocked(c.id);
  }
  protected chipDescription(c: Part): string {
    return this.editor.doc.library.find(c.props.chip)?.description ?? '';
  }
  protected chipExists(c: Part): boolean {
    return this.editor.doc.library.find(c.props.chip) !== undefined;
  }
  protected diagnostics(c: Part): string[] {
    return this.editor.compiled.diagnostics.filter((d) => d.component === c.id).map((d) => d.message);
  }
  protected minWidth(c: Part): number {
    return c.kind === 'splitter' || c.kind === 'merger' ? 2 : 1;
  }
  protected hexValue(c: Part): string {
    return (c.props.value >>> 0).toString(16).toUpperCase();
  }
  protected color(c: Part): string {
    return toHex(parseColor(c.props.color, [255, 70, 60]));
  }
  protected parts(c: Part): string {
    return partWidths(c.props).join(',');
  }
  /** The words as instructions, up to the last one that is not 0 */
  protected listing(c: Part): string {
    let used = c.props.data.length;
    while (used > 0 && c.props.data[used - 1] === 0) used--;
    return listing(c.props.data.slice(0, used)).trimEnd();
  }
  protected data(c: Part): string {
    return c.props.data.map((d, i) => d.toString(16).toUpperCase() + (i % 8 === 7 ? '\n' : ' ')).join('').trim();
  }

  // ---------------------------------------------------------------------------------- Editing

  protected setLabel(c: Part, label: string): void {
    this.service.act((e) => e.editComponent(c.id, label, c.props));
  }

  protected set(c: Part, change: Partial<Props>): void {
    const props = { ...cloneProps(c.props), ...change };
    this.service.act((e) => e.editComponent(c.id, c.label, props));
  }

  protected setNumber(c: Part, name: 'inputs' | 'width' | 'selectBits' | 'addressBits' | 'delay' | 'period', text: string): void {
    const n = Number.parseInt(text, 10);
    if (Number.isFinite(n)) this.set(c, { [name]: n });
  }

  protected setHex(c: Part, text: string): void {
    if (/^[0-9a-f]{1,8}$/i.test(text.trim())) this.set(c, { value: Number.parseInt(text.trim(), 16) >>> 0 });
  }

  protected setParts(c: Part, text: string): void {
    const parts = text.split(',').map((s) => Number.parseInt(s.trim(), 10)).filter((n) => Number.isFinite(n));
    this.set(c, { parts });
    this.done();
  }

  protected setData(c: Part, text: string): void {
    const data = text.split(/\s+/).filter((w) => /^[0-9a-f]+$/i.test(w)).map((w) => Number.parseInt(w, 16) >>> 0);
    // The words were changed by hand: the assembly no longer says what they are
    this.set(c, { data, source: '' });
    this.done();
  }

  protected setTab(tab: RomState['tab']): void {
    this.rom.update((r) => ({ ...r, tab }));
  }
  protected setAssembly(text: string): void {
    this.rom.update((r) => ({ ...r, text }));
  }
  protected toggleInstructions(): void {
    this.rom.update((r) => ({ ...r, instructions: !r.instructions }));
  }

  /** Writes the program into the ROM: one undo step */
  protected assemble(c: Part): void {
    const text = this.rom().text;
    const result = assemble(text, 1 << c.props.addressBits);
    this.rom.update((r) => ({ ...r, errors: result.errors.map(errorText) }));
    if (result.errors.length > 0) return;
    this.set(c, { data: result.words, source: text });
    this.done();
  }

  /** A field was left: the next edit is a new undo step */
  protected done(): void {
    this.editor.endEdit();
  }

  protected canShowSignal(c: Part): boolean {
    return this.editor.editPath.length === 0 && c.kind !== 'text' && c.kind !== 'tunnel';
  }
  protected showSignal(c: Part): void {
    this.service.act((e) => e.addSignalOf(c.id));
    this.service.timingOpen.set(true);
  }

  protected rotate(): void {
    this.service.act((e) => e.rotateSelection());
  }
  protected remove(): void {
    this.service.act((e) => e.deleteSelection());
  }
  protected openChip(c: Part): void {
    this.service.act((e) => e.enterChip(c.props.chip));
  }

  // ------------------------------------------------------------------------- The chip being edited

  protected chipColor(name: string): string {
    return toHex(parseColor(this.editor.doc.library.find(name)?.color ?? '', [52, 70, 104]));
  }
  protected chipText(name: string): string {
    return this.editor.doc.library.find(name)?.description ?? '';
  }
  protected uses(name: string): number {
    return countInstances(this.editor.doc, name);
  }
  protected rename(input: HTMLInputElement): void {
    const ok = this.service.act((e) => e.renameCurrentChip(input.value.trim()));
    if (!ok) input.value = this.editor.editPath[this.editor.editPath.length - 1];
  }
  protected editChip(change: { color?: string; description?: string }): void {
    this.service.act((e) => e.editCurrentChip(change));
  }
  protected back(): void {
    this.service.act((e) => e.leaveTo(e.editPath.length - 1));
  }
  protected backLabel(): string {
    const path = this.editor.editPath;
    return `Back to ${path.length > 1 ? path[path.length - 2] : 'the circuit'}`;
  }
}
