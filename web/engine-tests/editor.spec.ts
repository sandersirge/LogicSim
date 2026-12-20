// The editor without a browser: gestures in grid coordinates, as the canvas sends them.
import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { pinPosition } from '../src/app/canvas/geometry';
import { Document, Library } from '../src/app/engine/circuit';
import { defaultProps } from '../src/app/engine/components';
import { loadDocument, saveDocument } from '../src/app/engine/json-io';
import { Editor } from '../src/app/editor/editor';
import { EXAMPLES, readText } from './bench';

const EXAMPLE_FILES = readdirSync(EXAMPLES).filter((f) => f.endsWith('.json'));

/** Places a part with its top-left corner at (x, y) */
function place(e: Editor, kind: Parameters<Editor['startPlacing']>[0], x: number, y: number): number {
  e.startPlacing(kind);
  const ghost = { ...e.ghost()! };
  e.mouse = { x: 0, y: 0 };
  // The ghost is centred on the pointer: aim so that its corner lands on (x, y)
  const size = { w: e.specOf(ghost).w, h: e.specOf(ghost).h };
  e.pointerDown({ x: x + size.w / 2, y: y + size.h / 2 });
  return [...e.selected][0];
}

function pin(e: Editor, id: number, name: string) {
  const c = e.current().find(id)!;
  const spec = e.specOf(c);
  return pinPosition(c, spec, spec.pins.findIndex((p) => p.name === name));
}

/** Drags from one point to another (a wire from pin to pin, a move, a selection box) */
function drag(e: Editor, from: { x: number; y: number }, to: { x: number; y: number }) {
  e.pointerDown(from);
  e.pointerMove(to, true);
  e.pointerUp(to, true);
}

function click(e: Editor, at: { x: number; y: number }) {
  e.pointerDown(at);
  e.pointerUp(at, false);
}

/** A switch at (0,0) wired to an LED at (6,0) */
function switchAndLed(): { e: Editor; sw: number; led: number } {
  const e = new Editor();
  const sw = place(e, 'switch', 0, 0);
  const led = place(e, 'led', 6, 0);
  drag(e, pin(e, sw, 'out'), pin(e, led, 'in'));
  return { e, sw, led };
}

describe('editor', () => {
  it('knows what the pointer lights up: a part or a wire, not a pin or while placing', () => {
    const { e, sw } = switchAndLed();
    e.pointerMove({ x: 0.7, y: 0.6 }, false);
    expect(e.hoverTarget()).toEqual({ kind: 'part', id: sw });
    e.pointerMove({ x: 4, y: 1.1 }, false);
    expect(e.hoverTarget()).toEqual({ kind: 'wire', id: 0 });
    e.pointerMove(pin(e, sw, 'out'), false);
    expect(e.hoverTarget()).toBeNull();
    e.pointerMove({ x: 20, y: 20 }, false);
    expect(e.hoverTarget()).toBeNull();
    e.startPlacing('and');
    e.pointerMove({ x: 0.7, y: 0.6 }, false);
    expect(e.hoverTarget()).toBeNull();
  });

  it('lights up the whole signal under the pointer, through tunnels', () => {
    const { e, sw, led } = switchAndLed();
    const net = e.compiled.net(sw, 0);
    e.pointerMove({ x: 4, y: 1.1 }, false);
    expect(e.hoverNet()).toBe(net);
    expect(e.hoverText()).toBe('Signal of Switch, pin out: 0');
    e.pointerMove(pin(e, led, 'in'), false);
    expect(e.hoverNet()).toBe(net);
    e.pointerMove({ x: 1, y: 1 }, false);
    expect(e.hoverNet()).toBe(-1); // a part, not a signal
  });

  it('nudges the selection, several steps in a row as one undo step', () => {
    const { e, sw, led } = switchAndLed();
    e.selected = new Set([sw]);
    e.nudge(1, 0);
    e.nudge(0, 2);
    expect(e.current().find(sw)!.pos).toEqual({ x: 1, y: 2 });
    e.selected = new Set([led]);
    e.nudge(5, 0);
    e.undo();
    expect(e.current().find(led)!.pos).toEqual({ x: 6, y: 0 });
    expect(e.current().find(sw)!.pos).toEqual({ x: 1, y: 2 });
    e.undo();
    expect(e.current().find(sw)!.pos).toEqual({ x: 0, y: 0 });
    // Parts of a lesson stay where they are
    e.setLocked([sw]);
    e.selected = new Set([sw]);
    e.nudge(1, 0);
    expect(e.current().find(sw)!.pos).toEqual({ x: 0, y: 0 });
  });

  it('says what a secondary click is on, selects it and pastes at a point', () => {
    const { e, sw } = switchAndLed();
    e.cancel();
    e.secondaryClick({ x: 0.7, y: 0.6 });
    expect([e.contextTarget, [...e.selected]]).toEqual(['part', [sw]]);
    e.secondaryClick({ x: 4, y: 1.1 });
    expect([e.contextTarget, e.selectedWire, e.contextPin?.component]).toEqual(['wire', 0, sw]);
    e.secondaryClick(pin(e, sw, 'out'));
    expect(e.contextTarget).toBe('pin');
    e.secondaryClick({ x: 20, y: 20 });
    expect(e.contextTarget).toBe('empty');
    e.selectAll();
    e.copySelection();
    e.paste({ x: 10.2, y: 9.9 });
    expect([...e.selected].map((id) => e.current().find(id)!.pos)).toEqual([{ x: 10, y: 10 }, { x: 16, y: 10 }]);
    e.startPlacing('and');
    e.secondaryClick({ x: 0.7, y: 0.6 });
    expect(e.contextTarget).toBeNull();
  });

  it('edits a text in place after a double click, and keeps the lines of a note', () => {
    const { e, sw, led } = switchAndLed();
    expect(e.doubleClick({ x: 7, y: 1 })).toBe(led);
    expect(e.doubleClick({ x: 1, y: 1 })).toBe(-1); // two clicks on a switch flip it twice
    e.setText(sw, 'A');
    expect(e.current().find(sw)!.label).toBe('A');
    expect(e.doubleClick({ x: 1, y: -0.5 })).toBe(sw); // its name
    const note = place(e, 'text', 0, 10);
    e.setText(note, 'one\ntwo');
    expect(e.textOf(note)).toBe('one\ntwo');
    e.undo();
    expect(e.textOf(note)).not.toContain('two');
    expect(e.current().find(sw)!.label).toBe('A');
  });

  it('places parts where the pointer is and selects them', () => {
    const e = new Editor();
    const id = place(e, 'and', 4, 6);
    expect(e.current().find(id)!.pos).toEqual({ x: 4, y: 6 });
    expect(e.mode).toBe('idle');
    expect(e.modified).toBe(true);
    // Shift keeps placing
    e.startPlacing('not');
    e.pointerDown({ x: 20, y: 20 }, true);
    e.pointerDown({ x: 30, y: 20 }, true);
    expect(e.mode).toBe('placing');
    expect(e.current().components).toHaveLength(3);
    e.secondaryClick();
    expect(e.mode).toBe('idle');
  });

  it('wires pins by dragging and the simulation follows', () => {
    const { e, sw, led } = switchAndLed();
    expect(e.current().wires).toHaveLength(1);
    expect(e.current().wires[0].from.component).toBe(sw);
    expect(e.pinValue(led, 0).isZero).toBe(true);
    click(e, { x: 1, y: 1 }); // the switch
    e.sim.settle(1000);
    expect(e.pinValue(led, 0).isOne).toBe(true);
    expect(e.selected).toEqual(new Set([sw]));
  });

  it('turns wires drawn from an input around', () => {
    const e = new Editor();
    const sw = place(e, 'switch', 0, 0);
    const led = place(e, 'led', 6, 4);
    drag(e, pin(e, led, 'in'), pin(e, sw, 'out'));
    const w = e.current().wires[0];
    expect(w.from.component).toBe(sw);
    expect(w.to.component).toBe(led);
  });

  it('adds bends with clicks on the grid while wiring', () => {
    const e = new Editor();
    const sw = place(e, 'switch', 0, 0);
    const led = place(e, 'led', 10, 6);
    click(e, pin(e, sw, 'out'));
    expect(e.mode).toBe('wiring');
    click(e, { x: 4.2, y: 1.1 });
    click(e, { x: 3.9, y: 7.2 });
    expect(e.wirePreview()).not.toBeNull();
    click(e, pin(e, led, 'in'));
    expect(e.current().wires[0].bends).toEqual([{ x: 4, y: 1 }, { x: 4, y: 7 }]);
  });

  it('branches a wire by dragging from it', () => {
    const e = new Editor();
    const sw = place(e, 'switch', 0, 0);
    const a = place(e, 'led', 10, 0);
    const b = place(e, 'led', 10, 6);
    drag(e, pin(e, sw, 'out'), pin(e, a, 'in'));
    const from = pin(e, sw, 'out');
    e.pointerDown({ x: from.x + 3, y: from.y });
    expect(e.selectedWire).toBe(0);
    e.pointerMove({ x: from.x + 3, y: from.y + 2 }, true);
    expect(e.mode).toBe('wiring');
    click(e, pin(e, b, 'in'));
    expect(e.current().wires).toHaveLength(2);
    expect(e.current().wires[1].from).toEqual(e.current().wires[0].from);
    expect(e.junctions).toHaveLength(1);
  });

  it('moves, rotates, deletes and undoes', () => {
    const { e, sw, led } = switchAndLed();
    drag(e, { x: 7, y: 1 }, { x: 7, y: 4 }); // the LED
    expect(e.current().find(led)!.pos).toEqual({ x: 6, y: 3 });
    e.rotateSelection();
    expect(e.current().find(led)!.rotation).toBe(1);
    e.deleteSelection();
    expect(e.current().find(led)).toBeUndefined();
    expect(e.current().wires).toHaveLength(0);
    e.undo();
    expect(e.current().find(led)!.rotation).toBe(1);
    e.undo();
    e.undo();
    expect(e.current().find(led)!.pos).toEqual({ x: 6, y: 0 });
    e.redo();
    expect(e.current().find(led)!.pos).toEqual({ x: 6, y: 3 });
    expect(e.current().find(sw)).toBeDefined();
  });

  it('selects with a box, copies and pastes with the wires between', () => {
    const { e } = switchAndLed();
    drag(e, { x: -1, y: -1 }, { x: 20, y: 5 });
    expect(e.selected.size).toBe(2);
    e.copySelection();
    e.paste();
    expect(e.current().components).toHaveLength(4);
    expect(e.current().wires).toHaveLength(2);
    expect(e.selected.size).toBe(2);
    const pasted = e.current().components.slice(2);
    expect(pasted.map((c) => c.pos)).toEqual([{ x: 2, y: 2 }, { x: 8, y: 2 }]);
    e.duplicate();
    expect(e.current().components).toHaveLength(6);
    e.selectAll();
    e.cut();
    expect(e.current().components).toHaveLength(0);
  });

  it('keeps wires on their pins when settings change, one undo step per edit', () => {
    const e = new Editor();
    const sw = place(e, 'switch', 0, 0);
    const and = place(e, 'and', 6, 0);
    drag(e, pin(e, sw, 'out'), pin(e, and, 'in1'));
    const props = { ...defaultProps('and'), inputs: 3 };
    e.editComponent(and, 'gate', props);
    e.editComponent(and, 'gate 1', props);
    e.endEdit();
    const w = e.current().wires[0];
    expect(e.specOf(e.current().find(and)!).pins[w.to.pin].name).toBe('in1');
    expect(e.current().find(and)!.label).toBe('gate 1');
    e.undo();
    expect(e.current().find(and)!.props.inputs).toBe(2);
    expect(e.current().find(and)!.label).toBe('');
  });

  it('holds buttons while pressed', () => {
    const e = new Editor();
    const button = place(e, 'button', 0, 0);
    const led = place(e, 'led', 6, 0);
    drag(e, pin(e, button, 'out'), pin(e, led, 'in'));
    e.pointerDown({ x: 1, y: 1 });
    e.sim.settle(1000);
    expect(e.pinValue(led, 0).isOne).toBe(true);
    e.pointerUp({ x: 1, y: 1 }, false);
    e.sim.settle(1000);
    expect(e.pinValue(led, 0).isZero).toBe(true);
  });

  it('flips the clicked bit of an input pin', () => {
    const e = new Editor();
    e.startPlacing('input_pin');
    e.placeProps.width = 4;
    e.pointerDown({ x: 10, y: 10 });
    const id = [...e.selected][0];
    const c = e.current().find(id)!;
    const spec = e.specOf(c);
    click(e, { x: c.pos.x + spec.w * 0.1, y: c.pos.y + 1 }); // the leftmost cell: the top bit
    expect(c.props.value).toBe(8);
  });

  it('does not move, turn or delete locked parts', () => {
    const { e, sw, led } = switchAndLed();
    e.setLocked([led]);
    drag(e, { x: 7, y: 1 }, { x: 7, y: 5 });
    expect(e.current().find(led)!.pos).toEqual({ x: 6, y: 0 });
    e.rotateSelection();
    e.deleteSelection();
    expect(e.current().find(led)!.rotation).toBe(0);
    expect(e.current().find(sw)).toBeDefined();
    click(e, { x: 1, y: 1 }); // a locked switch still works
  });

  it('routes a new wire around the wires of other signals', () => {
    const e = new Editor();
    const a = place(e, 'switch', 0, 0);
    const b = place(e, 'switch', 0, 8);
    const la = place(e, 'led', 12, 8);
    const lb = place(e, 'led', 12, 3);
    drag(e, pin(e, a, 'out'), pin(e, la, 'in'));
    drag(e, pin(e, b, 'out'), pin(e, lb, 'in'));
    // The Z shape would run along the first wire's middle column: one column further left instead
    expect(e.current().wires[1].bends).toEqual([{ x: 6, y: 9 }, { x: 6, y: 4 }]);
    expect(e.overlaps).toHaveLength(0);
  });

  it('warns where wires of different signals lie on each other', () => {
    const e = new Editor();
    const a = place(e, 'switch', 0, 0);
    const b = place(e, 'switch', 0, 8);
    const la = place(e, 'led', 12, 8);
    const lb = place(e, 'led', 12, 0);
    click(e, pin(e, a, 'out'));
    click(e, { x: 6, y: 1 });
    click(e, pin(e, la, 'in'));
    click(e, pin(e, b, 'out'));
    click(e, { x: 6, y: 9 });
    click(e, pin(e, lb, 'in'));
    expect(e.overlaps.length).toBeGreaterThan(0);
    e.mouse = { x: 6, y: 5 };
    expect(e.hoverText()).toContain('not connected');
  });

  it('makes chips, opens them and keeps instances in step', () => {
    const e = new Editor();
    const i = place(e, 'input_pin', 0, 0);
    const n = place(e, 'not', 6, 0);
    const o = place(e, 'output_pin', 12, 0);
    drag(e, pin(e, i, 'out'), pin(e, n, 'in'));
    drag(e, pin(e, n, 'out'), pin(e, o, 'in'));
    e.selectAll();
    expect(e.createChip('', '', '')).toBe('Give the chip a name.');
    expect(e.createChip('INV', '#336699', 'An inverter')).toBe('');
    expect(e.doc.library.find('INV')).toBeDefined();
    expect(e.createChip('INV', '', '')).toContain('already');
    e.startPlacingChip('INV');
    e.pointerDown({ x: 30, y: 30 });
    const chip = [...e.selected][0];
    e.doubleClick({ x: e.current().find(chip)!.pos.x + 1, y: e.current().find(chip)!.pos.y + 1 });
    expect(e.editPath).toEqual(['INV']);
    expect(e.canPlace('INV')).toBe(false);
    expect(e.renameCurrentChip('Inverter')).toBe(true);
    expect(e.editPath).toEqual(['Inverter']);
    expect(e.renameCurrentChip('Inverter')).toBe(false);
    // Undo gives the old name back and the chip stays open; redo renames it again
    e.undo();
    expect(e.editPath).toEqual(['INV']);
    expect(e.doc.library.find('INV')).toBeDefined();
    expect(e.doc.library.find('Inverter')).toBeUndefined();
    e.redo();
    expect(e.editPath).toEqual(['Inverter']);
    e.leaveTo(0);
    expect(e.current().find(chip)!.props.chip).toBe('Inverter');
    expect(e.deleteChip('Inverter')).toBe(false); // in use
    const lib = new Library();
    expect(e.importChips(lib)[0]).toContain('No new chips');
  });

  it('runs at the speed set, within a time budget per frame', () => {
    const e = new Editor();
    e.startPlacing('clock');
    e.pointerDown({ x: 2, y: 2 });
    e.ticksPerSecond = 100;
    const before = e.sim.now();
    e.update(0.5);
    expect(e.sim.now() - before).toBe(50);
    e.running = false;
    e.update(1);
    expect(e.sim.now() - before).toBe(50);
    e.stepTick();
    expect(e.sim.now() - before).toBe(51);
    // A clock that never lets the frame finish: the rest is dropped and the editor says so
    let t = 0;
    e.running = true;
    e.ticksPerSecond = 1e6;
    e.update(1, () => (t += 100));
    expect(e.behind).toBe(true);
  });

  it('round-trips what it edits through the file format', () => {
    const { e } = switchAndLed();
    const text = saveDocument(e.doc);
    const loaded = loadDocument(text);
    expect(loaded.ok).toBe(true);
    const f = new Editor();
    f.load(loaded.document, 'copy');
    expect(saveDocument(f.doc)).toBe(text.replace('"Untitled"', '"copy"'));
    expect(f.modified).toBe(false);
    expect(f.canUndo()).toBe(false);
    f.replaceDocument(new Document());
    expect(f.current().components).toHaveLength(0);
    f.undo();
    expect(f.current().components).toHaveLength(2);
  });
});

describe('timing diagram signals', () => {
  it('are added once per net, follow edits and undo, record and are saved', () => {
    const e = new Editor();
    e.running = false;
    const sw = place(e, 'switch', 0, 0);
    const not = place(e, 'not', 6, 0);
    const led = place(e, 'led', 12, 0);
    drag(e, pin(e, sw, 'out'), pin(e, not, 'in'));
    drag(e, pin(e, not, 'out'), pin(e, led, 'in'));
    e.editComponent(sw, 'A', e.current().find(sw)!.props);
    e.endEdit();

    expect(e.addSignalOf(sw)).toBe(true);
    expect(e.addSignal({ component: not, pin: 0 })).toBe(false); // the same net as A
    expect(e.addSignalOf(led)).toBe(true);
    expect(e.timingSignals[1].pin).toEqual({ component: led, pin: 0 });
    expect([e.signalName(0), e.signalName(1)]).toEqual(['A', `LED ${led}`]);
    e.renameSignal(1, 'Y');
    e.moveSignal(1, -1);
    expect([e.signalName(0), e.signalName(1)]).toEqual(['Y', 'A']);
    e.undo();
    e.undo();
    expect([e.signalName(0), e.signalName(1)]).toEqual(['A', `LED ${led}`]);
    e.redo();

    // A flip shows on the LED a tick later
    for (let i = 0; i < 5; i++) e.stepTick();
    const before = e.sim.now();
    click(e, { x: 1, y: 1 });
    for (let i = 0; i < 5; i++) e.stepTick();
    const changes = e.signalHistory(1)!.changes;
    expect(changes[changes.length - 1].tick).toBe(before + 1);
    expect(changes[changes.length - 1].value.bits).toBe(0);
    e.resetSimulation();
    expect(e.sim.now()).toBe(0);
    expect(e.signalHistory(1)!.changes[0].tick).toBe(0);

    // Saved with the circuit
    const again = loadDocument(saveDocument(e.doc));
    expect(again.document.main.timing).toEqual(e.timingSignals);

    // A secondary click on a wire offers its source pin
    e.secondaryClick({ x: 9, y: 1 });
    expect(e.contextPin).toEqual({ component: not, pin: 1 });
    e.secondaryClick({ x: 30, y: 30 });
    expect(e.contextPin).toBeNull();

    e.selected = new Set([sw]);
    e.deleteSelection();
    expect(e.timingSignals).toHaveLength(1);
    e.removeSignal(0);
    expect(e.timingSignals).toHaveLength(0);
  });
});

describe('wire routing', () => {
  it('takes a new wire around a part in its way', () => {
    const e = new Editor();
    const sw = place(e, 'switch', 2, 4);
    const gate = place(e, 'and', 8, 3);
    const led = place(e, 'led', 18, 4);
    drag(e, pin(e, sw, 'out'), pin(e, led, 'in'));
    const w = e.current().wires[0];
    expect(w.bends.length).toBeGreaterThan(0);
    const g = e.current().find(gate)!;
    const size = { w: e.specOf(g).w, h: e.specOf(g).h };
    const path = e.wirePath(w);
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1];
      const b = path[i];
      for (let p = a; p.x !== b.x || p.y !== b.y; ) {
        p = { x: p.x + Math.sign(b.x - a.x), y: p.y + Math.sign(b.y - a.y) };
        const inside = p.x >= g.pos.x && p.x <= g.pos.x + size.w && p.y >= g.pos.y && p.y <= g.pos.y + size.h;
        expect(inside).toBe(false);
      }
    }
    expect(path.length).toBeLessThanOrEqual(6);
  });

  it('keeps a free wire automatic', () => {
    const { e } = switchAndLed();
    expect(e.current().wires[0].bends).toEqual([]);
  });

  it('tidies the wires of every example without overlaps, in one undo step', () => {
    for (const example of EXAMPLE_FILES) {
      const loaded = loadDocument(readText(join(EXAMPLES, example)));
      const e = new Editor();
      e.load(loaded.document, example);
      const wires = e.current().wires.length;
      e.selectAll();
      expect(e.tidyWires(), example).toBe(wires);
      expect(e.overlaps, example).toHaveLength(0);
      for (const w of e.current().wires) expect(w.bends.length, example).toBeLessThanOrEqual(8);
      e.undo();
      expect(e.current().wires).toHaveLength(wires);
    }
  });
});
