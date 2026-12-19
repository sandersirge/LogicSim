// The animations on top of the simulation: a pulse running along each wire of a net whose value
// changed (old colour behind it, new colour reaching the far end), a glow around parts whose output
// changed, and smooth levels (LEDs fading, switch knobs sliding). Times are wall-clock milliseconds.

import { Value } from '../engine/value';
import { Rgb, valueColor } from './painter';

export interface Pulse {
  from: Rgb;
  to: Rgb;
  start: number;
  duration: number;
}

const GLOW_MS = 550;
const LEVEL_MS = 70; // time constant of fades and slides

export class Animator {
  /** Respect the system's "reduce motion": no pulses, glows or easing */
  reduceMotion = false;
  /** Ticks per second of the simulation: pulses take about one tick, within limits */
  ticksPerSecond = 20;
  private pulses = new Map<number, Pulse>();
  private glows = new Map<number, { start: number; color: Rgb }>();
  private levels = new Map<number, number>();
  /** Top-level parts driving each net (they glow when it changes) */
  drivers = new Map<number, number[]>();

  clear(): void {
    this.pulses.clear();
    this.glows.clear();
    this.levels.clear();
  }

  /** How long a pulse takes to cross a wire now; 0 when pulses are off (too fast to see) */
  pulseDuration(): number {
    if (this.reduceMotion || this.ticksPerSecond > 400) return 0;
    return Math.min(Math.max(1000 / this.ticksPerSecond, 90), 450);
  }

  netChanged(net: number, value: Value, previous: Value, now: number): void {
    const duration = this.pulseDuration();
    if (duration > 0) {
      // A pulse still running starts from the colour it had reached
      this.pulses.set(net, { from: valueColor(previous), to: valueColor(value), start: now, duration });
    }
    if (!this.reduceMotion) {
      for (const part of this.drivers.get(net) ?? []) this.glows.set(part, { start: now, color: valueColor(value) });
    }
  }

  /** The pulse on a net and how far it got (0..1), or null */
  pulse(net: number, now: number): { pulse: Pulse; progress: number } | null {
    const p = this.pulses.get(net);
    if (!p) return null;
    const t = (now - p.start) / p.duration;
    if (t >= 1) {
      this.pulses.delete(net);
      return null;
    }
    return { pulse: p, progress: easeOut(Math.max(t, 0)) };
  }

  glow(part: number, now: number): { strength: number; color: Rgb } | undefined {
    const g = this.glows.get(part);
    if (!g) return undefined;
    const t = (now - g.start) / GLOW_MS;
    if (t >= 1) {
      this.glows.delete(part);
      return undefined;
    }
    return { strength: (1 - t) * (1 - t), color: g.color };
  }

  /** Moves a part's level (0..1) towards its target and returns it */
  level(part: number, target: number, dt: number): number {
    if (this.reduceMotion) {
      this.levels.set(part, target);
      return target;
    }
    const current = this.levels.get(part) ?? target;
    const next = current + (target - current) * (1 - Math.exp(-dt / LEVEL_MS));
    const settled = Math.abs(next - target) < 0.002 ? target : next;
    this.levels.set(part, settled);
    return settled;
  }

  busy(): boolean {
    return this.pulses.size > 0 || this.glows.size > 0;
  }
}

export function easeOut(t: number): number {
  return 1 - (1 - t) * (1 - t);
}

/** Exponential approach: the share of the way to go after dt with time constant tau */
export function approach(dt: number, tau: number): number {
  return tau <= 0 ? 1 : 1 - Math.exp(-dt / tau);
}

const HOVER_MS = 60; // time constant of the light on what is under the pointer

/** How much each part and wire is lit: the one under the pointer brightens, the others fade out */
export class HoverFade {
  private readonly levels = new Map<string, number>();

  step(target: string | null, dt: number, instant = false): void {
    if (target !== null && !this.levels.has(target)) this.levels.set(target, 0);
    const k = instant ? 1 : approach(dt, HOVER_MS);
    for (const [key, level] of this.levels) {
      const goal = key === target ? 1 : 0;
      const next = level + (goal - level) * k;
      if (goal === 0 && next < 0.01) this.levels.delete(key);
      else this.levels.set(key, next > 0.99 ? 1 : next);
    }
  }

  level(key: string): number {
    return this.levels.get(key) ?? 0;
  }

  clear(): void {
    this.levels.clear();
  }
}
