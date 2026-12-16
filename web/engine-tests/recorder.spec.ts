// The simulator's recording of watched nets (the timing diagram): the cases shared with the C++
// tests (tests/recorder_cases.json), the history limit, reset, keeping the history over a
// recompile, the CSV export and saving the signals with the circuit.
import { describe, expect, it } from 'vitest';
import { join } from 'node:path';

import { Circuit, Library, connect, specOf } from '../src/app/engine/circuit';
import { compile } from '../src/app/engine/compiler';
import { defaultProps, pinIndex } from '../src/app/engine/components';
import { loadDocument, saveDocument } from '../src/app/engine/json-io';
import { History, Simulator } from '../src/app/engine/simulator';
import { timingCsv, timingLabel } from '../src/app/engine/timing';
import { Value } from '../src/app/engine/value';
import { REPO, readText } from './bench';

interface Case {
  name: string;
  document: unknown;
  steps: { at: number; set: Record<string, number> }[];
  until: number;
  expect: Record<string, [number, string][]>;
}
const data = JSON.parse(readText(join(REPO, 'tests', 'recorder_cases.json'))) as { cases: Case[] };

const text = (h: History | null) => (h ? h.changes.map((c) => `[${c.tick}, ${c.value.binary()}] `).join('') : '(not watched)');

describe('recording', () => {
  for (const c of data.cases) {
    it(c.name, () => {
      const loaded = loadDocument(JSON.stringify(c.document));
      expect(loaded.ok).toBe(true);
      const { main, library } = loaded.document;
      const compiled = compile(main, library);
      const sim = new Simulator(compiled.netlist);
      const byLabel = (label: string) => main.components.find((p) => p.label === label)!;
      const nets = new Map<string, number>();
      for (const signal of Object.keys(c.expect)) {
        const [label, pin] = signal.split('.');
        const part = byLabel(label);
        const net = compiled.net(part.id, pinIndex(specOf(part, library), pin));
        expect(net).toBeGreaterThanOrEqual(0);
        nets.set(signal, net);
        sim.watch(net);
      }
      for (const step of c.steps) {
        sim.advance(step.at - sim.now());
        for (const [label, value] of Object.entries(step.set)) {
          const prim = compiled.prim(byLabel(label).id);
          sim.setSource(prim, Value.of(value, sim.prim(prim).source.width));
        }
      }
      sim.advance(c.until - sim.now());
      for (const [signal, expected] of Object.entries(c.expect)) {
        const want = expected.map(([tick, value]) => `[${tick}, ${value}] `).join('');
        expect(text(sim.history(nets.get(signal)!)), signal).toBe(want);
      }
    });
  }

  it('keeps the newest changes within the limit, and reset starts again', () => {
    const c = new Circuit();
    const props = defaultProps('clock');
    props.period = 2;
    const clock = c.add('clock', 0, 0, props);
    const compiled = compile(c, new Library());
    const sim = new Simulator(compiled.netlist);
    const net = compiled.net(clock, 0);
    sim.watch(net, 10);
    sim.advance(100);
    let h = sim.history(net)!;
    expect(h.truncated).toBe(true);
    expect(h.changes.length).toBeLessThanOrEqual(10);
    expect(h.changes[h.changes.length - 1].tick).toBe(99);
    expect(h.at(99, 1).bits).toBe(1);
    expect(h.at(98, 1).bits).toBe(0);
    sim.reset();
    h = sim.history(net)!;
    expect(text(h)).toBe('[0, X] ');
    expect(h.truncated).toBe(false);
    sim.advance(5);
    expect(sim.history(net)!.changes.length).toBe(5);
    sim.unwatch(net);
    expect(sim.history(net)).toBeNull();
  });

  it('keeps a history over a recompile', () => {
    const c = new Circuit();
    const sw = c.add('switch', 0, 0);
    const buf = c.add('buffer', 4, 0);
    connect(c, new Library(), sw, 'out', buf, 'in');
    const compiled = compile(c, new Library());
    const sim = new Simulator(compiled.netlist);
    sim.watch(compiled.net(buf, 1));
    sim.advance(5);
    sim.setSource(compiled.prim(sw), Value.of(1, 1));
    sim.advance(5);
    const before = text(sim.history(compiled.net(buf, 1)));

    c.find(sw)!.props.value = 1;
    const led = c.add('led', 8, 0);
    connect(c, new Library(), buf, 'out', led, 'in');
    const again = compile(c, new Library());
    const next = new Simulator(again.netlist);
    next.carryOver(sim);
    const moved = again.net(buf, 1);
    expect(next.watching(moved)).toBe(true);
    next.watch(moved);
    next.settle();
    expect(text(next.history(moved))).toBe(before);
    next.setSource(again.prim(sw), Value.of(0, 1));
    next.advance(3);
    const changes = next.history(moved)!.changes;
    expect(changes[changes.length - 1].tick).toBe(11);
  });
});

describe('timing diagram data', () => {
  it('copies as CSV', () => {
    const a = new History();
    a.changes = [{ tick: 0, value: Value.of(0, 1) }, { tick: 3, value: Value.of(1, 1) }];
    const bus = new History();
    bus.changes = [{ tick: 0, value: Value.x(8) }, { tick: 2, value: Value.of(42, 8) }];
    const tracks = [
      { name: 'A', width: 1, history: a },
      { name: 'Data, low', width: 8, history: bus },
      { name: 'none', width: 1, history: null },
    ];
    expect(timingCsv(tracks, 10)).toBe('tick,A,"Data, low",none\n0,0,X,X\n2,0,2A,X\n3,1,2A,X\n');
    expect(timingCsv(tracks, 3)).toBe('tick,A,"Data, low",none\n0,0,X,X\n2,0,2A,X\n');
    expect(timingLabel(Value.make(1, 0, 1))).toBe('X');
    expect(timingLabel(Value.make(1, 1, 4))).toBe('X');
  });

  it('saves the signals with the circuit', () => {
    const loaded = loadDocument(readText(join(REPO, 'examples', 'ring-oscillator.json')));
    expect(loaded.ok).toBe(true);
    expect(loaded.document.main.timing.map((t) => [t.pin.component, t.pin.pin, t.name])).toEqual([
      [1, 0, ''],
      [2, 2, 'NAND'],
      [7, 0, ''],
    ]);
    const again = loadDocument(saveDocument(loaded.document));
    expect(again.document.main.timing).toEqual(loaded.document.main.timing);
    const clone = loaded.document.main.clone();
    clone.remove(1);
    expect(clone.timing.length).toBe(2);
    expect(loaded.document.main.timing.length).toBe(3);

    const broken = loadDocument(
      JSON.stringify({ format: 'logicsim', version: 1, circuit: { components: [{ id: 1, type: 'switch', x: 0, y: 0 }], timing: [{ pin: [1, 'out'] }, { pin: [1, 'nope'] }, { pin: [5, 'out'] }] } }),
    );
    expect(broken.ok).toBe(true);
    expect(broken.document.main.timing.length).toBe(1);
    expect(broken.warnings.length).toBe(2);
  });
});
