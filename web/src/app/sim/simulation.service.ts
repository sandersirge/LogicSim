// The circuit on screen and its live simulation: loading, running at a speed, stepping, power-on,
// and the clicks on switches, buttons and input pins. A port of the simulation half of
// gui/editor.cpp. It runs in the page with an event budget per frame, like the desktop app.

import { Injectable, computed, signal } from '@angular/core';

import { Component, Document, specOf } from '../engine/circuit';
import { Compiled, compile } from '../engine/compiler';
import { documentFromJson } from '../engine/json-io';
import { Simulator } from '../engine/simulator';
import { Value } from '../engine/value';
import { Animator } from '../canvas/animator';

const EVENT_BUDGET = 300_000; // per chunk; more means the circuit does not settle
const FRAME_MS = 10; // time the simulation may take per frame

@Injectable({ providedIn: 'root' })
export class SimulationService {
  readonly animator = new Animator();

  /** Bumped whenever the document or the simulation changes (the view redraws from it) */
  readonly revision = signal(0);
  readonly name = signal('Untitled');
  readonly running = signal(true);
  readonly ticksPerSecond = signal(20);
  readonly time = signal(0);
  readonly oscillating = signal(false);
  /** The page cannot simulate as fast as set */
  readonly behind = signal(false);
  readonly eventsPerSecond = signal(0);
  readonly problems = signal<string[]>([]);
  readonly parts = computed(() => (this.revision(), this.document.main.components.length));
  readonly nets = computed(() => (this.revision(), this.compiled.netlist.nets.length));

  document = new Document();
  compiled = new Compiled();
  sim = new Simulator();
  private tickDebt = 0;
  private eventCounter = 0;
  private eventTimer = 0;

  constructor() {
    this.rebuild();
  }

  /** Shows a document from parsed JSON (a circuit file); returns an error message or "" */
  loadJson(json: unknown, name: string): string {
    const loaded = documentFromJson(json);
    if (!loaded.ok) return loaded.error;
    this.load(loaded.document, loaded.document.main.name || name);
    return loaded.warnings.length > 0 ? `Some parts were skipped: ${loaded.warnings.join('; ')}` : '';
  }

  load(document: Document, name: string): void {
    this.document = document;
    this.name.set(name);
    this.rebuild();
  }

  /** Compiles the document again and powers on */
  rebuild(): void {
    this.compiled = compile(this.document.main, this.document.library);
    this.sim = new Simulator(this.compiled.netlist);
    this.problems.set(this.compiled.diagnostics.filter((d) => d.error).map((d) => d.message));
    this.animator.clear();
    this.animator.drivers = this.driversByNet();
    this.sim.onChange = (net, value, previous) => this.animator.netChanged(net, value, previous, performance.now());
    this.tickDebt = 0;
    this.oscillating.set(false);
    this.time.set(0);
    this.revision.update((r) => r + 1);
  }

  /** Power-on again: every wire unknown, stored values 0 */
  reset(): void {
    this.rebuild();
  }

  setRunning(running: boolean): void {
    this.running.set(running);
  }

  setSpeed(ticksPerSecond: number): void {
    this.ticksPerSecond.set(ticksPerSecond);
    this.animator.ticksPerSecond = ticksPerSecond;
  }

  /** Called every frame with the time since the last one */
  update(seconds: number): void {
    this.eventTimer += seconds;
    if (this.eventTimer >= 1) {
      this.eventsPerSecond.set(this.eventCounter);
      this.eventCounter = 0;
      this.eventTimer = 0;
    }
    if (!this.running()) return;
    this.tickDebt += this.ticksPerSecond() * seconds;
    const ticks = Math.floor(this.tickDebt);
    if (ticks === 0) return;
    // In chunks, so a frame never takes much longer than FRAME_MS however fast the speed is set
    const deadline = performance.now() + FRAME_MS;
    const chunk = Math.max(1, Math.ceil(ticks / 16));
    let done = 0;
    let oscillating = false;
    while (done < ticks) {
      const step = Math.min(chunk, ticks - done);
      const result = this.sim.advance(step, EVENT_BUDGET);
      this.eventCounter += result.events;
      done += step;
      if (result.budgetExhausted) {
        oscillating = true;
        break;
      }
      if (performance.now() > deadline) break;
    }
    this.tickDebt -= done;
    // Ticks left over: the page cannot keep up, so the simulation runs slower than set
    this.behind.set(done < ticks && !oscillating);
    if (done < ticks) this.tickDebt = 0;
    this.oscillating.set(oscillating);
    this.time.set(this.sim.now());
  }

  stepTick(): void {
    this.running.set(false);
    this.oscillating.set(this.sim.advance(1, EVENT_BUDGET).budgetExhausted);
    this.time.set(this.sim.now());
  }

  stepEvent(): void {
    this.running.set(false);
    this.sim.stepEvent();
    this.time.set(this.sim.now());
  }

  pinValue(component: number, pin: number): Value {
    const net = this.compiled.net(component, pin);
    return net >= 0 ? this.sim.value(net) : Value.x(1);
  }

  isInteractive(c: Component): boolean {
    return c.kind === 'switch' || c.kind === 'button' || c.kind === 'input_pin';
  }

  /** A switch flips, a button is pressed or let go, an input pin's bit flips */
  interact(c: Component, press: boolean, bit = 0): void {
    const prim = this.compiled.prim(c.id);
    if (c.kind === 'button') {
      if (prim >= 0) this.sim.setSource(prim, Value.of(press ? 1 : 0, 1));
      return;
    }
    if (press) return; // switches and pins change when the click ends
    if (c.kind === 'switch') c.props.value ^= 1;
    else if (c.kind === 'input_pin') c.props.value = (c.props.value ^ (1 << bit)) >>> 0;
    else return;
    if (prim >= 0) this.sim.setSource(prim, Value.of(c.props.value, c.props.width));
  }

  private driversByNet(): Map<number, number[]> {
    const drivers = new Map<number, number[]>();
    for (const c of this.document.main.components) {
      const spec = specOf(c, this.document.library);
      spec.pins.forEach((pin, i) => {
        if (!pin.output) return;
        const net = this.compiled.net(c.id, i);
        if (net < 0) return;
        if (!drivers.has(net)) drivers.set(net, []);
        drivers.get(net)!.push(c.id);
      });
    }
    return drivers;
  }
}
