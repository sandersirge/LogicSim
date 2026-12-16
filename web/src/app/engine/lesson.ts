// Lessons of the learning mode and their checks. A port of core/lesson.hpp; the file format is the
// same (lessons/<id>.json, lessons/course.json).

import { Component, Document, specOf } from './circuit';
import { Kind, Category, info, isKind } from './components';
import { compile } from './compiler';
import { documentFromJson } from './json-io';
import { Simulator } from './simulator';
import { Value } from './value';

const LESSON_VERSION = 1;
const SETTLE_BUDGET = 1_000_000;

export interface Selector {
  label: string; // "" = any label
  kind?: Kind; // undefined = any kind
  chip: string; // with kind 'chip': the chip name ("" = any)
  pin: string; // "connected" only: one pin by name ("" = any pin)
}

export interface SequenceStep {
  set: [string, number][];
  ticks: number;
  pulse: string;
  expect: [string, number][];
}

export type CheckType = 'none' | 'has' | 'connected' | 'truth_table' | 'sequence' | 'watch' | 'all';

export interface Check {
  type: CheckType;
  what: Selector;
  count: number;
  max: number;
  from: Selector;
  to: Selector;
  inputs: string[];
  outputs: string[];
  rows: number[][];
  sequence: SequenceStep[];
  ticks: number;
  values: number[];
  checks: Check[];
}

export interface CheckResult {
  passed: boolean;
  message: string;
}

export interface LessonStep {
  title: string;
  text: string;
  hints: string[];
  check: Check;
  solution?: Document;
}

export interface Lesson {
  id: string;
  title: string;
  summary: string;
  difficulty: number;
  start: Document;
  locked: number[];
  steps: LessonStep[];
}

export interface LessonLoad {
  ok: boolean;
  error: string;
  lesson?: Lesson;
}

export interface Topic {
  id: string;
  title: string;
  description: string;
  lessons: number[]; // indices into Course.lessons
}

export class Course {
  topics: Topic[] = [];
  lessons: Lesson[] = [];
  warnings: string[] = [];

  find(id: string): Lesson | undefined {
    return this.lessons.find((l) => l.id === id);
  }
}

const emptySelector = (): Selector => ({ label: '', chip: '', pin: '' });

export function emptyCheck(type: CheckType = 'none'): Check {
  return {
    type, what: emptySelector(), count: 1, max: -1, from: emptySelector(), to: emptySelector(), inputs: [],
    outputs: [], rows: [], sequence: [], ticks: 0, values: [], checks: [],
  };
}

// ------------------------------------------------------------------------------------- Checks

function matches(s: Selector, c: Component): boolean {
  if (s.label !== '' && c.label !== s.label) return false;
  if (s.kind && c.kind !== s.kind) return false;
  return s.chip === '' || (c.kind === 'chip' && c.props.chip === s.chip);
}

/** "an AND gate", "a switch called A", "a "Half adder" chip" */
export function describe(s: Selector): string {
  let what = 'a part';
  if (s.kind === 'chip' && s.chip !== '') {
    what = `a "${s.chip}" chip`;
  } else if (s.kind) {
    const kind = info(s.kind);
    const name = kind.name;
    const acronym = name.length > 1 && /^[A-Z]+$/.test(name);
    let vowelSound = acronym ? 'AEFHILMNORSX'.includes(name[0]) : 'AEIOU'.includes(name[0].toUpperCase());
    if (name === 'NOT' || name === 'NAND' || name === 'NOR') vowelSound = false;
    const gate = kind.category === ('Gates' as Category) && s.kind !== 'buffer';
    const lower = acronym ? name : name[0].toLowerCase() + name.slice(1);
    what = `${vowelSound ? 'an' : 'a'} ${lower}${gate ? ' gate' : ''}`;
  }
  if (s.label !== '') what += ` called ${s.label}`;
  return what;
}

function valueText(v: Value): string {
  if (!v.fullyKnown) return v.isX ? 'unknown (X)' : v.binary();
  return String(v.bits);
}

const isInput = (kind: Kind) => kind === 'switch' || kind === 'button' || kind === 'input_pin';

/** A compiled circuit with its inputs and outputs found by label */
export class Runner {
  readonly problem: string = '';
  private readonly sim: Simulator = new Simulator();
  private readonly inputs = new Map<string, number>(); // label -> primitive
  private readonly outputs = new Map<string, number>(); // label -> net

  constructor(private readonly doc: Document, inputs: string[], outputs: string[]) {
    const compiled = compile(doc.main, doc.library);
    const error = compiled.diagnostics.find((d) => d.error);
    if (error) {
      this.problem = 'Fix the problems in the circuit first: ' + error.message;
      return;
    }
    this.sim = new Simulator(compiled.netlist);
    for (const name of inputs) {
      const c = this.findLabel(name, true);
      if (!c || compiled.prim(c.id) < 0) {
        this.problem = `There is no switch, button or input pin called ${name}`;
        return;
      }
      this.inputs.set(name, compiled.prim(c.id));
    }
    for (const name of outputs) {
      const c = this.findLabel(name, false);
      if (!c) {
        this.problem = `Nothing in the circuit is called ${name}`;
        return;
      }
      const spec = specOf(c, doc.library);
      if (spec.pins.length === 0) {
        this.problem = `${name} has no pins to read`;
        return;
      }
      const pin = Math.max(0, spec.pins.findIndex((p) => p.output));
      this.outputs.set(name, compiled.net(c.id, pin));
    }
  }

  set(name: string, value: number): void {
    const prim = this.inputs.get(name)!;
    this.sim.setSource(prim, Value.of(value, this.sim.prim(prim).source.width));
  }
  settle(): boolean {
    return this.sim.settle(SETTLE_BUDGET) === 'stable';
  }
  advance(ticks: number): void {
    this.sim.advance(ticks, SETTLE_BUDGET);
  }
  read(name: string): Value {
    const net = this.outputs.get(name)!;
    return net >= 0 ? this.sim.value(net) : Value.x(1);
  }

  private findLabel(label: string, input: boolean): Component | undefined {
    return this.doc.main.components.find((c) => c.label === label && (!input || isInput(c.kind)));
  }
}

function checkHas(check: Check, doc: Document): CheckResult {
  const found = doc.main.components.filter((c) => matches(check.what, c)).length;
  const what = describe(check.what);
  if (check.max >= 0 && found > check.max) {
    if (check.max === 0) return { passed: false, message: `Do it without ${what}: take ${found === 1 ? 'it' : 'them'} out` };
    return { passed: false, message: `Use at most ${check.max} of ${what} (${found} now)` };
  }
  if (found >= check.count) return { passed: true, message: '' };
  if (check.count > 1) return { passed: false, message: `Place ${check.count} of ${what} (${found} so far)` };
  return { passed: false, message: `Place ${what}` };
}

function checkConnected(check: Check, doc: Document): CheckResult {
  const compiled = compile(doc.main, doc.library);
  const nets = (s: Selector): number[] => {
    const result: number[] = [];
    for (const c of doc.main.components) {
      if (!matches(s, c)) continue;
      specOf(c, doc.library).pins.forEach((pin, i) => {
        if (s.pin === '' || pin.name === s.pin) {
          const net = compiled.net(c.id, i);
          if (net >= 0) result.push(net);
        }
      });
    }
    return result;
  };
  const b = nets(check.to);
  if (nets(check.from).some((net) => b.includes(net))) return { passed: true, message: '' };
  return { passed: false, message: `Connect ${describe(check.from)} to ${describe(check.to)}` };
}

function assignments(names: string[], values: number[]): string {
  return names.map((n, i) => `${n}=${values[i]}`).join(', ');
}

function checkTruthTable(check: Check, doc: Document): CheckResult {
  const runner = new Runner(doc, check.inputs, check.outputs);
  if (runner.problem) return { passed: false, message: runner.problem };
  for (const row of check.rows) {
    check.inputs.forEach((name, i) => runner.set(name, row[i]));
    const when = assignments(check.inputs, row);
    if (!runner.settle()) return { passed: false, message: `With ${when} the circuit does not settle (it oscillates)` };
    for (let k = 0; k < check.outputs.length; k++) {
      const want = row[check.inputs.length + k];
      const got = runner.read(check.outputs[k]);
      if (!got.fullyKnown || got.bits !== ((want & got.mask) >>> 0)) {
        return { passed: false, message: `${when}: ${check.outputs[k]} should be ${want} but is ${valueText(got)}` };
      }
    }
  }
  return { passed: true, message: '' };
}

function checkWatch(check: Check, doc: Document): CheckResult {
  const runner = new Runner(doc, [], check.outputs);
  if (runner.problem) return { passed: false, message: runner.problem };
  const name = check.outputs[0];
  const seen: number[] = [];
  let unknown = false;
  runner.settle();
  for (let t = 0; t <= check.ticks && seen.length <= check.values.length; t++) {
    const v = runner.read(name);
    if (!v.fullyKnown) unknown = true;
    else if (seen.length === 0 || seen[seen.length - 1] !== v.bits) seen.push(v.bits);
    runner.advance(1);
  }
  if (seen.length === check.values.length && seen.every((v, i) => v === check.values[i])) return { passed: true, message: '' };
  let got = seen.length === 0 ? (unknown ? 'only unknown (X)' : 'nothing') : seen.join(', ');
  if (seen.length > check.values.length) got += ' ...';
  return { passed: false, message: `${name} should show ${check.values.join(', ')} but showed ${got}` };
}

function checkSequence(check: Check, doc: Document): CheckResult {
  const runner = new Runner(doc, check.inputs, check.outputs);
  if (runner.problem) return { passed: false, message: runner.problem };
  runner.settle();
  for (let s = 0; s < check.sequence.length; s++) {
    const step = check.sequence[s];
    const done: string[] = [];
    for (const [name, value] of step.set) {
      runner.set(name, value);
      done.push(`${name}=${value}`);
    }
    if (!runner.settle()) return { passed: false, message: `Step ${s + 1}: the circuit does not settle (it oscillates)` };
    if (step.ticks > 0) {
      runner.advance(step.ticks);
      done.push(`${step.ticks} ticks`);
    }
    if (step.pulse !== '') {
      runner.set(step.pulse, 1);
      runner.settle();
      runner.set(step.pulse, 0);
      if (!runner.settle()) return { passed: false, message: `Step ${s + 1}: the circuit does not settle (it oscillates)` };
      done.push(`a ${step.pulse} pulse`);
    }
    for (const [name, want] of step.expect) {
      const got = runner.read(name);
      if (!got.fullyKnown || got.bits !== ((want & got.mask) >>> 0)) {
        const after = done.length > 0 ? ` (after ${done.join(', ')})` : '';
        return { passed: false, message: `Step ${s + 1}${after}: ${name} should be ${want} but is ${valueText(got)}` };
      }
    }
  }
  return { passed: true, message: '' };
}

/** Runs a check on a document (compiled and simulated from power-on) */
export function runCheck(check: Check, doc: Document): CheckResult {
  switch (check.type) {
    case 'none': return { passed: true, message: '' };
    case 'has': return checkHas(check, doc);
    case 'connected': return checkConnected(check, doc);
    case 'truth_table': return checkTruthTable(check, doc);
    case 'sequence': return checkSequence(check, doc);
    case 'watch': return checkWatch(check, doc);
    case 'all':
      for (const part of check.checks) {
        const result = runCheck(part, doc);
        if (!result.passed) return result;
      }
      return { passed: true, message: '' };
  }
}

// ------------------------------------------------------------------------------------ Loading

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

class LoadError extends Error {}
function fail(message: string): never {
  throw new LoadError(message);
}

function field<T>(j: Json, key: string): T {
  if (j[key] === undefined) fail(`"${key}" is missing`);
  return j[key] as T;
}

function selectorFromJson(j: unknown): Selector {
  if (!isObject(j)) fail('a part selector must be an object like {"label": "A"}');
  const s: Selector = { label: (j['label'] as string) ?? '', chip: (j['chip'] as string) ?? '', pin: (j['pin'] as string) ?? '' };
  if (j['kind'] !== undefined) {
    const id = String(j['kind']);
    if (!isKind(id)) fail(`unknown part kind "${id}"`);
    s.kind = id;
  }
  if (s.chip !== '') s.kind = 'chip';
  return s;
}

function valuesFromJson(j: unknown): [string, number][] {
  return isObject(j) ? Object.entries(j).map(([k, v]) => [k, Number(v) >>> 0]) : [];
}

function checkFromJson(j: Json): Check {
  const type = (j['type'] as string) ?? '';
  const check = emptyCheck();
  if (type === 'has') {
    check.type = 'has';
    check.what = selectorFromJson(j);
    check.max = (j['max'] as number) ?? -1;
    check.count = (j['count'] as number) ?? (check.max >= 0 ? 0 : 1);
  } else if (type === 'connected') {
    check.type = 'connected';
    check.from = selectorFromJson(field(j, 'from'));
    check.to = selectorFromJson(field(j, 'to'));
  } else if (type === 'truth_table') {
    check.type = 'truth_table';
    check.inputs = field<string[]>(j, 'inputs');
    check.outputs = field<string[]>(j, 'outputs');
    check.rows = field<number[][]>(j, 'rows');
    for (const row of check.rows) {
      if (row.length !== check.inputs.length + check.outputs.length) {
        fail(`a truth table row has ${row.length} values, not ${check.inputs.length + check.outputs.length}`);
      }
    }
    if (check.rows.length === 0) fail('a truth table needs rows');
  } else if (type === 'sequence') {
    check.type = 'sequence';
    check.inputs = field<string[]>(j, 'inputs');
    check.outputs = field<string[]>(j, 'outputs');
    for (const js of field<Json[]>(j, 'steps')) {
      const step: SequenceStep = {
        set: valuesFromJson(js['set']), ticks: (js['ticks'] as number) ?? 0, pulse: (js['pulse'] as string) ?? '',
        expect: valuesFromJson(js['expect']),
      };
      for (const [name] of step.set) if (!check.inputs.includes(name)) fail(`sequence sets ${name}, which is not in its inputs`);
      if (step.pulse !== '' && !check.inputs.includes(step.pulse)) fail(`sequence pulses ${step.pulse}, which is not in its inputs`);
      for (const [name] of step.expect) if (!check.outputs.includes(name)) fail(`sequence expects ${name}, which is not in its outputs`);
      check.sequence.push(step);
    }
  } else if (type === 'watch') {
    check.type = 'watch';
    check.outputs = [field<string>(j, 'output')];
    check.ticks = field<number>(j, 'ticks');
    check.values = field<number[]>(j, 'values');
    if (check.values.length === 0 || check.ticks === 0) fail('a watch check needs ticks and values');
  } else if (type === 'all') {
    check.type = 'all';
    check.checks = field<Json[]>(j, 'checks').map(checkFromJson);
  } else {
    fail(`unknown check type "${type}"`);
  }
  return check;
}

function documentFrom(j: unknown, what: string): Document {
  const file: Json = { format: 'logicsim', version: 1 };
  if (isObject(j)) {
    if (j['circuit'] !== undefined) file['circuit'] = j['circuit'];
    if (j['chips'] !== undefined) file['chips'] = j['chips'];
  }
  const loaded = documentFromJson(file);
  if (!loaded.ok) fail(`${what}: ${loaded.error}`);
  if (loaded.warnings.length > 0) fail(`${what}: ${loaded.warnings[0]}`);
  return loaded.document;
}

export function lessonFromJson(j: unknown): LessonLoad {
  try {
    if (!isObject(j) || j['format'] !== 'logicsim-lesson') return { ok: false, error: 'Not a LogicSim lesson' };
    if (((j['version'] as number) ?? 0) > LESSON_VERSION) return { ok: false, error: 'The lesson needs a newer version of LogicSim' };
    const lesson: Lesson = {
      id: field<string>(j, 'id'), title: field<string>(j, 'title'), summary: (j['summary'] as string) ?? '',
      difficulty: Math.min(Math.max((j['difficulty'] as number) ?? 1, 1), 3),
      start: documentFrom(j['start'] ?? {}, 'start circuit'), locked: (j['locked'] as number[]) ?? [], steps: [],
    };
    for (const id of lesson.locked) {
      if (!lesson.start.main.find(id)) fail(`locked part ${id} is not in the start circuit`);
    }
    const steps = field<Json[]>(j, 'steps');
    steps.forEach((js, i) => {
      try {
        const step: LessonStep = {
          title: (js['title'] as string) ?? '', text: field<string>(js, 'text'), hints: (js['hints'] as string[]) ?? [],
          check: js['check'] !== undefined ? checkFromJson(js['check'] as Json) : emptyCheck(),
        };
        if (js['solution'] !== undefined) step.solution = documentFrom(js['solution'], 'solution');
        if (step.check.type !== 'none' && !step.solution) fail('a step with a check needs a solution');
        lesson.steps.push(step);
      } catch (e) {
        fail(`step ${i + 1}: ${(e as Error).message}`);
      }
    });
    if (lesson.steps.length === 0) fail('a lesson needs steps');
    return { ok: true, error: '', lesson };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export function loadLesson(text: string): LessonLoad {
  try {
    return lessonFromJson(JSON.parse(text));
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/**
 * Builds the course from course.json and a way to read each lesson's text (from the server, or
 * from disk in the tests). Problems with single lessons become warnings.
 */
export async function loadCourse(courseText: string | null, readLesson: (id: string) => Promise<string | null>): Promise<Course> {
  const course = new Course();
  if (courseText === null) {
    course.warnings.push('Could not open course.json');
    return course;
  }
  let j: unknown;
  try {
    j = JSON.parse(courseText);
  } catch (e) {
    course.warnings.push(`course.json: ${(e as Error).message}`);
    return course;
  }
  if (!isObject(j) || j['format'] !== 'logicsim-course') {
    course.warnings.push('course.json is not a LogicSim course');
    return course;
  }
  for (const jt of (j['topics'] as Json[]) ?? []) {
    const topic: Topic = {
      id: String(jt['id']), title: String(jt['title']), description: (jt['description'] as string) ?? '', lessons: [],
    };
    for (const id of (jt['lessons'] as string[]) ?? []) {
      if (course.find(id)) {
        course.warnings.push(`Lesson ${id} is listed twice`);
        continue;
      }
      const text = await readLesson(id);
      if (text === null) {
        course.warnings.push(`Could not open ${id}.json`);
        continue;
      }
      const loaded = loadLesson(text);
      if (!loaded.ok || !loaded.lesson) {
        course.warnings.push(`${id}.json: ${loaded.error}`);
        continue;
      }
      if (loaded.lesson.id !== id) {
        course.warnings.push(`${id}.json has the id "${loaded.lesson.id}"; it should match the file name`);
        continue;
      }
      topic.lessons.push(course.lessons.length);
      course.lessons.push(loaded.lesson);
    }
    course.topics.push(topic);
  }
  return course;
}
