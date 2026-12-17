// Event-driven simulation of a netlist. A port of core/simulator.hpp: time in ticks, a primitive's
// changed outputs take effect after its delay, a newer event at the same tick replaces the pending
// one (no zero-width glitches), feedback loops work, and every call has an event budget.

import { Netlist, Prim, evaluate, isBus, isSource, resetState } from './netlist';
import { Value, logicNot, resolve } from './value';

export const NEVER = Number.MAX_SAFE_INTEGER;

export type SettleResult = 'stable' | 'oscillating';

export interface AdvanceResult {
  events: number;
  budgetExhausted: boolean;
}

interface Event {
  time: number;
  seq: number;
  net: number; // >= 0: the net takes value; < 0: clock primitive -net-1 toggles
  value: Value | null;
}

/** A binary min-heap of events by (time, seq) */
class EventQueue {
  private items: Event[] = [];

  get size(): number {
    return this.items.length;
  }
  top(): Event {
    return this.items[0];
  }
  push(e: Event): void {
    const a = this.items;
    a.push(e);
    let i = a.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!before(a[i], a[parent])) break;
      [a[i], a[parent]] = [a[parent], a[i]];
      i = parent;
    }
  }
  pop(): Event {
    const a = this.items;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && before(a[l], a[m])) m = l;
        if (r < a.length && before(a[r], a[m])) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
  all(): readonly Event[] {
    return this.items;
  }
  clear(): void {
    this.items = [];
  }
}

function before(a: Event, b: Event): boolean {
  return a.time !== b.time ? a.time < b.time : a.seq < b.seq;
}

function sameShape(a: Prim, na: Netlist, b: Prim, nb: Netlist): boolean {
  if (a.kind !== b.kind || a.in.length !== b.in.length || a.out.length !== b.out.length) return false;
  for (let i = 0; i < a.in.length; i++) {
    if (na.nets[a.in[i]].width !== nb.nets[b.in[i]].width) return false;
  }
  for (let i = 0; i < a.out.length; i++) {
    if (na.nets[a.out[i]].width !== nb.nets[b.out[i]].width) return false;
  }
  return true;
}

/** A watched net's value over time, for the timing diagram */
export interface Change {
  tick: number;
  value: Value;
}

export class History {
  /** The first is the value when recording started (or the oldest kept) */
  changes: Change[] = [];
  /** Older changes were dropped to stay within the limit */
  truncated = false;

  /** The value at a tick (X before the first change) */
  at(tick: number, width: number): Value {
    let lo = 0;
    let hi = this.changes.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.changes[mid].tick <= tick) lo = mid + 1;
      else hi = mid;
    }
    return lo === 0 ? Value.x(width) : this.changes[lo - 1].value;
  }

  clone(): History {
    const h = new History();
    h.changes = [...this.changes];
    h.truncated = this.truncated;
    return h;
  }
}

export const DEFAULT_HISTORY = 20_000;

interface Watched {
  history: History;
  limit: number;
}

/** Called for every net whose value changes (used by the canvas to start signal animations) */
export type ChangeListener = (net: number, value: Value, previous: Value, time: number) => void;

export class Simulator {
  readonly netlist: Netlist;
  private values: Value[] = [];
  private scheduled: Value[] = [];
  private scheduledTime: number[] = [];
  private scheduledSeq: number[] = [];
  private changed: number[] = [];
  private queue = new EventQueue();
  private cancelled = new Set<number>();
  private seq = 0;
  private time = 0;
  private netEvents = 0;
  private total = 0;
  private histories = new Map<number, Watched>();
  onChange: ChangeListener | null = null;

  constructor(netlist: Netlist = new Netlist()) {
    this.netlist = netlist;
    this.reset();
  }

  /** Power-on: every net X, stored values 0, sources drive their values at tick 0 */
  reset(): void {
    for (const [net, watched] of this.histories) {
      watched.history = new History();
      watched.history.changes.push({ tick: 0, value: Value.x(this.netlist.nets[net].width) });
    }
    const n = this.netlist.nets.length;
    this.values = this.netlist.nets.map((net) => Value.x(net.width));
    this.scheduled = [...this.values];
    this.scheduledTime = new Array<number>(n).fill(NEVER);
    this.scheduledSeq = new Array<number>(n).fill(0);
    this.changed = new Array<number>(n).fill(NEVER);
    this.queue.clear();
    this.cancelled.clear();
    this.seq = 0;
    this.time = 0;
    this.netEvents = 0;
    this.total = 0;

    this.netlist.prims.forEach((p, index) => {
      resetState(p);
      if (isSource(p.kind)) {
        this.schedule(p.out[0], p.source, 0);
        if (p.kind === 'clock') {
          this.queue.push({ time: Math.floor(p.props.period / 2), seq: this.seq++, net: -index - 1, value: null });
        }
      }
    });
    // Stored values show up on their outputs at once
    for (const p of this.netlist.prims) {
      switch (p.kind) {
        case 'sr_latch': case 'd_latch': case 'd_flip_flop': case 'jk_flip_flop': case 't_flip_flop':
          this.schedule(p.out[0], p.state, 0);
          this.schedule(p.out[1], logicNot(p.state), 0);
          break;
        case 'register': case 'counter':
          this.schedule(p.out[0], p.state, 0);
          break;
        default:
          break;
      }
    }
  }

  /**
   * Instead of a power-on: continues a previous simulation of the same circuit before it was edited.
   * Primitives still there (same component path, kind and widths) keep their stored values, RAM
   * contents and clock phase, the nets they drive keep their values, and time goes on.
   */
  carryOver(previous: Simulator): void {
    this.reset();
    this.queue.clear();
    this.cancelled.clear();
    this.netEvents = 0;
    this.scheduledTime.fill(NEVER);
    this.time = previous.time;
    this.total = previous.total;

    const beforeByPath = new Map<string, number>();
    previous.netlist.prims.forEach((p, i) => {
      if (p.path.length > 0 && !beforeByPath.has(p.path.join('/'))) beforeByPath.set(p.path.join('/'), i);
    });
    const toggles = new Map<number, number>();
    for (const e of previous.queue.all()) {
      if (e.net < 0) {
        const prim = -e.net - 1;
        toggles.set(prim, Math.min(toggles.get(prim) ?? NEVER, e.time));
      }
    }

    this.netlist.prims.forEach((p, index) => {
      const match = p.path.length > 0 ? beforeByPath.get(p.path.join('/')) : undefined;
      let old: Prim | null = null;
      if (match !== undefined) {
        const candidate = previous.netlist.prims[match];
        if (sameShape(p, this.netlist, candidate, previous.netlist)) old = candidate;
      }
      if (old) {
        if (old.state.width === p.state.width) p.state = old.state;
        p.previousClock = old.previousClock;
        if (p.kind === 'ram' && old.memory.length === p.memory.length) p.memory = [...old.memory];
        if (p.kind === 'clock' || p.kind === 'button') p.source = old.source;
        p.out.forEach((net, k) => {
          this.values[net] = previous.values[old!.out[k]];
          this.changed[net] = previous.changed[old!.out[k]];
          // A watched net keeps what it recorded
          const h = previous.histories.get(old!.out[k]);
          if (h) this.histories.set(net, { history: h.history.clone(), limit: h.limit });
        });
      }
      if (p.kind === 'clock') {
        let next = this.time + Math.floor(p.props.period / 2);
        if (old && match !== undefined && toggles.has(match)) next = Math.min(next, toggles.get(match)!);
        this.queue.push({ time: next, seq: this.seq++, net: -index - 1, value: null });
      }
    });
    this.scheduled = [...this.values];
    for (let i = 0; i < this.netlist.prims.length; i++) this.evaluatePrim(i);
    // Buses take the value their drivers carried over to
    this.netlist.nets.forEach((net, i) => {
      if (isBus(net)) this.schedule(i, this.resolveBus(i).value, this.time);
    });
  }

  private resolveBus(net: number): { value: Value; conflict: number } {
    const bus = this.netlist.nets[net];
    return resolve(bus.drivers.map((d) => this.values[d]), bus.pull, bus.width);
  }

  /** The bits of a bus that two drivers drive to different values (0 for other nets) */
  conflict(net: number): number {
    if (net < 0 || !isBus(this.netlist.nets[net])) return 0;
    return this.resolveBus(net).conflict;
  }

  /** Every bus with a conflict now */
  conflicts(): number[] {
    const nets: number[] = [];
    this.netlist.nets.forEach((net, i) => {
      if (isBus(net) && this.resolveBus(i).conflict !== 0) nets.push(i);
    });
    return nets;
  }

  /** Sets a switch, button or input pin (takes effect at now()) */
  setSource(index: number, value: Value): void {
    const p = this.netlist.prims[index];
    const v = Value.make(value.bits, value.known, p.source.width);
    p.source = v;
    this.schedule(p.out[0], v, this.time);
  }

  source(index: number): Value {
    return this.netlist.prims[index].source;
  }

  prim(index: number): Prim {
    return this.netlist.prims[index];
  }

  /** Processes the next pending event only; false when nothing is pending */
  stepEvent(): boolean {
    if (this.queue.size === 0) return false;
    this.process(this.queue.pop());
    return true;
  }

  /** Processes everything before now() + ticks (or until the budget runs out), then time moves there */
  advance(ticks: number, maxEvents = Number.MAX_SAFE_INTEGER): AdvanceResult {
    const result: AdvanceResult = { events: 0, budgetExhausted: false };
    const end = this.time + ticks;
    while (this.queue.size > 0 && this.queue.top().time < end) {
      if (result.events >= maxEvents) {
        result.budgetExhausted = true;
        return result;
      }
      const before = this.total;
      this.process(this.queue.pop());
      result.events += this.total - before;
    }
    this.time = end;
    return result;
  }

  /** Runs until no change is pending apart from clock ticks */
  settle(maxEvents = 1_000_000): SettleResult {
    let events = 0;
    while (this.netEvents > 0) {
      if (events >= maxEvents) return 'oscillating';
      const before = this.total;
      this.process(this.queue.pop());
      events += this.total - before;
    }
    return 'stable';
  }

  /**
   * Records the changes of a net (the timing diagram), at most limit of them: the oldest are
   * dropped. Watching a net that is already watched keeps its history (a new limit applies).
   * reset() starts every history again; carryOver() keeps those of the nets it carries over.
   */
  watch(net: number, limit = DEFAULT_HISTORY): void {
    limit = Math.max(limit, 2);
    const watched = this.histories.get(net);
    if (watched) {
      watched.limit = limit;
      return;
    }
    const history = new History();
    history.changes.push({ tick: this.time, value: this.values[net] });
    this.histories.set(net, { history, limit });
  }
  unwatch(net: number): void {
    this.histories.delete(net);
  }
  unwatchAll(): void {
    this.histories.clear();
  }
  watching(net: number): boolean {
    return this.histories.has(net);
  }
  /** null when the net is not watched */
  history(net: number): History | null {
    return this.histories.get(net)?.history ?? null;
  }

  private record(net: number): void {
    const watched = this.histories.get(net);
    if (!watched) return;
    const changes = watched.history.changes;
    const v = this.values[net];
    const last = changes[changes.length - 1];
    if (last && last.tick === this.time) {
      changes[changes.length - 1] = { tick: this.time, value: v }; // a change at the same tick replaces the last one
      if (changes.length >= 2 && changes[changes.length - 2].value.equals(v)) changes.pop(); // and that undid it
      return;
    }
    changes.push({ tick: this.time, value: v });
    if (changes.length > watched.limit) {
      // Drop the oldest half at once (so dropping is rare)
      changes.splice(0, Math.floor(watched.limit / 2));
      watched.history.truncated = true;
    }
  }

  /** The first tick that has not been processed yet */
  now(): number {
    return this.time;
  }
  value(net: number): Value {
    return this.values[net];
  }
  lastChange(net: number): number {
    return this.changed[net];
  }
  everChanged(net: number): boolean {
    return this.changed[net] !== NEVER;
  }
  pendingEvents(): number {
    return this.netEvents;
  }
  totalEvents(): number {
    return this.total;
  }

  private schedule(net: number, value: Value, time: number): void {
    if (value.equals(this.scheduled[net])) return;
    if (this.scheduledTime[net] === time) {
      this.cancelled.add(this.scheduledSeq[net]);
      this.netEvents--;
    }
    this.scheduled[net] = value;
    this.scheduledTime[net] = time;
    this.scheduledSeq[net] = this.seq;
    this.queue.push({ time, seq: this.seq++, net, value });
    this.netEvents++;
  }

  private evaluatePrim(index: number): void {
    const p = this.netlist.prims[index];
    const input = p.in.map((net) => this.values[net].read()); // Z reads as X
    const out = p.out.map((net) => Value.x(this.netlist.nets[net].width));
    evaluate(p, input, out);
    for (let i = 0; i < p.out.length; i++) {
      this.schedule(p.out[i], out[i], this.time + p.delay);
    }
  }

  private process(event: Event): void {
    this.time = event.time;
    if (event.net < 0) {
      const index = -event.net - 1;
      const p = this.netlist.prims[index];
      p.source = logicNot(p.source);
      this.schedule(p.out[0], p.source, this.time);
      this.queue.push({ time: this.time + Math.floor(p.props.period / 2), seq: this.seq++, net: event.net, value: null });
      return;
    }
    const n = event.net;
    if (this.cancelled.delete(event.seq)) return;
    if (this.scheduledSeq[n] === event.seq) this.scheduledTime[n] = NEVER;
    this.netEvents--;
    this.total++;
    const value = event.value!;
    const previous = this.values[n];
    if (value.equals(previous)) return;
    this.values[n] = value;
    this.changed[n] = this.time;
    if (this.histories.size > 0) this.record(n);
    this.onChange?.(n, value, previous, this.time);
    // A driver of a bus: the bus takes the new resolved value at once
    const bus = this.netlist.nets[n].bus;
    if (bus >= 0) this.schedule(bus, this.resolveBus(bus).value, this.time);
    for (const reader of this.netlist.nets[n].readers) this.evaluatePrim(reader);
  }
}
