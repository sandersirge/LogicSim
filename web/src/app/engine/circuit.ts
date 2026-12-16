// The circuit document: placed components, wires between their pins, and a library of chips.
// A port of core/circuit.hpp.

import {
  ComponentSpec, Kind, PinSpec, Props, builtinSpec, cloneProps, defaultProps, pinIndex, propsEqual, sanitize,
} from './components';

export interface Point {
  x: number;
  y: number;
}

export interface Component {
  id: number;
  kind: Kind;
  pos: Point; // top-left corner of the body in grid units (before rotation)
  rotation: number; // quarter turns clockwise, 0..3
  label: string;
  props: Props;
}

export interface PinRef {
  component: number; // component id
  pin: number; // index into the component's pins
}

export interface Wire {
  from: PinRef;
  to: PinRef;
  bends: Point[];
}

/** A signal shown in the timing diagram: the net of a pin, under a name ("" = the pin's own name) */
export interface TimingSignal {
  pin: PinRef;
  name: string;
}

export class Circuit {
  name = '';
  components: Component[] = [];
  wires: Wire[] = [];
  /** The timing diagram's signals, top to bottom */
  timing: TimingSignal[] = [];
  nextId = 1;

  /** Places a component with default settings (or the given ones); returns its id */
  add(kind: Kind, x = 0, y = 0, props: Props = defaultProps(kind), label = ''): number {
    const p = cloneProps(props);
    sanitize(kind, p);
    const id = this.nextId++;
    this.components.push({ id, kind, pos: { x, y }, rotation: 0, label, props: p });
    return id;
  }

  find(id: number): Component | undefined {
    return this.components.find((c) => c.id === id);
  }

  /** Removes the component and every wire (and timing signal) attached to it */
  remove(id: number): void {
    this.components = this.components.filter((c) => c.id !== id);
    this.wires = this.wires.filter((w) => w.from.component !== id && w.to.component !== id);
    this.timing = this.timing.filter((t) => t.pin.component !== id);
  }

  clone(): Circuit {
    const c = new Circuit();
    c.name = this.name;
    c.nextId = this.nextId;
    c.components = this.components.map(cloneComponent);
    c.wires = this.wires.map(cloneWire);
    c.timing = this.timing.map((t) => ({ pin: { ...t.pin }, name: t.name }));
    return c;
  }
}

export function cloneComponent(c: Component): Component {
  return { ...c, pos: { ...c.pos }, props: cloneProps(c.props) };
}

export function cloneWire(w: Wire): Wire {
  return { from: { ...w.from }, to: { ...w.to }, bends: w.bends.map((b) => ({ ...b })) };
}

export interface ChipDef {
  circuit: Circuit;
  color: string; // "#RRGGBB", "" = default
  description: string;
}

export class Library {
  chips = new Map<string, ChipDef>();

  find(name: string): ChipDef | undefined {
    return this.chips.get(name);
  }

  /** Chip names in sorted order (as the desktop app keeps them) */
  names(): string[] {
    return [...this.chips.keys()].sort(byteOrder);
  }

  /** Whether the named chip contains the other one, directly or deeper */
  uses(chip: string, other: string): boolean {
    const seen = new Set<string>();
    const todo = [chip];
    while (todo.length > 0) {
      const name = todo.pop()!;
      const def = this.find(name);
      if (!def || seen.has(name)) continue;
      seen.add(name);
      for (const c of def.circuit.components) {
        if (c.kind === 'chip') {
          if (c.props.chip === other) return true;
          todo.push(c.props.chip);
        }
      }
    }
    return false;
  }

  clone(): Library {
    const l = new Library();
    for (const [name, def] of this.chips) {
      l.chips.set(name, { ...def, circuit: def.circuit.clone() });
    }
    return l;
  }
}

export class Document {
  main = new Circuit();
  library = new Library();

  clone(): Document {
    const d = new Document();
    d.main = this.main.clone();
    d.library = this.library.clone();
    return d;
  }
}

/** Sorts strings by their UTF-8 bytes, like std::string comparison */
export function byteOrder(a: string, b: string): number {
  const ea = utf8(a);
  const eb = utf8(b);
  for (let i = 0; i < Math.min(ea.length, eb.length); i++) {
    if (ea[i] !== eb[i]) return ea[i] - eb[i];
  }
  return ea.length - eb.length;
}

const encoder = new TextEncoder();
function utf8(s: string): Uint8Array {
  return encoder.encode(s);
}

/** A chip's pins: its input and output pin components (indices), each list top to bottom, then left to right */
export function chipPorts(circuit: Circuit): { inputs: number[]; outputs: number[] } {
  const inputs: number[] = [];
  const outputs: number[] = [];
  circuit.components.forEach((c, i) => {
    if (c.kind === 'input_pin') inputs.push(i);
    else if (c.kind === 'output_pin') outputs.push(i);
  });
  const byPosition = (a: number, b: number) => {
    const pa = circuit.components[a].pos;
    const pb = circuit.components[b].pos;
    return pa.y !== pb.y ? pa.y - pb.y : pa.x - pb.x;
  };
  inputs.sort(byPosition); // Array.prototype.sort is stable
  outputs.sort(byPosition);
  return { inputs, outputs };
}

/** Layout of a chip instance: inputs on the left, outputs on the right, named after the pin labels */
export function chipSpec(chip: ChipDef, name: string): ComponentSpec {
  const ports = chipPorts(chip.circuit);
  const rows = Math.max(ports.inputs.length, ports.outputs.length);
  const longest = (list: number[]) => Math.max(0, ...list.map((i) => utf8(chip.circuit.components[i].label).length));
  const textWidth = Math.max(utf8(name).length, longest(ports.inputs) + longest(ports.outputs) + 2);
  const w = Math.min(Math.max(Math.floor((textWidth + 1) / 2) + 1, 3), 16);
  const spec: ComponentSpec = { w, h: Math.max(rows + 1, 2), pins: [] };
  const used = new Set<string>();
  const addPin = (index: number, output: boolean, row: number, number: number) => {
    const c = chip.circuit.components[index];
    let pinName = c.label === '' ? `${output ? 'out' : 'in'}${number}` : c.label;
    while (used.has(pinName)) pinName += "'";
    used.add(pinName);
    const pin: PinSpec = { name: pinName, output, width: c.props.width, x: output ? w : 0, y: row };
    spec.pins.push(pin);
  };
  ports.inputs.forEach((index, i) => addPin(index, false, i + 1, i));
  ports.outputs.forEach((index, i) => addPin(index, true, i + 1, i));
  return spec;
}

/** Layout of any component (chips come from the library; an unknown chip has no pins) */
export function specOf(component: Component, library: Library): ComponentSpec {
  if (component.kind !== 'chip') return builtinSpec(component.kind, component.props);
  const chip = library.find(component.props.chip);
  if (!chip) return { w: 4, h: 2, pins: [] };
  return chipSpec(chip, component.props.chip);
}

/** Adds a wire between two pins given by name; false (and nothing added) if a pin does not exist */
export function connect(circuit: Circuit, library: Library, fromId: number, fromPin: string, toId: number, toPin: string): boolean {
  const from = circuit.find(fromId);
  const to = circuit.find(toId);
  if (!from || !to) return false;
  const a = pinIndex(specOf(from, library), fromPin);
  const b = pinIndex(specOf(to, library), toPin);
  if (a < 0 || b < 0) return false;
  circuit.wires.push({ from: { component: fromId, pin: a }, to: { component: toId, pin: b }, bends: [] });
  return true;
}

// --------------------------------------------------------------------------- Chip commands

/** The ids of a chip circuit's input and output pin components, in the order of the chip's pins */
export function portIds(circuit: Circuit): number[] {
  const ports = chipPorts(circuit);
  return [...ports.inputs, ...ports.outputs].map((i) => circuit.components[i].id);
}

function forEachCircuit(doc: Document, f: (c: Circuit) => void): void {
  f(doc.main);
  for (const def of doc.library.chips.values()) f(def.circuit);
}

function sameComponents(a: Component[], b: Component[]): boolean {
  return a.length === b.length && a.every((c, i) => {
    const d = b[i];
    return c.id === d.id && c.kind === d.kind && c.pos.x === d.pos.x && c.pos.y === d.pos.y &&
      c.rotation === d.rotation && c.label === d.label && propsEqual(c.props, d.props);
  });
}

function sameWires(a: Wire[], b: Wire[]): boolean {
  return a.length === b.length && a.every((w, i) => {
    const v = b[i];
    return w.from.component === v.from.component && w.from.pin === v.from.pin && w.to.component === v.to.component &&
      w.to.pin === v.to.pin && w.bends.length === v.bends.length &&
      w.bends.every((p, k) => p.x === v.bends[k].x && p.y === v.bends[k].y);
  });
}

function sameChip(a: ChipDef, b: ChipDef): boolean {
  return a.color === b.color && a.description === b.description &&
    sameComponents(a.circuit.components, b.circuit.components) && sameWires(a.circuit.wires, b.circuit.wires);
}

/** After the pins of chip `name` changed (they were `before`): wires to its instances follow them */
export function remapChipPins(doc: Document, name: string, before: number[]): void {
  const def = doc.library.find(name);
  if (!def) return;
  const after = portIds(def.circuit);
  if (after.length === before.length && after.every((v, i) => v === before[i])) return;
  const moved = before.map((id) => after.indexOf(id));
  forEachCircuit(doc, (circuit) => {
    const follow = (ref: PinRef): boolean => {
      const c = circuit.find(ref.component);
      if (!c || c.kind !== 'chip' || c.props.chip !== name) return true;
      if (ref.pin < 0 || ref.pin >= moved.length) return false;
      ref.pin = moved[ref.pin];
      return ref.pin >= 0;
    };
    circuit.wires = circuit.wires.filter((w) => {
      const from = follow(w.from);
      const to = follow(w.to);
      return from && to;
    });
  });
}

/** A chip made of the given components and the wires between them, moved to start near (0, 0) */
export function chipFromSelection(circuit: Circuit, ids: Set<number>): ChipDef {
  const inside = new Circuit();
  let minX = Number.MAX_SAFE_INTEGER;
  let minY = Number.MAX_SAFE_INTEGER;
  for (const c of circuit.components) {
    if (ids.has(c.id)) {
      minX = Math.min(minX, c.pos.x);
      minY = Math.min(minY, c.pos.y);
    }
  }
  const dx = 2 - minX;
  const dy = 2 - minY;
  for (const c of circuit.components) {
    if (ids.has(c.id)) {
      const copy = cloneComponent(c);
      copy.pos = { x: c.pos.x + dx, y: c.pos.y + dy };
      inside.components.push(copy);
      inside.nextId = Math.max(inside.nextId, c.id + 1);
    }
  }
  for (const w of circuit.wires) {
    if (ids.has(w.from.component) && ids.has(w.to.component)) {
      const copy = cloneWire(w);
      copy.bends = copy.bends.map((b) => ({ x: b.x + dx, y: b.y + dy }));
      inside.wires.push(copy);
    }
  }
  return { circuit: inside, color: '', description: '' };
}

export function countInstances(doc: Document, name: string): number {
  let count = 0;
  forEachCircuit(doc, (circuit) => {
    for (const c of circuit.components) if (c.kind === 'chip' && c.props.chip === name) count++;
  });
  return count;
}

/** Renames a chip and all its instances; false if the new name is empty or taken */
export function renameChip(doc: Document, from: string, to: string): boolean {
  const def = doc.library.find(from);
  if (to === '' || !def || doc.library.find(to)) return false;
  doc.library.chips.delete(from);
  if (def.circuit.name === from) def.circuit.name = to;
  doc.library.chips.set(to, def);
  forEachCircuit(doc, (circuit) => {
    for (const c of circuit.components) if (c.kind === 'chip' && c.props.chip === from) c.props.chip = to;
  });
  return true;
}

/** Adds the chips of another library; a different chip with a taken name gets "Name (2)" */
export function mergeLibrary(into: Library, from: Library): string[] {
  const messages: string[] = [];
  const renamed = new Map<string, string>();
  const seen = new Set<string>();
  const add = (name: string): void => {
    if (seen.has(name)) return;
    seen.add(name);
    const def = from.find(name)!;
    for (const c of def.circuit.components) {
      if (c.kind === 'chip' && from.find(c.props.chip)) add(c.props.chip);
    }
    const copy: ChipDef = { ...def, circuit: def.circuit.clone() };
    for (const c of copy.circuit.components) {
      const target = renamed.get(c.props.chip);
      if (c.kind === 'chip' && target !== undefined) c.props.chip = target;
    }
    let target = name;
    const existing = into.find(name);
    if (existing) {
      if (sameChip(existing, copy)) {
        renamed.set(name, name);
        return;
      }
      for (let n = 2; into.find((target = `${name} (${n})`)); n++) {
        // next number
      }
      messages.push(`A different chip called "${name}" is already here; the imported one is called "${target}"`);
    }
    renamed.set(name, target);
    if (copy.circuit.name === name) copy.circuit.name = target;
    into.chips.set(target, copy);
  };
  for (const name of from.names()) add(name);
  return messages;
}
