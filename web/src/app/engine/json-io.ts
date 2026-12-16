// Circuit files (.json), the same format as the desktop app: the main circuit and the chips it
// uses; wires name their pins. A port of core/json_io.hpp.

import { Circuit, Document, Library, PinRef, specOf } from './circuit';
import { Kind, Props, defaultProps, hasProp, info, isKind, pinIndex, sanitize } from './components';

const FORMAT_VERSION = 1;

export interface LoadResult {
  ok: boolean;
  error: string;
  warnings: string[];
  document: Document;
}

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function num(j: Json, key: string, fallback: number): number {
  const v = j[key];
  if (v === undefined) return fallback;
  if (typeof v !== 'number') throw new Error(`"${key}" should be a number`);
  return v;
}

function str(j: Json, key: string, fallback: string): string {
  const v = j[key];
  if (v === undefined) return fallback;
  if (typeof v !== 'string') throw new Error(`"${key}" should be a string`);
  return v;
}

function numbers(v: unknown, key: string): number[] {
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'number')) throw new Error(`"${key}" should be a list of numbers`);
  return v as number[];
}

function propsToJson(kind: Kind, p: Props): Json {
  const d = defaultProps(kind);
  const j: Json = {};
  if (hasProp(kind, 'inputs') && p.inputs !== d.inputs) j['inputs'] = p.inputs;
  if (hasProp(kind, 'width') && p.width !== d.width) j['width'] = p.width;
  if (hasProp(kind, 'delay') && p.delay !== d.delay) j['delay'] = p.delay;
  if (hasProp(kind, 'period') && p.period !== d.period) j['period'] = p.period;
  if (hasProp(kind, 'selectBits') && p.selectBits !== d.selectBits) j['selectBits'] = p.selectBits;
  if (hasProp(kind, 'addressBits') && p.addressBits !== d.addressBits) j['addressBits'] = p.addressBits;
  if (hasProp(kind, 'value') && p.value !== d.value) j['value'] = p.value;
  if (hasProp(kind, 'color') && p.color !== '') j['color'] = p.color;
  if (hasProp(kind, 'text') && p.text !== d.text) j['text'] = p.text;
  if (hasProp(kind, 'parts') && p.parts.length > 0) j['parts'] = [...p.parts];
  if (hasProp(kind, 'data')) {
    let used = p.data.length;
    while (used > 0 && p.data[used - 1] === 0) used--;
    if (used > 0) j['data'] = p.data.slice(0, used);
    if (p.source !== '') j['source'] = p.source;
  }
  return j;
}

function propsFromJson(kind: Kind, j: unknown): Props {
  const p = defaultProps(kind);
  if (!isObject(j)) return p;
  p.inputs = num(j, 'inputs', p.inputs);
  p.width = num(j, 'width', p.width);
  p.delay = num(j, 'delay', p.delay);
  p.period = num(j, 'period', p.period);
  p.selectBits = num(j, 'selectBits', p.selectBits);
  p.addressBits = num(j, 'addressBits', p.addressBits);
  p.value = num(j, 'value', p.value) >>> 0;
  p.color = str(j, 'color', p.color);
  p.text = str(j, 'text', p.text);
  if (j['parts'] !== undefined) p.parts = numbers(j['parts'], 'parts');
  if (j['data'] !== undefined) p.data = numbers(j['data'], 'data').map((v) => v >>> 0);
  if (typeof j['source'] === 'string') p.source = j['source'];
  return p;
}

function circuitToJson(circuit: Circuit, library: Library): Json {
  const components = circuit.components.map((c) => {
    const jc: Json = { id: c.id, type: c.kind, x: c.pos.x, y: c.pos.y };
    if (c.rotation !== 0) jc['rotation'] = c.rotation;
    if (c.label !== '') jc['label'] = c.label;
    if (c.kind === 'chip') jc['chip'] = c.props.chip;
    const props = propsToJson(c.kind, c.props);
    if (Object.keys(props).length > 0) jc['props'] = props;
    return jc;
  });
  const pinName = (ref: PinRef): string => {
    const c = circuit.find(ref.component);
    if (!c) return '';
    const spec = specOf(c, library);
    return ref.pin >= 0 && ref.pin < spec.pins.length ? spec.pins[ref.pin].name : '';
  };
  const wires: Json[] = [];
  for (const w of circuit.wires) {
    const from = pinName(w.from);
    const to = pinName(w.to);
    if (from === '' || to === '') continue;
    const jw: Json = { from: [w.from.component, from], to: [w.to.component, to] };
    if (w.bends.length > 0) jw['bends'] = w.bends.map((b) => [b.x, b.y]);
    wires.push(jw);
  }
  const j: Json = { components, wires };
  if (circuit.name !== '') j['name'] = circuit.name;
  const timing: Json[] = [];
  for (const t of circuit.timing) {
    const pin = pinName(t.pin);
    if (pin === '') continue;
    const jt: Json = { pin: [t.pin.component, pin] };
    if (t.name !== '') jt['name'] = t.name;
    timing.push(jt);
  }
  if (timing.length > 0) j['timing'] = timing;
  return j;
}

function componentsFromJson(j: Json, circuit: Circuit, warnings: string[]): void {
  circuit.name = str(j, 'name', '');
  const list = j['components'];
  if (list === undefined) return;
  if (!Array.isArray(list)) throw new Error('"components" should be a list');
  for (const jc of list) {
    if (!isObject(jc)) throw new Error('a component should be an object');
    const type = str(jc, 'type', '');
    if (!isKind(type)) {
      warnings.push(`Unknown component type "${type}" skipped`);
      continue;
    }
    let id = num(jc, 'id', 0);
    if (id <= 0 || circuit.find(id)) id = circuit.nextId;
    const props = propsFromJson(type, jc['props']);
    if (type === 'chip') props.chip = str(jc, 'chip', '');
    sanitize(type, props);
    const rotation = type === 'text' ? 0 : num(jc, 'rotation', 0) & 3;
    circuit.components.push({ id, kind: type, pos: { x: num(jc, 'x', 0), y: num(jc, 'y', 0) }, rotation, label: str(jc, 'label', ''), props });
    circuit.nextId = Math.max(circuit.nextId, id + 1);
  }
}

function wiresFromJson(j: Json, circuit: Circuit, library: Library, warnings: string[]): void {
  const list = j['wires'] ?? [];
  if (!Array.isArray(list)) throw new Error('"wires" should be a list');
  const pinRef = (end: unknown): PinRef => {
    if (!Array.isArray(end) || end.length !== 2 || typeof end[0] !== 'number' || typeof end[1] !== 'string') {
      return { component: -1, pin: -1 };
    }
    const c = circuit.find(end[0]);
    if (!c) return { component: -1, pin: -1 };
    return { component: end[0], pin: pinIndex(specOf(c, library), end[1]) };
  };
  for (const jw of list) {
    if (!isObject(jw)) throw new Error('a wire should be an object');
    const from = pinRef(jw['from']);
    const to = pinRef(jw['to']);
    if (from.pin < 0 || to.pin < 0) {
      warnings.push(`A wire to a missing pin was skipped (${JSON.stringify(jw)})`);
      continue;
    }
    const bends = Array.isArray(jw['bends'])
      ? (jw['bends'] as unknown[]).map((b) => {
          if (!Array.isArray(b) || b.length < 2) throw new Error('a bend should be [x, y]');
          return { x: Number(b[0]), y: Number(b[1]) };
        })
      : [];
    circuit.wires.push({ from, to, bends });
  }
  const timing = j['timing'] ?? [];
  if (!Array.isArray(timing)) throw new Error('"timing" should be a list');
  for (const jt of timing) {
    if (!isObject(jt)) throw new Error('a timing diagram signal should be an object');
    const pin = pinRef(jt['pin']);
    if (pin.pin < 0) {
      warnings.push(`A timing diagram signal of a missing pin was skipped (${JSON.stringify(jt)})`);
      continue;
    }
    circuit.timing.push({ pin, name: str(jt, 'name', '') });
  }
}

function libraryToJson(library: Library): Json {
  const chips: Json = {};
  for (const name of library.names()) {
    const chip = library.find(name)!;
    const jc: Json = { circuit: circuitToJson(chip.circuit, library) };
    if (chip.color !== '') jc['color'] = chip.color;
    if (chip.description !== '') jc['description'] = chip.description;
    chips[name] = jc;
  }
  return chips;
}

export function saveDocument(document: Document): string {
  const j = {
    format: 'logicsim',
    version: FORMAT_VERSION,
    circuit: circuitToJson(document.main, document.library),
    chips: libraryToJson(document.library),
  };
  return JSON.stringify(j, null, '\t') + '\n';
}

/** A chip library on its own (File > Export chips) */
export function saveLibrary(library: Library): string {
  return JSON.stringify({ format: 'logicsim', version: FORMAT_VERSION, chips: libraryToJson(library) }, null, '\t') + '\n';
}

/** Reads a document from parsed JSON (an object like a circuit file) */
export function documentFromJson(j: unknown): LoadResult {
  const result: LoadResult = { ok: false, error: '', warnings: [], document: new Document() };
  try {
    if (!isObject(j) || j['format'] !== 'logicsim') {
      result.error = 'Not a LogicSim circuit file';
      return result;
    }
    if (num(j, 'version', 0) > FORMAT_VERSION) {
      result.warnings.push('The file was saved by a newer version; some parts may be missing');
    }
    const doc = result.document;
    const chips = isObject(j['chips']) ? (j['chips'] as Json) : {};
    // Components of every circuit first: a wire to a chip pin needs that chip's pins
    for (const [name, jc] of Object.entries(chips)) {
      if (!isObject(jc)) throw new Error(`chip "${name}" should be an object`);
      const circuit = new Circuit();
      componentsFromJson(isObject(jc['circuit']) ? jc['circuit'] : {}, circuit, result.warnings);
      doc.library.chips.set(name, { circuit, color: str(jc, 'color', ''), description: str(jc, 'description', '') });
    }
    const main = isObject(j['circuit']) ? (j['circuit'] as Json) : {};
    componentsFromJson(main, doc.main, result.warnings);
    for (const [name, jc] of Object.entries(chips)) {
      wiresFromJson(isObject((jc as Json)['circuit']) ? ((jc as Json)['circuit'] as Json) : {}, doc.library.find(name)!.circuit, doc.library, result.warnings);
    }
    wiresFromJson(main, doc.main, doc.library, result.warnings);
    result.ok = true;
  } catch (e) {
    result.error = `Could not read the file: ${(e as Error).message}`;
    result.document = new Document();
  }
  return result;
}

export function loadDocument(text: string): LoadResult {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: `Could not read the file: ${(e as Error).message}`, warnings: [], document: new Document() };
  }
  return documentFromJson(j);
}

// Kept for parity with the desktop app's names
export { info };
