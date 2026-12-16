// The properties panel: the settings of the selected part (one undo step per field edit), a wire's
// value, the chip being edited, and the problems in the circuit.
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { Component as Part } from '../engine/circuit';
import { Props, cloneProps, hasProp, info, partWidths } from '../engine/components';
import { css, parseColor, valueColor } from '../canvas/painter';
import { EditorService } from '../editor/editor.service';

const hex2 = (n: number) => n.toString(16).padStart(2, '0');
const toHex = (c: readonly [number, number, number]) => `#${hex2(Math.round(c[0]))}${hex2(Math.round(c[1]))}${hex2(Math.round(c[2]))}`;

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

  /** Live values: the selected wire's value, a memory's contents */
  protected readonly live = computed(() => {
    this.service.frame();
    this.service.changes();
    const v = this.view();
    const e = this.editor;
    if (v.type === 'wire') {
      const value = e.pinValue(v.wire.from.component, v.wire.from.pin);
      return { value: value.binary(), more: value.width > 1 ? `= ${value.hex()} = ${value.decimal()}` : '', color: css(valueColor(value)), memory: [] as string[] };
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
    this.set(c, { data });
    this.done();
  }

  /** A field was left: the next edit is a new undo step */
  protected done(): void {
    this.editor.endEdit();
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
    let count = 0;
    const visit = (components: Part[]) => {
      for (const c of components) if (c.kind === 'chip' && c.props.chip === name) count++;
    };
    visit(this.editor.doc.main.components);
    for (const def of this.editor.doc.library.chips.values()) visit(def.circuit.components);
    return count;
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
