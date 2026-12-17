// Tri-state outputs and shared buses (a port of tests/bus_test.cpp): the value Z, resolving a wire
// with several drivers, conflicts, pull-ups and pull-downs, RAM and ROM output enables and the
// timing of a hand-over.
import { describe, expect, it } from 'vitest';
import { compile } from '../src/app/engine/compiler';
import { Simulator } from '../src/app/engine/simulator';
import { Value, logicNot, resolve } from '../src/app/engine/value';
import { Bench } from './bench';

const ONE_BIT = [Value.of(0, 1), Value.of(1, 1), Value.x(1), Value.z(1)];
const NAMES = ['0', '1', 'X', 'Z'];

/** Four 4-bit tri-state buffers on one bus, each with its own value and enable */
class FourOnABus {
  b = new Bench();
  value: number[] = [];
  enable: number[] = [];
  bus: number;

  constructor(pull = 0, delays = [1, 1, 1, 1]) {
    this.bus = this.b.output(8, 'bus');
    for (let i = 0; i < 4; i++) {
      this.value.push(this.b.input(8));
      this.enable.push(this.b.input(1));
      const t = this.b.add('tri_state', { width: 8, delay: delays[i] });
      this.b.wire(this.value[i], 'out', t, 'in');
      this.b.wire(this.enable[i], 'out', t, 'EN');
      this.b.wire(t, 'out', this.bus, 'in');
    }
    if (pull !== 0) {
      const part = this.b.add(pull > 0 ? 'pull_up' : 'pull_down', { width: 8 });
      this.b.wire(part, 'out', this.bus, 'in');
    }
    this.b.build();
    expect(this.b.errors()).toEqual([]);
    for (let i = 0; i < 4; i++) {
      this.b.set(this.value[i], 0x11 * (i + 1));
      this.b.set(this.enable[i], 0);
    }
    this.b.settle();
  }
  only(who: number): void {
    for (let i = 0; i < 4; i++) this.b.set(this.enable[i], i === who ? 1 : 0);
  }
  get busNet(): number {
    return this.b.compiled.net(this.bus, 0);
  }
}

describe('values', () => {
  it('prints and reads Z', () => {
    expect(Value.z(4).binary()).toBe('ZZZZ');
    expect(Value.z(8).hex()).toBe('Z');
    expect(Value.z(8).decimal()).toBe('Z');
    const half = Value.raw(0b0001, 0b0011, 4, 0b1100);
    expect(half.binary()).toBe('ZZ01');
    expect(half.read().equals(Value.make(1, 3, 4))).toBe(true);
    expect(Value.z(1).equals(Value.x(1))).toBe(false);
    expect(logicNot(Value.z(1).read()).isX).toBe(true);
  });

  it('resolves every pair of drivers', () => {
    const expected = ['0XX0', 'X1X1', 'XXXX', '01XZ'];
    for (let a = 0; a < 4; a++) {
      for (let b = 0; b < 4; b++) {
        const r = resolve([ONE_BIT[a], ONE_BIT[b]], 0, 1);
        expect(r.value.binary(), `${NAMES[a]} with ${NAMES[b]}`).toBe(expected[a][b]);
        expect(r.conflict !== 0).toBe((a === 0 && b === 1) || (a === 1 && b === 0));
      }
    }
    const halves = [Value.raw(0x5, 0xf, 8, 0xf0), Value.raw(0xa0, 0xf0, 8, 0x0f)];
    expect(resolve(halves, 0, 8).value.equals(Value.of(0xa5, 8))).toBe(true);
    expect(resolve([], 0, 4).value.equals(Value.z(4))).toBe(true);
  });

  it('pulls bits nobody drives', () => {
    for (let a = 0; a < 4; a++) {
      const up = resolve([ONE_BIT[a]], 1, 1).value;
      const down = resolve([ONE_BIT[a]], -1, 1).value;
      expect(up.equals(a === 3 ? Value.of(1, 1) : ONE_BIT[a])).toBe(true);
      expect(down.equals(a === 3 ? Value.of(0, 1) : ONE_BIT[a])).toBe(true);
    }
    expect(resolve([Value.raw(0x3, 0xf, 8, 0xf0)], 1, 8).value.equals(Value.of(0xf3, 8))).toBe(true);
  });
});

describe('shared buses', () => {
  it('lets drivers take turns', () => {
    const f = new FourOnABus();
    expect(f.b.read(f.bus).equals(Value.z(8))).toBe(true);
    for (let i = 0; i < 4; i++) {
      f.only(i);
      f.b.settle();
      expect(f.b.get(f.bus)).toBe(0x11 * (i + 1));
      expect(f.b.sim.conflicts()).toEqual([]);
    }
    f.b.set(f.enable[0], 1);
    f.b.settle();
    expect(f.b.read(f.bus).equals(Value.make(0, 0xaa, 8))).toBe(true);
    expect(f.b.sim.conflict(f.busNet)).toBe(0x55);
    expect(f.b.sim.conflicts()).toEqual([f.busNet]);
    f.b.set(f.value[0], 0x44);
    f.b.settle();
    expect(f.b.get(f.bus)).toBe(0x44);
    expect(f.b.sim.conflicts()).toEqual([]);
    f.only(-1);
    f.b.sim.setSource(f.b.compiled.prim(f.enable[2]), Value.x(1));
    f.b.settle();
    expect(f.b.read(f.bus).isX).toBe(true);
  });

  it('pulls an idle bus', () => {
    const down = new FourOnABus(-1);
    const up = new FourOnABus(1);
    expect(down.b.get(down.bus)).toBe(0);
    expect(up.b.get(up.bus)).toBe(0xff);
    up.only(1);
    up.b.settle();
    expect(up.b.get(up.bus)).toBe(0x22);

    const b = new Bench();
    const pull = b.add('pull_up');
    const led = b.output(1);
    b.wire(pull, 'out', led, 'in');
    b.build().settle();
    expect(b.get(led)).toBe(1);

    const g = new Bench();
    const en = g.input(1), d = g.input(1), t = g.add('tri_state'), n = g.gate('not'), o = g.output(1);
    g.wire(d, 'out', t, 'in');
    g.wire(en, 'out', t, 'EN');
    g.wire(t, 'out', n, 'in');
    g.wire(n, 'out', o, 'in');
    g.build();
    g.set(en, 0);
    g.set(d, 1);
    g.settle();
    expect(g.at(t, 'out').equals(Value.z(1))).toBe(true);
    expect(g.read(o).isX).toBe(true);
    g.set(en, 1);
    g.settle();
    expect(g.get(o)).toBe(0);
  });

  it('hands the bus over after the delays', () => {
    const f = new FourOnABus(0, [1, 3, 1, 1]);
    f.only(0);
    f.b.settle();
    f.only(1);
    f.b.sim.advance(1);
    expect(f.b.get(f.bus)).toBe(0x11);
    f.b.sim.advance(1);
    expect(f.b.read(f.bus).equals(Value.z(8))).toBe(true);
    f.b.sim.advance(2);
    expect(f.b.get(f.bus)).toBe(0x22);
    expect(f.b.sim.conflicts()).toEqual([]);

    const g = new FourOnABus(0, [3, 1, 1, 1]);
    g.only(0);
    g.b.settle();
    g.only(1);
    g.b.sim.advance(2);
    expect(g.b.read(g.bus).fullyKnown).toBe(false);
    expect(g.b.sim.conflict(g.busNet)).toBe(0x33);
    g.b.settle();
    expect(g.b.get(g.bus)).toBe(0x22);
    expect(g.b.sim.conflicts()).toEqual([]);
  });

  it('reports wires that may not be shared', () => {
    const a = new Bench();
    const x = a.input(), t = a.add('tri_state'), o = a.output();
    a.wire(x, 'out', o, 'in');
    a.wire(t, 'out', o, 'in');
    expect(a.build().errors().some((e) => e.startsWith('Only tri-state outputs'))).toBe(true);

    const b = new Bench();
    const up = b.add('pull_up'), down = b.add('pull_down'), p = b.output();
    b.wire(up, 'out', p, 'in');
    b.wire(down, 'out', p, 'in');
    expect(b.build().errors().some((e) => e.includes('both a pull-up and a pull-down'))).toBe(true);

    const c = new Bench();
    const t1 = c.add('tri_state'), t2 = c.add('tri_state'), q = c.output();
    c.wire(t1, 'out', q, 'in');
    c.wire(t2, 'out', q, 'in');
    expect(c.build().errors()).toEqual([]);
  });

  it('gives RAM and ROM an output enable', () => {
    const b = new Bench();
    const r1 = b.add('rom', { addressBits: 2, data: [1, 2, 3, 4] });
    const r2 = b.add('rom', { addressBits: 2, data: [9, 10, 11, 12] });
    const a = b.input(2), oe1 = b.input(1), oe2 = b.input(1), bus = b.output(4);
    for (const r of [r1, r2]) {
      b.wire(a, 'out', r, 'A');
      b.wire(r, 'Q', bus, 'in');
    }
    b.wire(oe1, 'out', r1, 'OE');
    b.wire(oe2, 'out', r2, 'OE');
    b.build();
    expect(b.errors()).toEqual([]);
    b.set(a, 2);
    b.set(oe1, 1);
    b.set(oe2, 0);
    b.settle();
    expect(b.get(bus)).toBe(3);
    b.set(oe1, 0);
    b.set(oe2, 1);
    b.settle();
    expect(b.get(bus)).toBe(11);
    b.set(oe2, 0);
    b.settle();
    expect(b.read(bus).equals(Value.z(4))).toBe(true);

    const m = new Bench();
    const ram = m.add('ram', { addressBits: 2 }), addr = m.input(2), oe = m.input(1), q = m.output(4);
    const ram2 = m.add('ram', { addressBits: 2 }), q2 = m.output(4);
    m.wire(addr, 'out', ram, 'A');
    m.wire(oe, 'out', ram, 'OE');
    m.wire(ram, 'Q', q, 'in');
    m.wire(addr, 'out', ram2, 'A');
    m.wire(ram2, 'Q', q2, 'in');
    m.build();
    m.set(addr, 1);
    m.set(oe, 0);
    m.settle();
    expect(m.read(q).equals(Value.z(4))).toBe(true);
    expect(m.get(q2)).toBe(0);
    m.set(oe, 1);
    m.settle();
    expect(m.get(q)).toBe(0);
  });

  it('keeps the bus value when the circuit is edited', () => {
    const f = new FourOnABus();
    f.only(2);
    f.b.settle();
    for (let i = 0; i < 4; i++) {
      f.b.doc.main.find(f.enable[i])!.props.value = i === 2 ? 1 : 0;
      f.b.doc.main.find(f.value[i])!.props.value = 0x11 * (i + 1);
    }
    const again = compile(f.b.doc.main, f.b.doc.library);
    const next = new Simulator(again.netlist);
    next.carryOver(f.b.sim);
    next.settle();
    expect(next.value(again.net(f.bus, 0)).equals(Value.of(0x33, 8))).toBe(true);
  });
});
