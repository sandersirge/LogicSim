// A short guided tour of the window for the first visit (and Help > Tour): a callout next to the
// part of the window each step is about, which glows. Some steps wait for the user to do the
// thing (place a switch, wire it, click it) and go on by themselves. A port of gui/tour.cpp.

export type Wait = 'none' | 'switch' | 'led' | 'wire' | 'lit' | 'pause';
export type Side = 'center' | 'right' | 'left' | 'below' | 'above' | 'canvas-top';

export interface TourStep {
  anchor: string; // a [data-tour] name; '' = the middle of the window
  side: Side;
  title: string;
  text: string;
  wait: Wait;
}

/** What the tour can see of the editor, to know when a step is done */
export interface TourState {
  switches: number;
  leds: number;
  wires: number;
  ledLit: boolean;
  running: boolean;
}

export const TOUR_STEPS: TourStep[] = [
  {
    anchor: '', side: 'center', title: 'Welcome to LogicSim', wait: 'none',
    text: 'Here you build digital circuits from gates, switches and lights, and watch the signals travel through them.\n\n'
      + 'This tour shows the window in a minute: you will place a switch and an LED, wire them and switch the light on.',
  },
  {
    anchor: 'switch', side: 'right', title: 'Place a switch', wait: 'switch',
    text: 'The parts are in the toolbox on the left. Click Switch, then click on the grid to put one down.',
  },
  {
    anchor: 'led', side: 'right', title: 'Place an LED', wait: 'led',
    text: 'Now an LED the same way: click LED, then click on the grid a little to the right of the switch.',
  },
  {
    anchor: 'canvas', side: 'canvas-top', title: 'Wire them', wait: 'wire',
    text: 'Press on the small dot on the right edge of the switch (its output pin), drag to the dot on the left edge of the LED and let go.',
  },
  {
    anchor: 'canvas', side: 'canvas-top', title: 'Flip the switch', wait: 'lit',
    text: 'Click the switch. The wire turns bright green, which means 1, and the LED lights up. Dark green means 0, '
      + 'and blue means unknown (X): nothing drives that wire yet.',
  },
  {
    anchor: 'run', side: 'below', title: 'Run and pause', wait: 'pause',
    text: 'The simulation runs all the time. Press Space (or this button) to pause it; Step tick then moves time on by one tick, '
      + 'and the slider sets how fast time goes.',
  },
  {
    anchor: 'properties', side: 'left', title: 'Properties', wait: 'none',
    text: 'Select a part to change it here: the number of inputs, bits, delay, colour, label and more. Problems in the circuit are listed here too.',
  },
  {
    anchor: 'status', side: 'above', title: 'The status bar', wait: 'none',
    text: 'Hover over a pin to see the value on it down here, in binary, hexadecimal and decimal.',
  },
  {
    anchor: 'learn', side: 'below', title: 'Learn digital logic', wait: 'none',
    text: 'New to logic gates? The course starts with a single switch and builds up step by step to adders, memory and a tiny computer, '
      + 'with checks and hints. F1 opens it any time.',
  },
];

function satisfied(wait: Wait, before: TourState, now: TourState): boolean {
  switch (wait) {
    case 'switch': return now.switches > before.switches;
    case 'led': return now.leds > before.leds;
    case 'wire': return now.wires > before.wires;
    case 'lit': return now.ledLit && !before.ledLit;
    case 'pause': return now.running !== before.running;
    case 'none': return false;
  }
}

export class Tour {
  active = false;
  step = 0;
  private baseline: TourState | null = null;

  get count(): number {
    return TOUR_STEPS.length;
  }
  get current(): TourStep {
    return TOUR_STEPS[this.step];
  }

  start(step = 0): void {
    this.active = true;
    this.enter(Math.min(Math.max(step, 0), this.count - 1));
  }

  stop(): void {
    this.active = false;
  }

  next(): void {
    if (this.step + 1 >= this.count) this.active = false;
    else this.enter(this.step + 1);
  }

  back(): void {
    if (this.step > 0) this.enter(this.step - 1);
  }

  /** Goes on by itself when the step waits for something that has happened since it began */
  update(state: TourState): boolean {
    if (!this.active || this.current.wait === 'none') return false;
    if (!this.baseline) {
      this.baseline = { ...state };
      return false;
    }
    if (satisfied(this.current.wait, this.baseline, state)) {
      this.next();
      return true;
    }
    return false;
  }

  private enter(step: number): void {
    this.step = step;
    this.baseline = null;
  }
}
