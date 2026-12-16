// The tiny computer's assembler: the cases shared with the C++ tests (tests/assembler_cases.json),
// the instruction table against tools/examples/cpu_isa.json, the program in cpu.json, and
// disassembling and assembling again.
import { describe, expect, it } from 'vitest';
import { join } from 'node:path';

import { INSTRUCTIONS, assemble, disassemble, errorText, listing } from '../src/app/engine/assembler';
import { loadDocument } from '../src/app/engine/json-io';
import { EXAMPLES, REPO, readText } from './bench';

interface Case {
  name: string;
  source: string;
  capacity?: number;
  words?: number[];
  errors?: string[];
}
const cases = JSON.parse(readText(join(REPO, 'tests', 'assembler_cases.json'))) as {
  cases: Case[];
  disassemble: { word: number; text: string }[];
};

describe('assembler', () => {
  for (const c of cases.cases) {
    it(c.name, () => {
      const a = assemble(c.source, c.capacity ?? 256);
      if (c.words) {
        expect(a.errors.map(errorText)).toEqual([]);
        expect(a.words).toEqual(c.words);
        expect(a.lines.length).toBe(a.words.length);
      } else {
        expect(a.errors.map(errorText)).toEqual(c.errors);
        expect(a.words).toEqual([]);
      }
    });
  }

  it('disassembles', () => {
    for (const d of cases.disassemble) expect(disassemble(d.word)).toBe(d.text);
  });

  it('has the instruction set of cpu_isa.json', () => {
    const isa = JSON.parse(readText(join(REPO, 'tools', 'examples', 'cpu_isa.json'))) as { instructions: unknown[] };
    expect(INSTRUCTIONS).toEqual(isa.instructions);
  });

  it("assembles cpu.json's program to exactly its words", () => {
    const loaded = loadDocument(readText(join(EXAMPLES, 'cpu.json')));
    expect(loaded.ok).toBe(true);
    const rom = loaded.document.main.components.find((c) => c.kind === 'rom')!;
    expect(rom.props.source).not.toBe('');
    const a = assemble(rom.props.source, 1 << rom.props.addressBits);
    expect(a.errors).toEqual([]);
    expect(a.words.length).toBe(14);
    const words = [...a.words];
    while (words.length < rom.props.data.length) words.push(0);
    expect(words).toEqual(rom.props.data);
    expect(listing(rom.props.data).startsWith('00: 101  LDI 1\n01: 300  STA 0\n')).toBe(true);
  });

  it('gives every word back after disassembling', () => {
    const all = Array.from({ length: 4096 }, (_, w) => w);
    const a = assemble(all.map(disassemble).join('\n'), 4096);
    expect(a.errors).toEqual([]);
    expect(a.words).toEqual(all);
  });
});
