/**
 * Truth tables of a circuit: every combination of its inputs (switches, buttons, input pins), the
 * circuit settled after each, and the values of its outputs (LEDs, output pins, probes, hex
 * digits). For one-bit inputs and outputs also the simplest sum-of-products expression of each
 * output (Quine-McCluskey), e.g. "Y = A·B' + A'·B". A port of core/truth_table.cpp; both run the
 * cases in tests/truthtable_cases.json.
 */
import { Circuit, Component, Library } from './circuit';
import { compile } from './compiler';
import { Kind, info } from './components';
import { Simulator } from './simulator';
import { Value, widthMask } from './value';

export const TRUTH_TABLE_MAX_BITS = 16; // at most 65 536 rows
export const TRUTH_TABLE_MAX_TERMS = 8; // expressions for up to 8 one-bit inputs
const SETTLE_BUDGET = 100_000;

export interface TruthColumn {
  component: number;
  name: string; // the label, or "Switch 3" (kind and id) without one
  width: number;
}

export interface TruthRow {
  inputs: number[];
  outputs: Value[];
  settled: boolean; // false: the circuit oscillates with these inputs
}

export interface TruthTable {
  inputs: TruthColumn[]; // top to bottom, then left to right; the first is the high bit
  outputs: TruthColumn[];
  rows: TruthRow[]; // every combination, counting up
  error: string; // why there is no table ('' when there is one)
  sequential: boolean; // it stores values: the outputs can depend on the earlier rows
}

export type TableBase = 'binary' | 'hex' | 'decimal';
export type TableFormat = 'text' | 'markdown' | 'csv';

const INPUTS: ReadonlySet<Kind> = new Set<Kind>(['switch', 'button', 'input_pin']);
const OUTPUTS: ReadonlySet<Kind> = new Set<Kind>(['led', 'output_pin', 'probe', 'hex_display']);
const STORES: ReadonlySet<Kind> = new Set<Kind>([
  'sr_latch', 'd_latch', 'd_flip_flop', 'jk_flip_flop', 't_flip_flop', 'register', 'counter', 'ram', 'clock',
]);

export function inputBits(table: TruthTable): number {
  return table.inputs.reduce((sum, c) => sum + c.width, 0);
}

function columnName(c: Component): string {
  return c.label === '' ? `${info(c.kind).name} ${c.id}` : c.label;
}

/**
 * The table of a circuit (the main one or a chip's inside). With a selection only the selected
 * inputs and outputs are columns (if it has any of each); the other inputs keep their value.
 */
export function truthTable(circuit: Circuit, library: Library, selection: readonly number[] = []): TruthTable {
  const table: TruthTable = { inputs: [], outputs: [], rows: [], error: '', sequential: false };
  let ins = circuit.components.filter((c) => INPUTS.has(c.kind));
  let outs = circuit.components.filter((c) => OUTPUTS.has(c.kind));
  if (selection.length > 0) {
    const keep = (list: Component[]) => (list.some((c) => selection.includes(c.id)) ? list.filter((c) => selection.includes(c.id)) : list);
    ins = keep(ins);
    outs = keep(outs);
  }
  const byPlace = (a: Component, b: Component) => a.pos.y - b.pos.y || a.pos.x - b.pos.x;
  ins.sort(byPlace);
  outs.sort(byPlace);
  table.inputs = ins.map((c) => ({ component: c.id, name: columnName(c), width: c.kind === 'input_pin' ? c.props.width : 1 }));
  table.outputs = outs.map((c) => ({
    component: c.id,
    name: columnName(c),
    width: c.kind === 'led' ? 1 : c.kind === 'hex_display' ? 4 : c.props.width,
  }));
  if (table.inputs.length === 0) return { ...table, error: 'The circuit has no inputs: add switches, buttons or input pins' };
  if (table.outputs.length === 0) return { ...table, error: 'The circuit has no outputs: add LEDs, output pins or probes' };
  const bits = inputBits(table);
  if (bits > TRUTH_TABLE_MAX_BITS) {
    return {
      ...table,
      error: `The inputs have ${bits} bits together; a table can have at most ${TRUTH_TABLE_MAX_BITS} (${2 ** TRUTH_TABLE_MAX_BITS} rows)`,
    };
  }

  const compiled = compile(circuit, library);
  const problem = compiled.diagnostics.find((d) => d.error);
  if (problem) return { ...table, error: 'Fix the problems in the circuit first: ' + problem.message };
  table.sequential = compiled.netlist.prims.some((p) => STORES.has(p.kind));
  const sim = new Simulator(compiled.netlist);
  const prims = table.inputs.map((c) => compiled.prim(c.component));
  const nets = table.outputs.map((c) => compiled.net(c.component, 0));
  // The inputs that are not columns keep the value they have in the circuit
  for (const c of circuit.components) {
    if (!INPUTS.has(c.kind) || table.inputs.some((t) => t.component === c.id)) continue;
    const prim = compiled.prim(c.id);
    if (prim >= 0) sim.setSource(prim, Value.of(c.props.value, sim.prim(prim).source.width));
  }

  for (let row = 0; row < 2 ** bits; row++) {
    const inputs: number[] = [];
    let shift = bits;
    table.inputs.forEach((column, i) => {
      shift -= column.width;
      const v = Math.floor(row / 2 ** shift) & widthMask(column.width);
      inputs.push(v);
      if (prims[i] >= 0) sim.setSource(prims[i], Value.of(v, column.width));
    });
    const settled = sim.settle(SETTLE_BUDGET) === 'stable';
    const outputs = nets.map((net, k) => (net >= 0 ? sim.value(net) : Value.x(table.outputs[k].width)));
    table.rows.push({ inputs, outputs, settled });
  }
  return table;
}

// ------------------------------------------------------------------------------ Quine-McCluskey

interface Implicant {
  value: number; // the bits that are fixed
  mask: number; // 1 = the bit is free (a dash)
}

const covers = (i: Implicant, row: number) => (row & ~i.mask) === i.value;
const popcount = (n: number) => {
  let count = 0;
  for (let v = n; v !== 0; v &= v - 1) count++;
  return count;
};
const key = (i: Implicant) => `${i.value},${i.mask}`;
const byValue = (a: Implicant, b: Implicant) => a.value - b.value || a.mask - b.mask;

function primeImplicants(terms: readonly number[]): Implicant[] {
  let current = new Map<string, Implicant>();
  for (const t of terms) current.set(key({ value: t, mask: 0 }), { value: t, mask: 0 });
  const primes = new Map<string, Implicant>();
  while (current.size > 0) {
    const list = [...current.values()].sort(byValue);
    const next = new Map<string, Implicant>();
    const combined = new Set<string>();
    for (let a = 0; a < list.length; a++) {
      for (let b = a + 1; b < list.length; b++) {
        const diff = list[a].value ^ list[b].value;
        if (list[a].mask === list[b].mask && popcount(diff) === 1) {
          const merged = { value: list[a].value & ~diff, mask: list[a].mask | diff };
          next.set(key(merged), merged);
          combined.add(key(list[a]));
          combined.add(key(list[b]));
        }
      }
    }
    for (const i of list) if (!combined.has(key(i))) primes.set(key(i), i);
    current = next;
  }
  return [...primes.values()].sort(byValue);
}

/** Fewest terms first, then fewest literals */
function cost(cover: readonly Implicant[], n: number): number {
  return cover.length * 64 + cover.reduce((sum, i) => sum + n - popcount(i.mask), 0);
}

/** The cheapest set of primes covering every one: the essential ones, then the rest searched */
function cover(primesIn: Implicant[], onesIn: number[], n: number): Implicant[] {
  let primes = [...primesIn];
  let ones = [...onesIn];
  const chosen: Implicant[] = [];
  let again = true;
  while (again && ones.length > 0) {
    again = false;
    for (const t of ones) {
      const covering = primes.filter((p) => covers(p, t));
      if (covering.length === 1) {
        const e = covering[0];
        chosen.push(e);
        ones = ones.filter((r) => !covers(e, r));
        primes = primes.filter((p) => p !== e);
        again = true;
        break;
      }
    }
  }
  if (ones.length === 0) return chosen;
  primes = primes.filter((p) => ones.some((t) => covers(p, t)));
  if (primes.length <= 20) {
    let best: Implicant[] = [];
    let bestCost = -1;
    for (let subset = 1; subset < 2 ** primes.length; subset++) {
      const pick = primes.filter((_, i) => (subset >> i) & 1);
      if (!ones.every((t) => pick.some((p) => covers(p, t)))) continue;
      const c = cost(pick, n);
      if (bestCost < 0 || c < bestCost) {
        bestCost = c;
        best = pick;
      }
    }
    return [...chosen, ...best];
  }
  while (ones.length > 0) {
    let most = 0;
    let mostScore = -1;
    primes.forEach((p, i) => {
      const score = ones.filter((t) => covers(p, t)).length * 64 + popcount(p.mask);
      if (score > mostScore) {
        mostScore = score;
        most = i;
      }
    });
    const e = primes[most];
    chosen.push(e);
    ones = ones.filter((r) => !covers(e, r));
    primes.splice(most, 1);
  }
  return chosen;
}

/**
 * The simplest sum of products of a function of n variables (names[0] is the high bit of a row
 * number): ones and dontCares are row numbers. "0" and "1" for the constants.
 */
export function minimise(n: number, ones: readonly number[], dontCares: readonly number[], names: readonly string[]): string {
  if (ones.length === 0) return '0';
  const chosen = cover(primeImplicants([...ones, ...dontCares]), [...ones], n);
  // Terms in the order of the variables: A before A' before a term without A, then B and so on
  const rank = (i: Implicant, v: number) => {
    const bit = 1 << (n - 1 - v);
    return i.mask & bit ? 2 : i.value & bit ? 0 : 1;
  };
  chosen.sort((a, b) => {
    for (let v = 0; v < n; v++) if (rank(a, v) !== rank(b, v)) return rank(a, v) - rank(b, v);
    return 0;
  });
  const terms: string[] = [];
  for (const i of chosen) {
    const literals: string[] = [];
    for (let v = 0; v < n; v++) {
      const bit = 1 << (n - 1 - v);
      if (!(i.mask & bit)) literals.push(names[v] + (i.value & bit ? '' : "'"));
    }
    if (literals.length === 0) return '1';
    terms.push(literals.join('·'));
  }
  return terms.join(' + ');
}

/**
 * "Y = A·B' + A'·B" for every one-bit output, when every input is one bit and there are at most
 * TRUTH_TABLE_MAX_TERMS of them; unknown and unsettled rows may be either. Empty otherwise.
 */
export function expressions(table: TruthTable): string[] {
  const n = table.inputs.length;
  if (table.rows.length === 0 || n > TRUTH_TABLE_MAX_TERMS || table.inputs.some((c) => c.width !== 1)) return [];
  const names = table.inputs.map((c) => c.name);
  const result: string[] = [];
  table.outputs.forEach((column, k) => {
    if (column.width !== 1) return;
    const ones: number[] = [];
    const dontCares: number[] = [];
    table.rows.forEach((r, row) => {
      const v = r.outputs[k];
      if (!r.settled || !v.fullyKnown) dontCares.push(row);
      else if (v.bits & 1) ones.push(row);
    });
    result.push(`${column.name} = ${minimise(n, ones, dontCares, names)}`);
  });
  return result;
}

/** One value as the table shows it: "0101", "5", "A"; unknown as "X" */
export function cellText(value: Value, base: TableBase): string {
  if (!value.fullyKnown && (base !== 'binary' || value.isX)) return 'X';
  if (base === 'binary') return value.binary();
  if (base === 'hex') return value.bits.toString(16).toUpperCase();
  return String(value.bits);
}

/** The whole table to copy: aligned text, a Markdown table or CSV */
export function formatTable(table: TruthTable, format: TableFormat, base: TableBase): string {
  const header = [...table.inputs, ...table.outputs].map((c) => c.name);
  const cells = table.rows.map((r) => [
    ...r.inputs.map((v, i) => cellText(Value.of(v, table.inputs[i].width), base)),
    ...r.outputs.map((v) => (r.settled ? cellText(v, base) : '~')),
  ]);
  if (format === 'csv') {
    const quoted = (s: string) => (/[,"\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
    return [header, ...cells].map((line) => line.map(quoted).join(',') + '\n').join('');
  }
  const widths = header.map((h, i) => Math.max(h.length, ...cells.map((line) => line[i].length)));
  const split = table.inputs.length;
  const row = (line: string[]) => {
    if (format === 'markdown') return '|' + line.map((cell, i) => ` ${cell.padEnd(widths[i])} |`).join('') + '\n';
    return line.map((cell, i) => (i === 0 ? '' : i === split ? ' | ' : '  ') + cell.padEnd(widths[i])).join('').trimEnd() + '\n';
  };
  let text = row(header);
  if (format === 'markdown') text += '|' + widths.map((w) => '-'.repeat(w + 2) + '|').join('') + '\n';
  return text + cells.map(row).join('');
}
