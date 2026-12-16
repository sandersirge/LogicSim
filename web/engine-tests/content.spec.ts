// Every example and every lesson works with the web engine: files load and save unchanged, the
// computer runs its program, every lesson solution passes its check and no start circuit passes.
import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

import { compile } from '../src/app/engine/compiler';
import { loadDocument, saveDocument } from '../src/app/engine/json-io';
import { Course, loadCourse, runCheck } from '../src/app/engine/lesson';
import { Bench, EXAMPLES, LESSONS, exampleFiles, readText } from './bench';

describe('examples', () => {
  for (const file of exampleFiles()) {
    it(`${file} loads, compiles and saves unchanged`, () => {
      const loaded = loadDocument(readText(join(EXAMPLES, file)));
      expect(loaded.ok, loaded.error).toBe(true);
      expect(loaded.warnings).toEqual([]);
      expect(compile(loaded.document.main, loaded.document.library).diagnostics.filter((d) => d.error)).toEqual([]);
      const once = saveDocument(loaded.document);
      expect(saveDocument(loadDocument(once).document)).toBe(once);
    });
  }

  it('the tiny computer shows the Fibonacci numbers and halts', () => {
    const b = new Bench();
    b.doc = loadDocument(readText(join(EXAMPLES, 'cpu.json'))).document;
    b.build();
    const byLabel = (label: string) => b.doc.main.components.find((c) => c.label === label)!.id;
    const out = byLabel('OUT');
    const pc = byLabel('PC');
    const shown: number[] = [];
    let lastPc = -2;
    let same = 0;
    for (let tick = 0; tick < 6000 && same < 200; tick++) {
      b.sim.advance(1, 1_000_000);
      const v = b.get(out);
      if (shown.length === 0 || shown[shown.length - 1] !== v) shown.push(v);
      const now = b.get(pc);
      same = now === lastPc ? same + 1 : 0;
      lastPc = now;
    }
    expect(shown).toEqual([0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144]);
    expect(lastPc).toBe(13);
  });
});

async function course(): Promise<Course> {
  return loadCourse(readText(join(LESSONS, 'course.json')), async (id) => {
    const path = join(LESSONS, `${id}.json`);
    return existsSync(path) ? readText(path) : null;
  });
}

describe('lessons', () => {
  it('the course loads: seven topics, every lesson', async () => {
    const c = await course();
    expect(c.warnings).toEqual([]);
    expect(c.topics.length).toBe(7);
    expect(c.lessons.length).toBe(34);
  });

  it('every solution passes its step, and no start circuit passes already', async () => {
    const c = await course();
    for (const lesson of c.lessons) {
      let latest = lesson.start;
      lesson.steps.forEach((step, i) => {
        if (step.solution) latest = step.solution;
        if (step.check.type === 'none') return;
        const where = `${lesson.id} step ${i + 1}`;
        const solved = runCheck(step.check, latest);
        expect(solved.passed, `${where}: ${solved.message}`).toBe(true);
        const unsolved = runCheck(step.check, lesson.start);
        expect(unsolved.passed, `${where}: the start circuit passes already`).toBe(false);
        expect(unsolved.message.length).toBeGreaterThan(0);
      });
    }
  });

  it('a check says what is wrong', async () => {
    const c = await course();
    const and = c.find('and-gate')!;
    expect(runCheck(and.steps[0].check, and.start).message).toBe('Place an AND gate');
    const xor = c.find('xor-from-gates')!;
    const step = xor.steps.find((s) => s.check.type !== 'none')!;
    const message = runCheck(step.check, xor.start).message;
    expect(message).toBe('A=0, B=0: Y should be 0 but is unknown (X)');
  });
});
