// A test bench like tests/bench.hpp: build a circuit in code, compile it, drive its inputs and read
// its wires. Also reads the repository's examples and lessons from disk.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { Circuit, Document, connect, specOf } from '../src/app/engine/circuit';
import { Kind, Props, defaultProps, pinIndex } from '../src/app/engine/components';
import { Compiled, compile } from '../src/app/engine/compiler';
import { Simulator } from '../src/app/engine/simulator';
import { Value } from '../src/app/engine/value';

export const REPO = join(__dirname, '..', '..');
export const EXAMPLES = join(REPO, 'examples');
export const LESSONS = join(REPO, 'lessons');

export function readText(path: string): string {
  return readFileSync(path, 'utf-8');
}

export function exampleFiles(): string[] {
  return readdirSync(EXAMPLES).filter((f) => f.endsWith('.json')).sort();
}

export class Bench {
  doc = new Document();
  compiled = new Compiled();
  sim = new Simulator();

  get circuit(): Circuit {
    return this.doc.main;
  }

  add(kind: Kind, props: Partial<Props> = {}, label = ''): number {
    return this.doc.main.add(kind, 0, 0, { ...defaultProps(kind), ...props }, label);
  }
  gate(kind: Kind, inputs = 2, width = 1, delay = 1): number {
    return this.add(kind, { inputs, width, delay });
  }
  input(width = 1, label = ''): number {
    return this.add('input_pin', { width }, label);
  }
  output(width = 1, label = ''): number {
    return this.add('output_pin', { width }, label);
  }
  wire(from: number, fromPin: string, to: number, toPin: string): void {
    if (!connect(this.doc.main, this.doc.library, from, fromPin, to, toPin)) {
      throw new Error(`no such pins: ${from}.${fromPin} -> ${to}.${toPin}`);
    }
  }
  build(): this {
    this.compiled = compile(this.doc.main, this.doc.library);
    this.sim = new Simulator(this.compiled.netlist);
    return this;
  }
  errors(): string[] {
    return this.compiled.diagnostics.filter((d) => d.error).map((d) => d.message);
  }
  set(id: number, value: number): void {
    const prim = this.compiled.prim(id);
    if (prim < 0) throw new Error(`component ${id} is not a source`);
    this.sim.setSource(prim, Value.of(value, this.sim.prim(prim).source.width));
  }
  at(id: number, pin: string): Value {
    const c = this.doc.main.find(id)!;
    const net = this.compiled.net(id, pinIndex(specOf(c, this.doc.library), pin));
    return net >= 0 ? this.sim.value(net) : Value.x(1);
  }
  read(id: number): Value {
    return this.at(id, 'in');
  }
  /** A fully known value, or -1 */
  get(id: number): number {
    const v = this.read(id);
    return v.fullyKnown ? v.bits : -1;
  }
  settle(): string {
    return this.sim.settle();
  }
}
