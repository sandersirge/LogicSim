// Truth tables: the cases shared with the C++ tests (tests/truthtable_cases.json), the minimiser,
// a selection, the copy formats and a table of the full 16 bits.
import { describe, expect, it } from 'vitest';
import { join } from 'node:path';

import { loadDocument } from '../src/app/engine/json-io';
import { cellText, expressions, formatTable, minimise, truthTable } from '../src/app/engine/truth-table';
import { Value } from '../src/app/engine/value';
import { EXAMPLES, REPO, readText } from './bench';

interface Case {
  name: string;
  document: unknown;
  error?: string;
  inputs?: string[];
  outputs?: string[];
  sequential?: boolean;
  text?: string;
  expressions?: string[];
}
const data = JSON.parse(readText(join(REPO, 'tests', 'truthtable_cases.json'))) as {
  cases: Case[];
  minimise: { n: number; ones: number[]; dontCares: number[]; names: string[]; text: string }[];
};

const tableOf = (document: unknown) => {
  const loaded = loadDocument(JSON.stringify(document));
  expect(loaded.ok).toBe(true);
  return truthTable(loaded.document.main, loaded.document.library);
};

describe('truth tables', () => {
  for (const c of data.cases) {
    it(c.name, () => {
      const table = tableOf(c.document);
      if (c.error) {
        expect(table.error).toBe(c.error);
        return;
      }
      expect(table.error).toBe('');
      expect(table.inputs.map((col) => col.name)).toEqual(c.inputs);
      expect(table.outputs.map((col) => col.name)).toEqual(c.outputs);
      expect(table.sequential).toBe(c.sequential);
      expect(formatTable(table, 'text', 'binary')).toBe(c.text);
      expect(expressions(table)).toEqual(c.expressions);
    });
  }

  it('minimises', () => {
    for (const m of data.minimise) expect(minimise(m.n, m.ones, m.dontCares, m.names)).toBe(m.text);
  });

  it('copies as Markdown and CSV, and shows cells in every base', () => {
    const table = tableOf(data.cases[0].document);
    expect(formatTable(table, 'markdown', 'binary')).toBe('| A | B | Y |\n|---|---|---|\n| 0 | 0 | 0 |\n| 0 | 1 | 0 |\n| 1 | 0 | 0 |\n| 1 | 1 | 1 |\n');
    expect(formatTable(table, 'csv', 'binary')).toBe('A,B,Y\n0,0,0\n0,1,0\n1,0,0\n1,1,1\n');
    expect(cellText(Value.of(10, 4), 'hex')).toBe('A');
    expect(cellText(Value.of(10, 4), 'decimal')).toBe('10');
    expect(cellText(Value.of(10, 4), 'binary')).toBe('1010');
    expect(cellText(Value.x(4), 'hex')).toBe('X');
  });

  it('makes a table of the selected parts', () => {
    const loaded = loadDocument(readText(join(EXAMPLES, 'basics.json')));
    const main = loaded.document.main;
    const sw = main.components.find((c) => c.kind === 'switch')!;
    const led = main.components.find((c) => c.kind === 'led')!;
    const table = truthTable(main, loaded.document.library, [sw.id, led.id]);
    expect(table.inputs).toHaveLength(1);
    expect(table.outputs).toHaveLength(1);
    expect(table.rows).toHaveLength(2);
  });

  it('makes all 65 536 rows of an 8-bit adder', () => {
    const table = tableOf({
      format: 'logicsim',
      version: 1,
      circuit: {
        name: 'Adder',
        components: [
          { id: 1, type: 'input_pin', x: 2, y: 2, label: 'A', props: { width: 8 } },
          { id: 2, type: 'input_pin', x: 2, y: 6, label: 'B', props: { width: 8 } },
          { id: 3, type: 'adder', x: 14, y: 2, props: { width: 8 } },
          { id: 4, type: 'probe', x: 22, y: 2, label: 'S', props: { width: 8 } },
        ],
        wires: [
          { from: [1, 'out'], to: [3, 'A'] },
          { from: [2, 'out'], to: [3, 'B'] },
          { from: [3, 'S'], to: [4, 'in'] },
        ],
      },
    });
    expect(table.rows).toHaveLength(65536);
    expect(table.rows.every((r, row) => r.outputs[0].fullyKnown && r.outputs[0].bits === ((row >> 8) + (row & 255)) % 256)).toBe(true);
    expect(expressions(table)).toEqual([]);
  });
});
