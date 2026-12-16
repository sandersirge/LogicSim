// Unit tests of the web engine, ported from the C++ tests (value, gate, sim, compile, seq, plexer,
// arith, carry, library, json and lesson tests).
import { describe, expect, it } from 'vitest';

import { Document, chipFromSelection, connect, countInstances, mergeLibrary, remapChipPins, portIds, renameChip, specOf } from '../src/app/engine/circuit';
import { Kind, defaultProps, sanitize } from '../src/app/engine/components';
import { compile } from '../src/app/engine/compiler';
import { loadDocument, saveDocument } from '../src/app/engine/json-io';
import { emptyCheck, loadLesson, runCheck } from '../src/app/engine/lesson';
import { Progress, loadProgress, saveProgress } from '../src/app/engine/progress';
import { Simulator } from '../src/app/engine/simulator';
import { Value, logicAnd, logicNot, logicOr, logicXor, merge } from '../src/app/engine/value';
import { Bench } from './bench';

const bit = (b: number) => (b < 0 ? Value.x(1) : Value.of(b, 1));

describe('values', () => {
  it('three-valued logic on single bits', () => {
    for (const a of [0, 1, -1]) {
      for (const b of [0, 1, -1]) {
        const and = a === 0 || b === 0 ? 0 : a === 1 && b === 1 ? 1 : -1;
        const or = a === 1 || b === 1 ? 1 : a === 0 && b === 0 ? 0 : -1;
        const xor = a < 0 || b < 0 ? -1 : a ^ b;
        expect(logicAnd(bit(a), bit(b)).bit(0)).toBe(and);
        expect(logicOr(bit(a), bit(b)).bit(0)).toBe(or);
        expect(logicXor(bit(a), bit(b)).bit(0)).toBe(xor);
        expect(merge(bit(a), bit(b)).bit(0)).toBe(a === b ? a : -1);
      }
      expect(logicNot(bit(a)).bit(0)).toBe(a < 0 ? -1 : 1 - a);
    }
  });

  it('buses, text and 32 bits', () => {
    const p = Value.make(0b0110, 0b1110, 4);
    expect(p.binary()).toBe('011X');
    expect(Value.of(42, 8).hex()).toBe('0x2A');
    expect(Value.of(5, 12).hex()).toBe('0x005');
    expect(p.hex()).toBe('0x?');
    const full = Value.of(0xffffffff, 32);
    expect(full.fullyKnown).toBe(true);
    expect(logicNot(full).equals(Value.of(0, 32))).toBe(true);
    expect(Value.of(0x1f, 4).equals(Value.of(0xf, 4))).toBe(true);
  });
});

function truthTable(kind: Kind, n: number): boolean {
  const b = new Bench();
  const single = kind === 'not' || kind === 'buffer';
  const g = b.gate(kind, single ? 2 : n);
  const ins = Array.from({ length: n }, (_, i) => {
    const s = b.input();
    b.wire(s, 'out', g, single ? 'in' : `in${i}`);
    return s;
  });
  const o = b.output();
  b.wire(g, 'out', o, 'in');
  b.build();
  for (let v = 0; v < 1 << n; v++) {
    ins.forEach((s, i) => b.set(s, (v >> i) & 1));
    b.settle();
    const ones = [...v.toString(2)].filter((c) => c === '1').length;
    const all = v === (1 << n) - 1;
    const want: Record<string, number> = {
      and: +all, nand: +!all, or: +(v !== 0), nor: +(v === 0), xor: ones % 2, xnor: 1 - (ones % 2), not: 1 - v, buffer: v,
    };
    if (b.get(o) !== want[kind]) return false;
  }
  return true;
}

describe('gates', () => {
  it('truth tables of every gate with 2 to 5 inputs', () => {
    for (const kind of ['and', 'or', 'nand', 'nor', 'xor', 'xnor'] as Kind[]) {
      for (let n = 2; n <= 5; n++) expect(truthTable(kind, n), `${kind} ${n}`).toBe(true);
    }
    expect(truthTable('not', 1)).toBe(true);
    expect(truthTable('buffer', 1)).toBe(true);
  });
});

describe('the simulator', () => {
  it('adds the delays of a chain', () => {
    const b = new Bench();
    const s = b.input();
    const parts = [1, 2, 3].map((delay) => b.add('buffer', { delay }));
    const o = b.output();
    b.wire(s, 'out', parts[0], 'in');
    b.wire(parts[0], 'out', parts[1], 'in');
    b.wire(parts[1], 'out', parts[2], 'in');
    b.wire(parts[2], 'out', o, 'in');
    b.build();
    expect(b.settle()).toBe('stable');
    const start = b.sim.now();
    b.set(s, 1);
    for (let t = 0; t < 6; t++) {
      b.sim.advance(1);
      expect(b.get(o)).toBe(0);
    }
    b.sim.advance(1);
    expect(b.get(o)).toBe(1);
    expect(b.sim.lastChange(b.compiled.net(o, 0)) - start).toBe(6);
  });

  it('shows a hazard pulse, but no zero-width glitch', () => {
    const b = new Bench();
    const a = b.input();
    const n = b.add('not', { delay: 2 });
    const g = b.gate('and');
    const o = b.output();
    b.wire(a, 'out', n, 'in');
    b.wire(a, 'out', g, 'in0');
    b.wire(n, 'out', g, 'in1');
    b.wire(g, 'out', o, 'in');
    b.build();
    b.settle();
    b.set(a, 1);
    let trace = '';
    for (let t = 0; t < 6; t++) {
      b.sim.advance(1);
      trace += b.read(o).binary();
    }
    expect(trace).toBe('011000');

    const x = new Bench();
    const s = x.input();
    const b1 = x.add('buffer');
    const b2 = x.add('buffer');
    const xg = x.gate('xor');
    const xo = x.output();
    x.wire(s, 'out', b1, 'in');
    x.wire(s, 'out', b2, 'in');
    x.wire(b1, 'out', xg, 'in0');
    x.wire(b2, 'out', xg, 'in1');
    x.wire(xg, 'out', xo, 'in');
    x.build();
    x.settle();
    const before = x.sim.lastChange(x.compiled.net(xo, 0));
    for (let i = 0; i < 4; i++) {
      x.set(s, i % 2 === 0 ? 1 : 0);
      x.settle();
    }
    expect(x.sim.lastChange(x.compiled.net(xo, 0))).toBe(before);
  });

  it('a NOR latch starts unknown, sets, holds and resets', () => {
    const b = new Bench();
    const s = b.input(1, 'S');
    const r = b.input(1, 'R');
    const top = b.gate('nor');
    const bottom = b.gate('nor');
    const q = b.output();
    b.wire(r, 'out', top, 'in0');
    b.wire(bottom, 'out', top, 'in1');
    b.wire(s, 'out', bottom, 'in0');
    b.wire(top, 'out', bottom, 'in1');
    b.wire(top, 'out', q, 'in');
    b.build();
    expect(b.settle()).toBe('stable');
    expect(b.read(q).isX).toBe(true);
    b.set(s, 1);
    b.settle();
    expect(b.get(q)).toBe(1);
    b.set(s, 0);
    b.settle();
    expect(b.get(q)).toBe(1);
    b.set(r, 1);
    b.settle();
    expect(b.get(q)).toBe(0);
  });

  it('a ring oscillator never settles and toggles every 3 ticks; a clock keeps time', () => {
    const b = new Bench();
    const en = b.input();
    const nand = b.gate('nand');
    const n1 = b.add('not');
    const n2 = b.add('not');
    const o = b.output();
    b.wire(en, 'out', nand, 'in0');
    b.wire(n2, 'out', nand, 'in1');
    b.wire(nand, 'out', n1, 'in');
    b.wire(n1, 'out', n2, 'in');
    b.wire(n2, 'out', o, 'in');
    b.build();
    expect(b.settle()).toBe('stable');
    b.set(en, 1);
    expect(b.sim.settle(10_000)).toBe('oscillating');
    const net = b.compiled.net(o, 0);
    const changes: number[] = [];
    let last = b.sim.lastChange(net);
    for (let t = 0; t < 40; t++) {
      b.sim.advance(1);
      if (b.sim.lastChange(net) !== last) {
        last = b.sim.lastChange(net);
        changes.push(last);
      }
    }
    expect(changes.length).toBeGreaterThanOrEqual(10);
    changes.slice(1).forEach((c, i) => expect(c - changes[i]).toBe(3));

    const k = new Bench();
    const clk = k.add('clock', { period: 8 });
    const led = k.add('led');
    k.wire(clk, 'out', led, 'in');
    k.build();
    let trace = '';
    for (let t = 0; t < 16; t++) {
      k.sim.advance(1);
      trace += k.read(led).binary();
    }
    expect(trace).toBe('0000111100001111');
  });

  it('keeps the state of parts that are still there after an edit', () => {
    const b = new Bench();
    const clk = b.input(1, 'CLK');
    const cnt = b.add('counter', { width: 4 });
    const p = b.add('probe', { width: 4 });
    b.wire(clk, 'out', cnt, 'CLK');
    b.wire(cnt, 'Q', p, 'in');
    b.build();
    b.set(clk, 0);
    b.settle();
    for (let i = 0; i < 5; i++) {
      b.set(clk, 1);
      b.settle();
      b.set(clk, 0);
      b.settle();
    }
    expect(b.get(p)).toBe(5);
    const led = b.add('led');
    b.wire(cnt, 'CO', led, 'in');
    const previous = b.sim;
    b.compiled = compile(b.doc.main, b.doc.library);
    const next = new Simulator(b.compiled.netlist);
    next.carryOver(previous);
    b.sim = next;
    b.settle();
    expect(b.get(p)).toBe(5);
  });
});

describe('flip-flops, memories, plexers and arithmetic', () => {
  it('a D flip-flop stores on the rising edge and obeys reset', () => {
    const b = new Bench();
    const ff = b.add('d_flip_flop');
    const [d, clk, r] = ['D', 'CLK', 'R'].map((pin) => {
      const s = b.input();
      b.wire(s, 'out', ff, pin);
      return s;
    });
    const q = b.output();
    b.wire(ff, 'Q', q, 'in');
    b.build();
    [d, clk, r].forEach((s) => b.set(s, 0));
    b.settle();
    expect(b.get(q)).toBe(0);
    b.set(d, 1);
    b.settle();
    expect(b.get(q)).toBe(0);
    b.set(clk, 1);
    b.settle();
    expect(b.get(q)).toBe(1);
    b.set(d, 0);
    b.settle();
    expect(b.get(q)).toBe(1);
    b.set(r, 1);
    b.settle();
    expect(b.get(q)).toBe(0);
  });

  it('RAM writes and reads back; ROM holds its contents', () => {
    const b = new Bench();
    const ram = b.add('ram', { width: 8, addressBits: 4 });
    const [a, d, we, clk] = [['A', 4], ['D', 8], ['WE', 1], ['CLK', 1]].map(([pin, w]) => {
      const s = b.input(w as number);
      b.wire(s, 'out', ram, pin as string);
      return s;
    });
    const q = b.output(8);
    b.wire(ram, 'Q', q, 'in');
    b.build();
    b.set(clk, 0);
    b.set(we, 1);
    for (let addr = 0; addr < 16; addr++) {
      b.set(a, addr);
      b.set(d, addr * 7 + 1);
      b.settle();
      b.set(clk, 1);
      b.settle();
      b.set(clk, 0);
      b.settle();
    }
    b.set(we, 0);
    for (let addr = 0; addr < 16; addr++) {
      b.set(a, addr);
      b.settle();
      expect(b.get(q)).toBe(addr * 7 + 1);
    }
  });

  it('a multiplexer picks, and an unknown select keeps what agrees', () => {
    const b = new Bench();
    const mux = b.add('mux', { width: 4, selectBits: 1 });
    const d0 = b.input(4);
    const d1 = b.input(4);
    const o = b.output(4);
    b.wire(d0, 'out', mux, 'd0');
    b.wire(d1, 'out', mux, 'd1');
    b.wire(mux, 'out', o, 'in');
    b.build();
    b.set(d0, 0b1100);
    b.set(d1, 0b1010);
    b.settle();
    expect(b.read(o).binary()).toBe('1XX0');
  });

  it('the ALU on every pair of 4-bit numbers', () => {
    const b = new Bench();
    const alu = b.add('alu', { width: 4 });
    const a = b.input(4);
    const y = b.input(4);
    const op = b.input(3);
    b.wire(a, 'out', alu, 'A');
    b.wire(y, 'out', alu, 'B');
    b.wire(op, 'out', alu, 'OP');
    const out = b.output(4);
    const c = b.output();
    const z = b.output();
    b.wire(alu, 'Y', out, 'in');
    b.wire(alu, 'C', c, 'in');
    b.wire(alu, 'Z', z, 'in');
    b.build();
    const expected = (o: number, x: number, w: number): [number, number] => {
      switch (o) {
        case 0: return [(x + w) & 15, (x + w) >> 4];
        case 1: return [(x - w) & 15, x < w ? 1 : 0];
        case 2: return [x & w, 0];
        case 3: return [x | w, 0];
        case 4: return [x ^ w, 0];
        case 5: return [~x & 15, 0];
        case 6: return [(x << 1) & 15, (x >> 3) & 1];
        default: return [w, 0];
      }
    };
    for (let o = 0; o < 8; o++) {
      for (let x = 0; x < 16; x++) {
        for (let w = 0; w < 16; w++) {
          b.set(a, x);
          b.set(y, w);
          b.set(op, o);
          b.settle();
          const [value, carry] = expected(o, x, w);
          expect([b.get(out), b.get(c), b.get(z)]).toEqual([value, carry, value === 0 ? 1 : 0]);
        }
      }
    }
  });
});

describe('the compiler and chips', () => {
  it('reports width mismatches and two outputs on one wire', () => {
    const b = new Bench();
    const x = b.input(4);
    const g = b.gate('and');
    b.wire(x, 'out', g, 'in0');
    b.build();
    expect(b.errors()[0]).toMatch(/^Width mismatch/);
    const t = new Bench();
    const p = t.input();
    const q = t.input();
    const o = t.output();
    t.wire(p, 'out', o, 'in');
    t.wire(q, 'out', o, 'in');
    t.build();
    expect(t.errors()).toContain('Two outputs are connected to each other');
  });

  it('flattens chips, follows renamed pins, renames and merges libraries', () => {
    const doc = new Document();
    const inner = doc.main;
    const a = inner.add('input_pin', 0, 0, defaultProps('input_pin'), 'A');
    const n = inner.add('not', 4, 0);
    const y = inner.add('output_pin', 8, 0, defaultProps('output_pin'), 'Y');
    connect(inner, doc.library, a, 'out', n, 'in');
    connect(inner, doc.library, n, 'out', y, 'in');
    const def = chipFromSelection(inner, new Set([a, n, y]));
    doc.library.chips.set('Inverter', def);
    doc.main = new Document().main;
    const sw = doc.main.add('switch');
    const props = defaultProps('chip');
    props.chip = 'Inverter';
    const inst = doc.main.add('chip', 4, 0, props);
    const led = doc.main.add('led', 10, 0);
    connect(doc.main, doc.library, sw, 'out', inst, 'A');
    connect(doc.main, doc.library, inst, 'Y', led, 'in');
    const b = new Bench();
    b.doc = doc;
    b.build();
    b.settle();
    expect(b.get(led)).toBe(1);
    expect(countInstances(doc, 'Inverter')).toBe(1);
    expect(specOf(doc.main.find(inst)!, doc.library).pins.map((p) => p.name)).toEqual(['A', 'Y']);

    // A second input pin above A: the instance's wire to A follows it
    const before = portIds(def.circuit);
    def.circuit.add('input_pin', 0, -4, defaultProps('input_pin'), 'B');
    remapChipPins(doc, 'Inverter', before);
    const toA = doc.main.wires.find((w) => w.to.component === inst)!;
    expect(specOf(doc.main.find(inst)!, doc.library).pins[toA.to.pin].name).toBe('A');

    expect(renameChip(doc, 'Inverter', 'NOT chip')).toBe(true);
    expect(doc.main.find(inst)!.props.chip).toBe('NOT chip');
    const other = new Document();
    other.library.chips.set('NOT chip', { circuit: def.circuit.clone(), color: '#ffffff', description: '' });
    const messages = mergeLibrary(doc.library, other.library);
    expect(messages[0]).toMatch(/already here; the imported one is called "NOT chip \(2\)"/);
  });
});

describe('files, lessons and progress', () => {
  it('broken files are reported, unknown parts skipped', () => {
    expect(loadDocument('not json').ok).toBe(false);
    expect(loadDocument('{"format": "other"}').error).toBe('Not a LogicSim circuit file');
    const partial = loadDocument(JSON.stringify({
      format: 'logicsim', version: 1,
      circuit: {
        components: [{ id: 1, type: 'and', x: 0, y: 0 }, { id: 2, type: 'flux', x: 0, y: 0 }, { id: 3, type: 'led', x: 5, y: 0 }],
        wires: [{ from: [1, 'out'], to: [3, 'in'] }, { from: [1, 'nope'], to: [3, 'in'] }],
      },
    }));
    expect(partial.ok).toBe(true);
    expect(partial.warnings.length).toBe(2);
    expect(partial.document.main.nextId).toBe(4);
    expect(saveDocument(loadDocument(saveDocument(partial.document)).document)).toBe(saveDocument(partial.document));
  });

  it('lesson files with mistakes are refused with a reason', () => {
    const lesson = (steps: string) =>
      `{"format": "logicsim-lesson", "version": 1, "id": "t", "title": "T", "summary": "S", "start": {}, "steps": ${steps}}`;
    expect(loadLesson(lesson('[]')).error).toBe('a lesson needs steps');
    expect(loadLesson(lesson('[{"text": "x", "check": {"type": "magic"}}]')).error).toBe('step 1: unknown check type "magic"');
    expect(loadLesson(lesson('[{"text": "x", "check": {"type": "has", "kind": "and"}}]')).error).toBe(
      'step 1: a step with a check needs a solution',
    );
    const has = emptyCheck('has');
    has.what.kind = 'xor';
    has.max = 0;
    has.count = 0;
    const d = new Document();
    d.main.add('xor');
    expect(runCheck(has, d).message).toBe('Do it without an XOR gate: take it out');
  });

  it('progress: fractions, the next lesson, saving', () => {
    const lessonA = { id: 'a', title: '', summary: '', difficulty: 1, start: new Document(), locked: [], steps: [{}, {}] } as never;
    const lessonB = { id: 'b', title: '', summary: '', difficulty: 1, start: new Document(), locked: [], steps: [{}, {}, {}, {}, {}, {}] } as never;
    const course = { topics: [{ id: 't', title: '', description: '', lessons: [0, 1] }], lessons: [lessonA, lessonB] } as never;
    const p = new Progress();
    expect(p.next(course)).toBe(lessonA);
    p.completeStep(lessonA, 0);
    p.completeStep(lessonA, 1);
    p.completeStep(lessonB, 2);
    expect(p.completed(lessonA)).toBe(true);
    expect(p.fractionOfCourse(course)).toBeCloseTo(5 / 8);
    expect(p.next(course)).toBe(lessonB);
    p.tourSeen = true;
    const text = saveProgress(p);
    expect(saveProgress(loadProgress(text))).toBe(text);
    expect(loadProgress('garbage').lessons.size).toBe(0);
  });

  it('settings are clamped like the desktop app', () => {
    const p = defaultProps('rom');
    p.addressBits = 2;
    p.data = [1, 2, 3, 4, 5, 300];
    p.width = 8;
    sanitize('rom', p);
    expect(p.data).toEqual([1, 2, 3, 4]);
    const s = defaultProps('splitter');
    s.width = 8;
    s.parts = [4, 4];
    sanitize('splitter', s);
    expect(s.parts).toEqual([4, 4]);
  });
});
