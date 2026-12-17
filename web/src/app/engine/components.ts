// The built-in component kinds, their settings (Props) and their pin layout. A port of
// core/components.hpp. Kinds are named by their id in circuit files ("and", "d_flip_flop").
// Layouts are in grid units with the component facing east: inputs on the left edge (x = 0),
// outputs on the right edge (x = w), control pins on the top (y = 0) or bottom (y = h).

import { MAX_WIDTH, widthMask } from './value';

export const KINDS = [
  'and', 'or', 'not', 'nand', 'nor', 'xor', 'xnor', 'buffer', 'tri_state',
  'switch', 'button', 'constant', 'clock', 'led', 'seven_segment', 'hex_display', 'probe',
  'input_pin', 'output_pin',
  'splitter', 'merger', 'tunnel', 'pull_up', 'pull_down', 'text',
  'mux', 'demux', 'decoder', 'priority_encoder',
  'sr_latch', 'd_latch', 'd_flip_flop', 'jk_flip_flop', 't_flip_flop',
  'register', 'counter', 'ram', 'rom',
  'adder', 'comparator', 'alu',
  'chip',
] as const;
export type Kind = (typeof KINDS)[number];

export type Category =
  | 'Gates' | 'Input / output' | 'Wiring' | 'Plexers' | 'Flip-flops' | 'Memory' | 'Arithmetic' | 'Chips';
export const CATEGORIES: Category[] = [
  'Gates', 'Input / output', 'Wiring', 'Plexers', 'Flip-flops', 'Memory', 'Arithmetic', 'Chips',
];

/** Settings of a component; each kind uses some of them (see KindInfo.props) */
export interface Props {
  inputs: number; // gates: number of inputs (2..8)
  width: number; // data width in bits (1..32)
  delay: number; // propagation delay in ticks
  period: number; // clock: ticks per full cycle (even, >= 2)
  selectBits: number; // mux, demux, decoder, priority encoder (1..5)
  addressBits: number; // RAM, ROM (1..16)
  value: number; // constant value; switch and input pin state
  color: string; // LED and chip colour, "#RRGGBB" ("" = default)
  text: string; // tunnel name, text label
  chip: string; // chip kind name
  parts: number[]; // splitter / merger part widths, low bits first ([] = all 1)
  data: number[]; // ROM contents
  source: string; // ROM: the program as assembly text, if it was assembled
}

export type PropName =
  | 'inputs' | 'width' | 'delay' | 'period' | 'selectBits' | 'addressBits' | 'value' | 'color' | 'text'
  | 'parts' | 'data';

export interface KindInfo {
  kind: Kind;
  name: string; // shown in the toolbox
  category: Category;
  props: PropName[]; // the settings it has
  tooltip: string;
}

const GATE: PropName[] = ['inputs', 'width', 'delay'];

const INFO: KindInfo[] = [
  { kind: 'and', name: 'AND', category: 'Gates', props: GATE, tooltip: '1 when every input is 1' },
  { kind: 'or', name: 'OR', category: 'Gates', props: GATE, tooltip: '1 when any input is 1' },
  { kind: 'not', name: 'NOT', category: 'Gates', props: ['width', 'delay'], tooltip: 'Inverts its input' },
  { kind: 'nand', name: 'NAND', category: 'Gates', props: GATE, tooltip: '0 when every input is 1' },
  { kind: 'nor', name: 'NOR', category: 'Gates', props: GATE, tooltip: '0 when any input is 1' },
  { kind: 'xor', name: 'XOR', category: 'Gates', props: GATE, tooltip: '1 when an odd number of inputs are 1' },
  { kind: 'xnor', name: 'XNOR', category: 'Gates', props: GATE, tooltip: '1 when an even number of inputs are 1' },
  { kind: 'buffer', name: 'Buffer', category: 'Gates', props: ['width', 'delay'], tooltip: 'Passes its input on after a delay' },
  { kind: 'tri_state', name: 'Tri-state buffer', category: 'Gates', props: ['width', 'delay'], tooltip: 'Passes its input on while EN is 1, else lets go of the wire (Z)' },

  { kind: 'switch', name: 'Switch', category: 'Input / output', props: ['value'], tooltip: 'Click to turn on or off' },
  { kind: 'button', name: 'Button', category: 'Input / output', props: [], tooltip: '1 while held down' },
  { kind: 'constant', name: 'Constant', category: 'Input / output', props: ['width', 'value'], tooltip: 'A fixed value' },
  { kind: 'clock', name: 'Clock', category: 'Input / output', props: ['period'], tooltip: 'Toggles on its own' },
  { kind: 'led', name: 'LED', category: 'Input / output', props: ['color'], tooltip: 'Lights up on 1' },
  { kind: 'seven_segment', name: '7-segment', category: 'Input / output', props: ['color'], tooltip: 'Segments a-g and the dot' },
  { kind: 'hex_display', name: 'Hex digit', category: 'Input / output', props: ['color'], tooltip: 'Shows a 4-bit value as 0-F' },
  { kind: 'probe', name: 'Probe', category: 'Input / output', props: ['width'], tooltip: 'Shows the value on a wire' },
  { kind: 'input_pin', name: 'Input pin', category: 'Input / output', props: ['width', 'value'], tooltip: 'An input of a chip; at the top level a clickable input' },
  { kind: 'output_pin', name: 'Output pin', category: 'Input / output', props: ['width'], tooltip: 'An output of a chip' },

  { kind: 'splitter', name: 'Splitter', category: 'Wiring', props: ['width', 'parts'], tooltip: 'Splits a bus into parts' },
  { kind: 'merger', name: 'Merger', category: 'Wiring', props: ['width', 'parts'], tooltip: 'Joins parts into a bus' },
  { kind: 'tunnel', name: 'Tunnel', category: 'Wiring', props: ['width', 'text'], tooltip: 'Tunnels with the same name are connected' },
  { kind: 'pull_up', name: 'Pull-up', category: 'Wiring', props: ['width'], tooltip: 'Makes a wire 1 while nothing drives it' },
  { kind: 'pull_down', name: 'Pull-down', category: 'Wiring', props: ['width'], tooltip: 'Makes a wire 0 while nothing drives it' },
  { kind: 'text', name: 'Text', category: 'Wiring', props: ['text'], tooltip: 'A note on the canvas' },

  { kind: 'mux', name: 'Multiplexer', category: 'Plexers', props: ['width', 'selectBits', 'delay'], tooltip: 'Passes the selected input on' },
  { kind: 'demux', name: 'Demultiplexer', category: 'Plexers', props: ['width', 'selectBits', 'delay'], tooltip: 'Sends the input to the selected output' },
  { kind: 'decoder', name: 'Decoder', category: 'Plexers', props: ['selectBits', 'delay'], tooltip: 'Sets the selected output to 1' },
  { kind: 'priority_encoder', name: 'Priority encoder', category: 'Plexers', props: ['selectBits', 'delay'], tooltip: 'The number of the highest input that is 1' },

  { kind: 'sr_latch', name: 'SR latch', category: 'Flip-flops', props: ['delay'], tooltip: 'S sets, R resets' },
  { kind: 'd_latch', name: 'D latch', category: 'Flip-flops', props: ['delay'], tooltip: 'Follows D while EN is 1' },
  { kind: 'd_flip_flop', name: 'D flip-flop', category: 'Flip-flops', props: ['delay'], tooltip: 'Stores D on a rising clock edge' },
  { kind: 'jk_flip_flop', name: 'JK flip-flop', category: 'Flip-flops', props: ['delay'], tooltip: 'J sets, K resets, both toggle (on a rising edge)' },
  { kind: 't_flip_flop', name: 'T flip-flop', category: 'Flip-flops', props: ['delay'], tooltip: 'Toggles on a rising edge when T is 1' },

  { kind: 'register', name: 'Register', category: 'Memory', props: ['width', 'delay'], tooltip: 'Stores D on a rising edge when EN is 1' },
  { kind: 'counter', name: 'Counter', category: 'Memory', props: ['width', 'delay'], tooltip: 'Counts up on a rising edge; LD loads D' },
  { kind: 'ram', name: 'RAM', category: 'Memory', props: ['width', 'addressBits', 'delay'], tooltip: 'Writes D at address A on a rising edge when WE is 1' },
  { kind: 'rom', name: 'ROM', category: 'Memory', props: ['width', 'addressBits', 'data', 'delay'], tooltip: 'Fixed contents' },

  { kind: 'adder', name: 'Adder', category: 'Arithmetic', props: ['width', 'delay'], tooltip: 'S = A + B + Cin, with the carry out' },
  { kind: 'comparator', name: 'Comparator', category: 'Arithmetic', props: ['width', 'delay'], tooltip: 'A < B, A = B and A > B (unsigned)' },
  { kind: 'alu', name: 'ALU', category: 'Arithmetic', props: ['width', 'delay'], tooltip: 'OP 0 add, 1 subtract, 2 and, 3 or, 4 xor, 5 not A, 6 shift A left, 7 pass B; flags C, Z, N' },

  { kind: 'chip', name: 'Chip', category: 'Chips', props: [], tooltip: 'A custom chip' },
];

const BY_KIND = new Map<Kind, KindInfo>(INFO.map((i) => [i.kind, i]));

export function allKinds(): readonly KindInfo[] {
  return INFO;
}

export function info(kind: Kind): KindInfo {
  return BY_KIND.get(kind)!;
}

export function isKind(id: string): id is Kind {
  return BY_KIND.has(id as Kind);
}

export function hasProp(kind: Kind, prop: PropName): boolean {
  return info(kind).props.includes(prop);
}

/** Default settings for a newly placed component of this kind */
export function defaultProps(kind: Kind): Props {
  const p: Props = {
    inputs: 2, width: 1, delay: 1, period: 8, selectBits: 1, addressBits: 4, value: 0,
    color: '', text: '', chip: '', parts: [], data: [], source: '',
  };
  switch (kind) {
    case 'splitter':
    case 'merger':
      p.width = 4;
      p.delay = 0;
      break;
    case 'switch': case 'button': case 'constant': case 'clock': case 'input_pin': case 'led':
    case 'seven_segment': case 'hex_display': case 'probe': case 'output_pin': case 'tunnel': case 'text':
    case 'pull_up': case 'pull_down': case 'chip':
      p.delay = 0;
      break;
    case 'register': case 'counter': case 'ram': case 'rom': case 'adder': case 'comparator': case 'alu':
      p.width = 4;
      break;
    default:
      break;
  }
  if (kind === 'text') p.text = 'Text';
  if (kind === 'tunnel') p.text = 'A';
  return p;
}

export function cloneProps(p: Props): Props {
  return { ...p, parts: [...p.parts], data: [...p.data] };
}

export function propsEqual(a: Props, b: Props): boolean {
  return (
    a.inputs === b.inputs && a.width === b.width && a.delay === b.delay && a.period === b.period &&
    a.selectBits === b.selectBits && a.addressBits === b.addressBits && a.value === b.value &&
    a.color === b.color && a.text === b.text && a.chip === b.chip &&
    a.parts.length === b.parts.length && a.parts.every((v, i) => v === b.parts[i]) &&
    a.data.length === b.data.length && a.data.every((v, i) => v === b.data[i]) && a.source === b.source
  );
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(Math.trunc(v), lo), hi);

/** Clamp settings into their valid ranges (after loading or editing); changes p */
export function sanitize(kind: Kind, p: Props): void {
  p.inputs = clamp(p.inputs, 2, 8);
  p.width = clamp(p.width, 1, MAX_WIDTH);
  p.selectBits = clamp(p.selectBits, 1, 5);
  p.addressBits = clamp(p.addressBits, 1, 16);
  p.period = clamp(p.period, 2, 1 << 20);
  p.period += p.period % 2;
  p.delay = hasProp(kind, 'delay') ? clamp(p.delay, 1, 1000) : 0;
  if (!hasProp(kind, 'width')) p.width = 1;
  if (kind === 'hex_display') p.width = 4;
  if (kind === 'switch') p.value &= 1;
  p.value = (p.value & widthMask(p.width)) >>> 0;
  if (kind === 'splitter' || kind === 'merger') {
    p.width = Math.max(p.width, 2);
    const parts = partWidths(p);
    p.parts = parts.every((w) => w === 1) ? [] : parts;
  }
  if (kind === 'rom') {
    const size = 1 << p.addressBits;
    const data = p.data.slice(0, size);
    while (data.length < size) data.push(0);
    p.data = data.map((w) => (w & widthMask(p.width)) >>> 0);
  } else {
    p.data = [];
    p.source = '';
  }
}

/** Splitter/merger part widths (Props.parts or, when empty or not adding up, all 1) */
export function partWidths(p: Props): number[] {
  const width = Math.max(p.width, 1);
  const valid = p.parts.length > 0 && p.parts.every((w) => w >= 1) && p.parts.reduce((a, b) => a + b, 0) === width;
  return valid ? [...p.parts] : new Array<number>(width).fill(1);
}

export interface PinSpec {
  name: string;
  output: boolean;
  width: number;
  x: number;
  y: number;
  /** Value used when nothing is connected (optional control pins); undefined = reads X */
  floating?: number;
}

export interface ComponentSpec {
  w: number;
  h: number;
  pins: PinSpec[];
}

export function pinIndex(spec: ComponentSpec, name: string): number {
  return spec.pins.findIndex((p) => p.name === name);
}

/** Input rows of a gate-shaped part with n inputs (an empty middle row when n is even) */
export function gateRows(n: number): number[] {
  const rows: number[] = [];
  for (let i = 0; i < n; i++) {
    rows.push(i + 1 + (n % 2 === 0 && i >= n / 2 ? 1 : 0));
  }
  return rows;
}

export function gateHeight(n: number): number {
  return n % 2 === 0 ? n + 2 : n + 1;
}

const inp = (name: string, width: number, x: number, y: number, floating?: number): PinSpec => ({
  name, output: false, width, x, y, floating,
});
const outp = (name: string, width: number, x: number, y: number): PinSpec => ({ name, output: true, width, x, y });

function gate(p: Props, single: boolean): ComponentSpec {
  if (single) {
    return { w: 2, h: 2, pins: [inp('in', p.width, 0, 1), outp('out', p.width, 2, 1)] };
  }
  const h = gateHeight(p.inputs);
  const rows = gateRows(p.inputs);
  const pins = rows.map((row, i) => inp(`in${i}`, p.width, 0, row));
  pins.push(outp('out', p.width, 4, Math.floor(h / 2)));
  return { w: 4, h, pins };
}

function flipFlop(inputs: PinSpec[], setReset: boolean): ComponentSpec {
  const pins = [...inputs];
  if (setReset) {
    pins.push(inp('S', 1, 2, 0, 0), inp('R', 1, 2, 4, 0));
  }
  pins.push(outp('Q', 1, 4, 1), outp('Qn', 1, 4, 3));
  return { w: 4, h: 4, pins };
}

/** Layout of a built-in kind (not 'chip', which needs its chip definition: see circuit.ts) */
export function builtinSpec(kind: Kind, p: Props): ComponentSpec {
  switch (kind) {
    case 'and': case 'or': case 'nand': case 'nor': case 'xor': case 'xnor':
      return gate(p, false);
    case 'not': case 'buffer':
      return gate(p, true);
    case 'tri_state':
      return { w: 2, h: 2, pins: [inp('in', p.width, 0, 1), inp('EN', 1, 1, 0), outp('out', p.width, 2, 1)] };
    case 'switch': case 'button': case 'clock':
      return { w: 2, h: 2, pins: [outp('out', 1, 2, 1)] };
    case 'constant':
      return { w: 2, h: 2, pins: [outp('out', p.width, 2, 1)] };
    case 'input_pin': {
      const w = Math.max(2, p.width);
      return { w, h: 2, pins: [outp('out', p.width, w, 1)] };
    }
    case 'led':
      return { w: 2, h: 2, pins: [inp('in', 1, 0, 1)] };
    case 'output_pin':
      return { w: Math.max(2, p.width), h: 2, pins: [inp('in', p.width, 0, 1)] };
    case 'probe':
      return { w: 4, h: 2, pins: [inp('in', p.width, 0, 1)] };
    case 'seven_segment':
      return { w: 5, h: 9, pins: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'].map((n, i) => inp(n, 1, 0, i + 1)) };
    case 'hex_display':
      return { w: 4, h: 6, pins: [inp('in', 4, 0, 3)] };
    case 'splitter':
    case 'merger': {
      const parts = partWidths(p);
      const pins: PinSpec[] = [];
      if (kind === 'splitter') pins.push(inp('in', p.width, 0, 1));
      let low = 0;
      parts.forEach((size, i) => {
        const high = low + size - 1;
        const name = size === 1 ? `${low}` : `${low}-${high}`;
        pins.push(kind === 'splitter' ? outp(name, size, 2, i + 1) : inp(name, size, 0, i + 1));
        low = high + 1;
      });
      if (kind === 'merger') pins.push(outp('out', p.width, 2, 1));
      return { w: 2, h: parts.length + 1, pins };
    }
    case 'tunnel':
      return { w: 3, h: 2, pins: [inp('io', p.width, 0, 1)] };
    case 'pull_up': case 'pull_down':
      return { w: 2, h: 2, pins: [outp('out', p.width, 2, 1)] };
    case 'text': {
      // Big enough for the text (0.7 units tall, under 0.3 units per character) to be clicked
      const lines = p.text.split('\n');
      const longest = Math.max(0, ...lines.map((l) => [...l].length));
      return { w: Math.max(2, Math.floor((longest * 3 + 9) / 10) + 1), h: Math.max(2, lines.length + 1), pins: [] };
    }
    case 'mux': case 'demux': case 'decoder': case 'priority_encoder': {
      const n = 1 << p.selectBits;
      const h = gateHeight(n);
      const rows = gateRows(n);
      const mid = Math.floor(h / 2);
      const pins: PinSpec[] = [];
      if (kind === 'mux') {
        rows.forEach((row, i) => pins.push(inp(`d${i}`, p.width, 0, row)));
        pins.push(inp('sel', p.selectBits, 2, h), outp('out', p.width, 4, mid));
      } else if (kind === 'demux') {
        pins.push(inp('in', p.width, 0, mid), inp('sel', p.selectBits, 2, h));
        rows.forEach((row, i) => pins.push(outp(`o${i}`, p.width, 4, row)));
      } else if (kind === 'decoder') {
        pins.push(inp('sel', p.selectBits, 0, mid));
        rows.forEach((row, i) => pins.push(outp(`o${i}`, 1, 4, row)));
      } else {
        rows.forEach((row, i) => pins.push(inp(`i${i}`, 1, 0, row)));
        pins.push(outp('out', p.selectBits, 4, mid), outp('V', 1, 4, mid + 1));
      }
      return { w: 4, h, pins };
    }
    case 'sr_latch':
      return flipFlop([inp('S', 1, 0, 1), inp('R', 1, 0, 3)], false);
    case 'd_latch':
      return flipFlop([inp('D', 1, 0, 1), inp('EN', 1, 0, 3)], false);
    case 'd_flip_flop':
      return flipFlop([inp('D', 1, 0, 1), inp('CLK', 1, 0, 3)], true);
    case 'jk_flip_flop':
      return flipFlop([inp('J', 1, 0, 1), inp('CLK', 1, 0, 2), inp('K', 1, 0, 3)], true);
    case 't_flip_flop':
      return flipFlop([inp('T', 1, 0, 1), inp('CLK', 1, 0, 3)], true);
    case 'register':
      return {
        w: 4, h: 4,
        pins: [inp('D', p.width, 0, 1), inp('EN', 1, 0, 2, 1), inp('CLK', 1, 0, 3), inp('RST', 1, 2, 4, 0), outp('Q', p.width, 4, 1)],
      };
    case 'counter':
      return {
        w: 4, h: 5,
        pins: [
          inp('D', p.width, 0, 1, 0), inp('LD', 1, 0, 2, 0), inp('EN', 1, 0, 3, 1), inp('CLK', 1, 0, 4),
          inp('RST', 1, 2, 5, 0), outp('Q', p.width, 4, 1), outp('CO', 1, 4, 4),
        ],
      };
    case 'ram':
      return {
        w: 5, h: 5,
        pins: [inp('A', p.addressBits, 0, 1), inp('D', p.width, 0, 2, 0), inp('WE', 1, 0, 3, 0), inp('CLK', 1, 0, 4), outp('Q', p.width, 5, 1), inp('OE', 1, 3, 5, 1)],
      };
    case 'rom':
      return { w: 4, h: 3, pins: [inp('A', p.addressBits, 0, 1), outp('Q', p.width, 4, 1), inp('OE', 1, 2, 3, 1)] };
    case 'adder':
      return {
        w: 4, h: 4,
        pins: [inp('A', p.width, 0, 1), inp('B', p.width, 0, 3), inp('Cin', 1, 2, 0, 0), outp('S', p.width, 4, 1), outp('Cout', 1, 4, 3)],
      };
    case 'comparator':
      return {
        w: 4, h: 4,
        pins: [inp('A', p.width, 0, 1), inp('B', p.width, 0, 3), outp('LT', 1, 4, 1), outp('EQ', 1, 4, 2), outp('GT', 1, 4, 3)],
      };
    case 'alu':
      return {
        w: 5, h: 7,
        pins: [
          inp('A', p.width, 0, 1), inp('B', p.width, 0, 6), inp('OP', 3, 2, 7), outp('Y', p.width, 5, 2),
          outp('C', 1, 5, 3), outp('Z', 1, 5, 4), outp('N', 1, 5, 5),
        ],
      };
    case 'chip':
      return { w: 2, h: 2, pins: [] };
  }
}
