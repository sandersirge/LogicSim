// The web engine gives exactly the same results as the desktop engine: every example is run as
// tests/trace_test.cpp does, and every recorded change must match traces.json, which the C++
// engine wrote.
import { describe, expect, it } from 'vitest';
import { join } from 'node:path';

import { specOf } from '../src/app/engine/circuit';
import { Kind } from '../src/app/engine/components';
import { compile } from '../src/app/engine/compiler';
import { loadDocument } from '../src/app/engine/json-io';
import { Simulator } from '../src/app/engine/simulator';
import { EXAMPLES, exampleFiles, readText } from './bench';

type Change = [number, number, number, string];

const golden = JSON.parse(readText(join(__dirname, 'traces.json'))) as {
  ticks: number;
  examples: Record<string, Change[]>;
};

const watched = (kind: Kind) =>
  kind === 'led' || kind === 'probe' || kind === 'output_pin' || kind === 'hex_display' || kind === 'seven_segment';

function trace(text: string, ticks: number): Change[] {
  const doc = loadDocument(text).document;
  const compiled = compile(doc.main, doc.library);
  const sim = new Simulator(compiled.netlist);
  const last = new Map<string, string>();
  const changes: Change[] = [];
  for (let tick = 0; tick < ticks; tick++) {
    sim.advance(1, 1_000_000);
    for (const c of doc.main.components) {
      if (!watched(c.kind)) continue;
      const nets = compiled.pinNets.get(c.id)!;
      nets.forEach((net, pin) => {
        const value = net >= 0 ? sim.value(net).binary() : '';
        const key = `${c.id}/${pin}`;
        if (last.get(key) !== value) {
          last.set(key, value);
          changes.push([tick, c.id, pin, value]);
        }
      });
    }
  }
  return changes;
}

describe('golden traces from the desktop engine', () => {
  it('cover every example', () => {
    expect(Object.keys(golden.examples).sort()).toEqual(exampleFiles());
  });

  for (const file of exampleFiles()) {
    it(file, () => {
      const changes = trace(readText(join(EXAMPLES, file)), golden.ticks);
      const expected = golden.examples[file];
      // Compare change by change, so a failure points at the first difference
      for (let i = 0; i < Math.max(changes.length, expected.length); i++) {
        expect(changes[i], `change ${i} of ${file}`).toEqual(expected[i]);
      }
    });
  }

  it('pins are compared by the same layout', () => {
    // The trace keys on pin indices: the TS layout must have the same pins as the C++ one
    const doc = loadDocument(readText(join(EXAMPLES, 'gallery.json'))).document;
    const sevenSegment = doc.main.components.find((c) => c.kind === 'seven_segment')!;
    expect(specOf(sevenSegment, doc.library).pins.map((p) => p.name)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp']);
  });
});
