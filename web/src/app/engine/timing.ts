// The timing diagram's data as text: what each signal showed at every tick where one changed.
// A port of core/timing.hpp.

import { History } from './simulator';
import { Value } from './value';

export interface TimingTrack {
  name: string;
  width: number;
  history: History | null; // null: nothing recorded (shows X)
}

/** A value as the diagram labels it: "1", "0", "X" for one bit; hex for buses ("2A", "X") */
export function timingLabel(value: Value): string {
  if (value.width === 1) return !value.fullyKnown ? 'X' : value.bits ? '1' : '0';
  return value.fullyKnown ? value.bits.toString(16).toUpperCase() : 'X';
}

/** "tick,A,B" then a row for each tick at which a signal changed, up to (not including) end */
export function timingCsv(tracks: readonly TimingTrack[], end: number): string {
  const quoted = (s: string) => (/[,"\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  let text = 'tick';
  const ticks = new Set<number>();
  for (const t of tracks) {
    text += ',' + quoted(t.name);
    for (const c of t.history?.changes ?? []) if (c.tick < end) ticks.add(c.tick);
  }
  text += '\n';
  for (const tick of [...ticks].sort((a, b) => a - b)) {
    text += String(tick);
    for (const t of tracks) text += ',' + timingLabel(t.history ? t.history.at(tick, t.width) : Value.x(t.width));
    text += '\n';
  }
  return text;
}
