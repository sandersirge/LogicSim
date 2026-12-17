// A flat netlist (primitives connected by nets) and what every primitive computes. A port of
// core/netlist.hpp and core/primitives.cpp. Inputs are in the order of the component's input pins,
// outputs in the order of its output pins; `out` arrives filled with X of the right widths.

import { Kind, Props, cloneProps } from './components';
import { Value, logicAnd, logicNot, logicOr, logicXor, merge, widthMask } from './value';

export interface Net {
  width: number;
  driver: number; // the primitive driving it (-1: undriven, stays X)
  readers: number[]; // primitives with an input on it (each listed once)
  /**
   * A shared wire (bus) with several tri-state drivers: each driver has a net of its own (listed
   * here; their bus is this net), and this net has the value they resolve to (see resolve)
   */
  drivers: number[];
  pull: number; // 1 pulled up, -1 pulled down
  bus: number; // a driver's own net: the bus it drives (-1: none)
}

export function isBus(net: Net): boolean {
  return net.drivers.length > 0;
}

export function isDriven(net: Net): boolean {
  return net.driver >= 0 || net.drivers.length > 0;
}

/** Can its outputs let go of their wire (Z), so that several of them may share one? */
export function canLetGo(kind: Kind): boolean {
  return kind === 'tri_state' || kind === 'ram' || kind === 'rom';
}

/** An output with an output enable: the value while OE is 1, Z while it is 0, X while it is X */
function enabled(oe: Value, value: Value): Value {
  return oe.isOne ? value : oe.isZero ? Value.z(value.width) : Value.x(value.width);
}

export interface Prim {
  kind: Kind;
  props: Props;
  in: number[];
  out: number[];
  delay: number;
  owner: number; // id of the top-level component it came from
  /** Component ids from the top level down through the chips: identifies it across recompiles */
  path: number[];
  // State (reset by resetState)
  source: Value;
  state: Value;
  previousClock: Value;
  memory: Value[];
}

export function newPrim(kind: Kind, props: Props): Prim {
  return {
    kind, props, in: [], out: [], delay: props.delay, owner: -1, path: [],
    source: Value.x(1), state: Value.x(1), previousClock: Value.x(1), memory: [],
  };
}

export function clonePrim(p: Prim): Prim {
  return { ...p, props: cloneProps(p.props), in: [...p.in], out: [...p.out], path: [...p.path], memory: [...p.memory] };
}

export class Netlist {
  nets: Net[] = [];
  prims: Prim[] = [];

  addNet(width: number): number {
    this.nets.push({ width, driver: -1, readers: [], drivers: [], pull: 0, bus: -1 });
    return this.nets.length - 1;
  }

  /** Adds a primitive and registers it as driver and reader of its nets */
  addPrim(prim: Prim): number {
    const index = this.prims.length;
    for (const net of prim.in) {
      const readers = this.nets[net].readers;
      if (!readers.includes(index)) readers.push(index);
    }
    for (const net of prim.out) {
      this.nets[net].driver = index;
    }
    this.prims.push(prim);
    return index;
  }

  clone(): Netlist {
    const copy = new Netlist();
    copy.nets = this.nets.map((n) => ({ ...n, readers: [...n.readers], drivers: [...n.drivers] }));
    copy.prims = this.prims.map(clonePrim);
    return copy;
  }
}

/** A source whose value comes from outside (clicks, Simulator.setSource) or from itself (clock) */
export function isSource(kind: Kind): boolean {
  return kind === 'switch' || kind === 'button' || kind === 'constant' || kind === 'input_pin' || kind === 'clock';
}

export function isFlipFlop(kind: Kind): boolean {
  return kind === 'sr_latch' || kind === 'd_latch' || kind === 'd_flip_flop' || kind === 'jk_flip_flop' || kind === 't_flip_flop';
}

/** Power-on: stored values 0, ROM loaded from its props, sources from Props.value */
export function resetState(p: Prim): void {
  const width = p.out.length === 0 ? 1 : p.props.width;
  p.previousClock = Value.x(1);
  p.state = Value.of(0, width);
  p.memory = [];
  switch (p.kind) {
    case 'switch': case 'constant': case 'input_pin':
      p.source = Value.of(p.props.value, p.props.width);
      break;
    case 'button': case 'clock':
      p.source = Value.of(0, 1);
      break;
    case 'sr_latch': case 'd_latch': case 'd_flip_flop': case 'jk_flip_flop': case 't_flip_flop':
      p.state = Value.of(0, 1);
      break;
    case 'ram':
      p.memory = new Array<Value>(1 << p.props.addressBits).fill(Value.of(0, p.props.width));
      break;
    case 'rom': {
      const size = 1 << p.props.addressBits;
      p.memory = [];
      for (let i = 0; i < size; i++) {
        p.memory.push(Value.of(i < p.props.data.length ? p.props.data[i] : 0, p.props.width));
      }
      break;
    }
    default:
      break;
  }
}

// Control pins act only on a known 1: an X on them (e.g. at power-on) leaves the stored value alone
function risingEdge(p: Prim, clock: Value): boolean {
  const previous = p.previousClock;
  p.previousClock = clock;
  return previous.isZero && clock.isOne;
}

function asyncSetReset(p: Prim, set: Value, reset: Value): boolean {
  const w = p.state.width;
  if (set.isOne && reset.isOne) {
    p.state = Value.x(w);
    return true;
  }
  if (reset.isOne) {
    p.state = Value.of(0, w);
    return true;
  }
  if (set.isOne) {
    p.state = Value.of(widthMask(w), w);
    return true;
  }
  return false;
}

function gateFold(kind: Kind, input: Value[]): Value {
  let acc = input[0];
  for (let i = 1; i < input.length; i++) {
    if (kind === 'and' || kind === 'nand') acc = logicAnd(acc, input[i]);
    else if (kind === 'or' || kind === 'nor') acc = logicOr(acc, input[i]);
    else acc = logicXor(acc, input[i]);
  }
  const invert = kind === 'nand' || kind === 'nor' || kind === 'xnor' || kind === 'not';
  return invert ? logicNot(acc) : acc;
}

function outputQ(p: Prim, out: Value[]): void {
  out[0] = p.state;
  out[1] = logicNot(p.state);
}

// ALU: inputs A, B, OP; outputs Y, C (carry, borrow or the bit shifted out), Z (Y is 0), N (top bit)
function evaluateAlu(input: Value[], out: Value[]): void {
  const [a, b, op] = input;
  const w = out[0].width;
  const mask = widthMask(w);
  let y = Value.x(w);
  let carry = Value.of(0, 1);
  const known = a.fullyKnown && b.fullyKnown;
  switch (op.fullyKnown ? op.bits : -1) {
    case 0:
      if (known) {
        const sum = a.bits + b.bits; // exact in a JS number (up to 2^33)
        y = Value.of(sum % 2 ** w, w);
        carry = Value.of(Math.floor(sum / 2 ** w) & 1, 1);
      } else {
        carry = Value.x(1);
      }
      break;
    case 1:
      if (known) {
        y = Value.of((a.bits - b.bits) >>> 0, w);
        carry = Value.of(a.bits < b.bits ? 1 : 0, 1);
      } else {
        carry = Value.x(1);
      }
      break;
    case 2: y = logicAnd(a, b); break;
    case 3: y = logicOr(a, b); break;
    case 4: y = logicXor(a, b); break;
    case 5: y = logicNot(a); break;
    case 6:
      y = Value.make(a.bits << 1, (a.known << 1) | 1, w);
      carry = Value.make(a.bits >>> (w - 1), a.known >>> (w - 1), 1);
      break;
    case 7: y = b; break;
    default:
      carry = Value.x(1);
      break;
  }
  out[0] = y;
  out[1] = carry;
  out[2] = y.ones !== 0 ? Value.of(0, 1) : y.zeros === mask ? Value.of(1, 1) : Value.x(1);
  out[3] = Value.make(y.bits >>> (w - 1), y.known >>> (w - 1), 1);
}

/** Computes the outputs from the inputs (and updates the stored state on clock edges) */
export function evaluate(p: Prim, input: Value[], out: Value[]): void {
  switch (p.kind) {
    case 'and': case 'or': case 'not': case 'nand': case 'nor': case 'xor': case 'xnor':
      out[0] = gateFold(p.kind, input);
      break;
    case 'buffer':
      out[0] = input[0];
      break;
    case 'tri_state':
      // Inputs: in, EN
      out[0] = input[1].isOne ? input[0] : input[1].isZero ? Value.z(out[0].width) : Value.x(out[0].width);
      break;
    case 'switch': case 'button': case 'constant': case 'input_pin': case 'clock':
      out[0] = p.source;
      break;
    case 'splitter': {
      let low = 0;
      for (let i = 0; i < out.length; i++) {
        out[i] = Value.make(input[0].bits >>> low, input[0].known >>> low, out[i].width);
        low += out[i].width;
      }
      break;
    }
    case 'merger': {
      let bits = 0;
      let known = 0;
      let low = 0;
      for (const part of input) {
        bits |= part.bits << low;
        known |= part.known << low;
        low += part.width;
      }
      out[0] = Value.make(bits, known, out[0].width);
      break;
    }
    case 'mux': {
      const data = input.slice(0, input.length - 1);
      const sel = input[input.length - 1];
      if (sel.fullyKnown) {
        out[0] = data[sel.bits];
      } else {
        let first = true;
        for (let i = 0; i < data.length; i++) {
          if (((i & sel.known) >>> 0) === sel.bits) {
            out[0] = first ? data[i] : merge(out[0], data[i]);
            first = false;
          }
        }
      }
      break;
    }
    case 'demux': {
      const sel = input[1];
      for (let i = 0; i < out.length; i++) {
        const possible = ((i & sel.known) >>> 0) === sel.bits;
        const zero = Value.of(0, out[i].width);
        if (sel.fullyKnown) out[i] = i === sel.bits ? input[0] : zero;
        else out[i] = possible ? merge(input[0], zero) : zero;
      }
      break;
    }
    case 'decoder': {
      const sel = input[0];
      for (let i = 0; i < out.length; i++) {
        const possible = ((i & sel.known) >>> 0) === sel.bits;
        if (sel.fullyKnown) out[i] = Value.of(i === sel.bits ? 1 : 0, 1);
        else out[i] = possible ? Value.x(1) : Value.of(0, 1);
      }
      break;
    }
    case 'priority_encoder': {
      const selectBits = out[0].width;
      out[0] = Value.of(0, selectBits);
      out[1] = Value.of(0, 1);
      for (let i = input.length - 1; i >= 0; i--) {
        if (input[i].isOne) {
          out[0] = Value.of(i, selectBits);
          out[1] = Value.of(1, 1);
          break;
        }
        if (!input[i].isZero) {
          out[0] = Value.x(selectBits);
          out[1] = Value.x(1);
          break;
        }
      }
      break;
    }
    case 'sr_latch': {
      const [s, r] = input;
      if (s.isOne && r.isOne) {
        p.state = Value.x(1);
        out[0] = Value.of(0, 1);
        out[1] = Value.of(0, 1);
        return;
      }
      asyncSetReset(p, s, r);
      outputQ(p, out);
      break;
    }
    case 'd_latch':
      if (input[1].isOne) p.state = input[0];
      outputQ(p, out);
      break;
    case 'd_flip_flop': {
      const edge = risingEdge(p, input[1]);
      if (!asyncSetReset(p, input[2], input[3]) && edge) p.state = input[0];
      outputQ(p, out);
      break;
    }
    case 'jk_flip_flop': {
      const edge = risingEdge(p, input[1]);
      if (!asyncSetReset(p, input[3], input[4]) && edge) {
        const j = input[0];
        const k = input[2];
        p.state = logicOr(logicAnd(j, logicNot(p.state)), logicAnd(logicNot(k), p.state));
      }
      outputQ(p, out);
      break;
    }
    case 't_flip_flop': {
      const edge = risingEdge(p, input[1]);
      if (!asyncSetReset(p, input[2], input[3]) && edge) p.state = logicXor(p.state, input[0]);
      outputQ(p, out);
      break;
    }
    case 'register': {
      const edge = risingEdge(p, input[2]);
      if (input[3].isOne) p.state = Value.of(0, p.state.width);
      else if (edge && input[1].isOne) p.state = input[0];
      out[0] = p.state;
      break;
    }
    case 'counter': {
      // Inputs: D, LD, EN, CLK, RST
      const edge = risingEdge(p, input[3]);
      const w = p.state.width;
      if (input[4].isOne) p.state = Value.of(0, w);
      else if (edge && input[1].isOne) p.state = input[0];
      else if (edge && input[2].isOne) p.state = p.state.fullyKnown ? Value.of(p.state.bits + 1, w) : Value.x(w);
      out[0] = p.state;
      const allOnes = p.state.fullyKnown && p.state.bits === widthMask(w);
      out[1] = Value.of(allOnes && input[2].isOne ? 1 : 0, 1);
      break;
    }
    case 'ram': {
      // Inputs: A, D, WE, CLK, OE
      const edge = risingEdge(p, input[3]);
      const address = input[0];
      if (edge && input[2].isOne) {
        if (address.fullyKnown) {
          p.memory[address.bits] = input[1];
        } else {
          for (let i = 0; i < p.memory.length; i++) {
            if (((i & address.known) >>> 0) === address.bits) p.memory[i] = merge(p.memory[i], input[1]);
          }
        }
      }
      out[0] = enabled(input[4], address.fullyKnown ? p.memory[address.bits] : Value.x(out[0].width));
      break;
    }
    case 'rom': {
      // Inputs: A, OE
      const address = input[0];
      out[0] = enabled(input[1], address.fullyKnown ? p.memory[address.bits] : Value.x(out[0].width));
      break;
    }
    case 'adder': {
      const w = out[0].width;
      if (input[0].fullyKnown && input[1].fullyKnown && input[2].fullyKnown) {
        const sum = input[0].bits + input[1].bits + (input[2].bits & 1);
        out[0] = Value.of(sum % 2 ** w, w);
        out[1] = Value.of(Math.floor(sum / 2 ** w) & 1, 1);
      } else {
        out[0] = Value.x(w);
        out[1] = Value.x(1);
      }
      break;
    }
    case 'comparator': {
      const [a, b] = input;
      if (a.fullyKnown && b.fullyKnown) {
        out[0] = Value.of(a.bits < b.bits ? 1 : 0, 1);
        out[1] = Value.of(a.bits === b.bits ? 1 : 0, 1);
        out[2] = Value.of(a.bits > b.bits ? 1 : 0, 1);
      } else {
        const differ = (a.known & b.known & (a.bits ^ b.bits)) !== 0;
        out[0] = Value.x(1);
        out[1] = differ ? Value.of(0, 1) : Value.x(1);
        out[2] = Value.x(1);
      }
      break;
    }
    case 'alu':
      evaluateAlu(input, out);
      break;
    default:
      // Displays, probes, output pins, tunnels and text have no outputs
      break;
  }
}
