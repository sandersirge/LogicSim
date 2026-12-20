// The circuit editor: the document with undo/redo, the selection, pointer and keyboard editing in
// grid coordinates, and the live simulation (recompiled whenever the circuit changes, keeping the
// state of the parts that are still there). A port of gui/editor.cpp without the GUI: the canvas
// turns pointer events into grid points, and panels call the commands. Runs in Node for the tests.

import {
  Circuit, Component, Document, Library, PinRef, Point, TimingSignal, Wire, chipFromSelection, cloneComponent, countInstances,
  mergeLibrary, portIds, remapChipPins, renameChip, specOf as engineSpecOf,
} from '../engine/circuit';
import { Compiled, compile } from '../engine/compiler';
import { ComponentSpec, Kind, Props, cloneProps, defaultProps, info, pinIndex, propsEqual, sanitize } from '../engine/components';
import { Box, RouteRequest, bendsOf, facingOf, route } from '../engine/routing';
import { History, Simulator } from '../engine/simulator';
import { Value } from '../engine/value';
import {
  Segment, Vec, distanceToSegment, gridPoints, pinPosition, rotatedSize, routeAround, wireOverlaps, wirePath,
  wirePathOf, worldToLocal,
} from '../canvas/geometry';

export const EVENT_BUDGET = 300_000; // per chunk of a frame / per step
const MAX_UNDO = 200;
const FRAME_MS = 10; // simulation time per frame

export type Mode = 'idle' | 'placing' | 'moving' | 'selecting' | 'wiring' | 'pressing' | 'wirePressed';

/** What the view wants to hear about (animations) */
export interface EditorListener {
  /** The circuit was compiled again: net numbers changed */
  rebuilt?(): void;
  netChanged?(net: number, value: Value, previous: Value): void;
  wireAdded?(wire: Wire): void;
}

type Restart = 'continue' | 'powerOn';

/** An undo step */
interface Snapshot {
  doc: Document;
  editPath: string[];
}

/** What a secondary click was on */
export type ContextTarget = 'part' | 'wire' | 'pin' | 'empty';

export class Editor {
  doc = new Document();
  name = 'Untitled';
  modified = false;
  loadWarnings: string[] = [];
  listener: EditorListener = {};
  /** Goes up whenever the circuit is recompiled (lessons check it again then) */
  revision = 0;
  /** Goes up with every change to the document, a switch flipped included (for saving) */
  version = 0;
  /** Goes up when another circuit is shown: a document loaded, a chip entered or left */
  view = 0;

  // Editing
  mode: Mode = 'idle';
  selected = new Set<number>();
  selectedWire = -1;
  placeKind: Kind = 'and';
  placeProps: Props = defaultProps('and');
  placeRotation = 0;
  /** The pointer, in grid units */
  mouse: Vec = { x: 0, y: 0 };
  pressWorld: Vec = { x: 0, y: 0 };
  wireStart: PinRef = { component: -1, pin: -1 };
  wireBends: Point[] = [];

  // Chips: the names from the main circuit down to the one being edited
  editPath: string[] = [];

  // Simulation
  compiled = new Compiled();
  sim = new Simulator();
  running = true;
  ticksPerSecond = 20;
  oscillating = false;
  /** The page could not simulate as fast as set in the last frame */
  behind = false;
  eventsPerSecond = 0;
  errorComponents = new Set<number>();
  overlaps: Segment[] = [];
  junctions: { at: Point; source: PinRef }[] = [];

  /** Undo steps: the document and the chips open at the time (undoing a chip's renaming keeps it open) */
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  private locked = new Set<number>();
  private parkedSims: Simulator[] = [];
  private ports: number[] = [];
  private editSnapshot = false;
  private moved: Point = { x: 0, y: 0 };
  private beforeMove: Document | null = null;
  private pressedComponent = -1;
  private pressedWire = -1;
  private clipboard = new Circuit();
  private pasteCount = 0;
  private tickDebt = 0;
  private eventCounter = 0;
  private eventTimer = 0;
  /** The pin a secondary click on a pin or wire offers for the timing diagram */
  contextPin: PinRef | null = null;
  /** What the last secondary click was on (its menu); null when it only cancelled something */
  contextTarget: ContextTarget | null = null;
  /** The last nudge: more of them in a row are one undo step */
  private nudged = '';

  constructor() {
    this.newDocument();
  }

  // ---------------------------------------------------------------------------------- Document

  newDocument(): void {
    this.load(new Document(), 'Untitled');
  }

  /** Shows a document (a file, an example, a lesson's start), unmodified */
  load(document: Document, name: string, warnings: string[] = []): void {
    this.locked.clear();
    this.doc = document;
    this.doc.main.name = name;
    this.name = name;
    this.loadWarnings = warnings;
    this.modified = false;
    this.undoStack = [];
    this.redoStack = [];
    this.selected.clear();
    this.selectedWire = -1;
    this.mode = 'idle';
    this.editPath = [];
    this.parkedSims = [];
    this.version++;
    this.view++;
    this.rebuild('powerOn');
  }

  /** Puts another document in place of this one as one undoable change (a lesson's "Show me") */
  replaceDocument(document: Document): void {
    this.endGesture(false);
    if (this.mode === 'placing') this.mode = 'idle';
    if (this.editPath.length > 0) this.leaveTo(0);
    this.pushUndo(this.doc);
    document.main.name = this.doc.main.name;
    this.doc = document;
    this.selected.clear();
    this.selectedWire = -1;
    this.rebuild('powerOn');
  }

  /** Parts a lesson gives: they work but cannot be moved, turned, changed or deleted */
  setLocked(ids: Iterable<number>): void {
    this.locked = new Set(ids);
  }
  isLocked(id: number): boolean {
    return this.editPath.length === 0 && this.locked.has(id);
  }

  markSaved(name: string): void {
    this.name = name;
    this.doc.main.name = name;
    this.modified = false;
  }

  // ----------------------------------------------------------------------------------- Changes

  /** Call before changing the document: ends a drag in progress and saves an undo step */
  private beginChange(): void {
    this.endGesture(false);
    this.pushUndo(this.doc.clone());
  }

  private pushUndo(before: Document): void {
    this.undoStack.push({ doc: before, editPath: [...this.editPath] });
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    this.redoStack = [];
    this.modified = true;
    this.version++;
  }

  /** Ends a gesture in progress: a move becomes an undo step (or is reverted), a wire being drawn
   *  is dropped, a button held down is let go. Placing goes on. */
  endGesture(revert: boolean): void {
    if (this.mode === 'moving') {
      if ((this.moved.x !== 0 || this.moved.y !== 0) && this.beforeMove) {
        if (revert) this.doc = this.beforeMove;
        else this.pushUndo(this.beforeMove);
        this.moved = { x: 0, y: 0 };
        this.afterMove();
      }
      this.beforeMove = null;
    } else if (this.mode === 'pressing') {
      const c = this.current().find(this.pressedComponent);
      if (c && c.kind === 'button') this.interact(c, this.mouse, false);
    }
    if (this.mode !== 'placing') this.mode = 'idle';
    this.wireBends = [];
  }

  /** After changing the document: recompile and go on */
  private changed(): void {
    this.syncPorts();
    this.rebuild('continue');
  }

  /** After only moving or rotating parts: the netlist stays the same */
  private afterMove(): void {
    this.syncPorts();
    this.findOverlaps();
    this.version++;
  }

  private syncPorts(): void {
    if (this.editPath.length === 0) return;
    remapChipPins(this.doc, this.editPath[this.editPath.length - 1], this.ports);
    this.ports = portIds(this.current());
  }

  private rebuild(restart: Restart, settle = true): void {
    this.revision++;
    this.compiled = compile(this.current(), this.doc.library);
    const next = new Simulator(this.compiled.netlist);
    if (restart === 'continue') next.carryOver(this.sim);
    this.sim = next;
    this.errorComponents = new Set(this.compiled.diagnostics.filter((d) => d.error).map((d) => d.component));
    this.tickDebt = 0;
    this.listener.rebuilt?.();
    this.sim.onChange = (net, value, previous) => this.listener.netChanged?.(net, value, previous);
    this.watchSignals();
    this.oscillating = settle && this.sim.settle(EVENT_BUDGET) === 'oscillating';
    this.findOverlaps();
  }

  undo(): void {
    this.endGesture(false);
    const before = this.undoStack.pop();
    if (!before) return;
    this.redoStack.push({ doc: this.doc, editPath: [...this.editPath] });
    this.restore(before);
  }

  redo(): void {
    this.endGesture(false);
    const after = this.redoStack.pop();
    if (!after) return;
    this.undoStack.push({ doc: this.doc, editPath: [...this.editPath] });
    this.restore(after);
  }

  private restore(snapshot: Snapshot): void {
    this.doc = snapshot.doc;
    // A chip open now that the step renamed: it is open under the name it has there
    if (snapshot.editPath.length === this.editPath.length) {
      this.editPath = this.editPath.map((name, i) =>
        !this.doc.library.find(name) && this.doc.library.find(snapshot.editPath[i]) ? snapshot.editPath[i] : name,
      );
    }
    this.checkEditPath();
    for (const id of [...this.selected]) if (!this.current().find(id)) this.selected.delete(id);
    this.selectedWire = -1;
    this.modified = true;
    this.version++;
    this.rebuild('continue');
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Keeps wires on the same pins (by name) after a component's pins changed */
  private remapPins(id: number, before: ComponentSpec): void {
    const c = this.current().find(id);
    if (!c) return;
    const after = this.specOf(c);
    const remap = (ref: PinRef) => {
      if (ref.component !== id) return true;
      if (ref.pin < 0 || ref.pin >= before.pins.length) return false;
      ref.pin = pinIndex(after, before.pins[ref.pin].name);
      return ref.pin >= 0;
    };
    this.current().wires = this.current().wires.filter((w) => remap(w.from) && remap(w.to));
  }

  // ------------------------------------------------------------------------------------- Chips

  /** The circuit being edited: the main circuit or the inside of a chip */
  current(): Circuit {
    return this.editPath.length === 0
      ? this.doc.main
      : this.doc.library.find(this.editPath[this.editPath.length - 1])!.circuit;
  }

  specOf(c: Component): ComponentSpec {
    return engineSpecOf(c, this.doc.library);
  }

  private checkEditPath(): void {
    const missing = this.editPath.findIndex((name) => !this.doc.library.find(name));
    if (missing >= 0) this.leaveTo(missing);
    if (this.editPath.length > 0) this.ports = portIds(this.current());
  }

  /** Opens a chip to edit its inside (its input pins can be clicked to try it out) */
  enterChip(name: string): void {
    if (!this.doc.library.find(name) || this.editPath.includes(name)) return;
    this.endGesture(false);
    if (this.mode === 'placing') this.mode = 'idle';
    this.parkedSims.push(this.sim);
    this.editPath.push(name);
    this.ports = portIds(this.current());
    this.selected.clear();
    this.selectedWire = -1;
    this.view++;
    this.rebuild('powerOn');
  }

  /** Goes back up to the given depth of editPath (0: the main circuit) */
  leaveTo(depth: number): void {
    if (depth >= this.editPath.length) return;
    this.endGesture(false);
    if (this.mode === 'placing') this.mode = 'idle';
    while (this.editPath.length > depth) {
      this.editPath.pop();
      this.sim = this.parkedSims.pop()!;
    }
    this.ports = this.editPath.length === 0 ? [] : portIds(this.current());
    this.selected.clear();
    this.selectedWire = -1;
    this.view++;
    // The circuit goes on where it was left, with the changes made inside the chip
    this.rebuild('continue');
  }

  /** Whether an instance of the chip can be placed here (a chip cannot contain itself) */
  canPlace(chip: string): boolean {
    if (!this.doc.library.find(chip)) return false;
    if (this.editPath.length === 0) return true;
    const here = this.editPath[this.editPath.length - 1];
    return chip !== here && !this.doc.library.uses(chip, here);
  }

  startPlacingChip(name: string): void {
    if (!this.canPlace(name)) return;
    this.startPlacing('chip');
    this.placeProps.chip = name;
  }

  /** Makes a chip of the selection; returns an error message or "" */
  createChip(name: string, color: string, description: string): string {
    if (name === '') return 'Give the chip a name.';
    if (this.doc.library.find(name)) return `There is already a chip called "${name}".`;
    const pins = [...this.selected].some((id) => {
      const c = this.current().find(id);
      return c !== undefined && (c.kind === 'input_pin' || c.kind === 'output_pin');
    });
    if (!pins) return 'Select input pins and output pins too: they become the pins of the chip.';
    this.beginChange();
    const def = chipFromSelection(this.current(), this.selected);
    def.circuit.name = name;
    def.color = color;
    def.description = description;
    this.doc.library.chips.set(name, def);
    this.changed();
    return '';
  }

  /** Removes an unused chip from the library; false when it is used or open */
  deleteChip(name: string): boolean {
    if (!this.doc.library.find(name) || countInstances(this.doc, name) > 0 || this.editPath.includes(name)) return false;
    this.beginChange();
    this.doc.library.chips.delete(name);
    this.changed();
    return true;
  }

  /** Renames the chip being edited; false when the name is taken or empty */
  renameCurrentChip(to: string): boolean {
    const here = this.editPath[this.editPath.length - 1];
    if (here === undefined || to === here) return false;
    const before = this.doc.clone();
    if (!renameChip(this.doc, here, to)) return false;
    this.pushUndo(before);
    this.editPath = this.editPath.map((n) => (n === here ? to : n));
    return true;
  }

  /** Colour and description of the chip being edited: one undo step per edit session */
  editCurrentChip(change: { color?: string; description?: string }): void {
    const here = this.editPath[this.editPath.length - 1];
    if (here === undefined) return;
    if (!this.editSnapshot) {
      this.beginChange();
      this.editSnapshot = true;
    }
    const def = this.doc.library.find(here)!;
    if (change.color !== undefined) def.color = change.color;
    if (change.description !== undefined) def.description = change.description;
    this.version++;
  }

  /** Adds the chips of another file; returns messages */
  importChips(library: Library): string[] {
    this.endGesture(false);
    const before = this.doc.clone();
    const count = this.doc.library.chips.size;
    const messages = mergeLibrary(this.doc.library, library);
    const added = this.doc.library.chips.size - count;
    if (added === 0) return ['No new chips: they are all here already.', ...messages];
    this.pushUndo(before);
    this.changed();
    return [`${added} chip${added === 1 ? '' : 's'} imported.`, ...messages];
  }

  /** A double click: opens the chip under the pointer; returns the part whose text to edit in place, or -1 */
  doubleClick(world: Vec): number {
    this.mouse = world;
    const label = this.labelAt(world);
    if (label >= 0) return this.canEditText(label) ? label : -1;
    const c = this.current().find(this.componentAt(world));
    if (!c) return -1;
    if (c.kind === 'chip' && this.doc.library.find(c.props.chip)) {
      this.endGesture(true);
      this.enterChip(c.props.chip);
      return -1;
    }
    // Two quick clicks on a switch flip it twice
    return this.canEditText(c.id) && !this.isInteractive(c) ? c.id : -1;
  }

  /** The part whose name is under the point, or -1 */
  private labelAt(world: Vec): number {
    for (const c of this.current().components) {
      if (c.label === '' || c.kind === 'text') continue;
      const size = rotatedSize(c, this.specOf(c));
      const half = Math.max(size.x, 0.4 * c.label.length) / 2;
      if (Math.abs(world.x - c.pos.x - size.x / 2) <= half && world.y >= c.pos.y - 1 && world.y < c.pos.y) return c.id;
    }
    return -1;
  }

  canEditText(id: number): boolean {
    return this.current().find(id) !== undefined && !this.isLocked(id);
  }

  /** What editing a part in place changes: the text of a note, the name of a tunnel, else the label */
  textOf(id: number): string {
    const c = this.current().find(id);
    return !c ? '' : c.kind === 'text' || c.kind === 'tunnel' ? c.props.text : c.label;
  }

  /** Sets it: one undo step */
  setText(id: number, text: string): void {
    const c = this.current().find(id);
    if (!c) return;
    this.endEdit();
    if (c.kind === 'text' || c.kind === 'tunnel') this.editComponent(id, c.label, { ...c.props, text });
    else this.editComponent(id, text, c.props);
    this.endEdit();
  }

  // --------------------------------------------------------------------------------- Selection

  /** Stops placing / wiring and clears the selection */
  cancel(): void {
    this.endGesture(true);
    this.mode = 'idle';
    this.selected.clear();
    this.selectedWire = -1;
  }

  startPlacing(kind: Kind): void {
    this.endGesture(false);
    this.mode = 'placing';
    this.placeKind = kind;
    this.placeProps = defaultProps(kind);
    this.placeRotation = 0;
    this.selected.clear();
    this.selectedWire = -1;
  }

  hasSelection(): boolean {
    return this.selected.size > 0 || this.selectedWire >= 0;
  }

  deleteSelection(): void {
    if (!this.hasSelection()) return;
    this.beginChange();
    if (this.selectedWire >= 0 && this.selectedWire < this.current().wires.length) {
      this.current().wires.splice(this.selectedWire, 1);
    }
    for (const id of this.selected) if (!this.isLocked(id)) this.current().remove(id);
    this.selected.clear();
    this.selectedWire = -1;
    this.changed();
  }

  rotateSelection(): void {
    // Text notes are always read left to right: they do not turn
    if (this.mode === 'placing') {
      if (this.placeKind !== 'text') this.placeRotation = (this.placeRotation + 1) & 3;
      return;
    }
    const turns = (id: number) => {
      const c = this.current().find(id);
      return c !== undefined && c.kind !== 'text' && !this.isLocked(id);
    };
    if (![...this.selected].some(turns)) return;
    this.beginChange();
    for (const id of this.selected) {
      if (turns(id)) {
        const c = this.current().find(id)!;
        c.rotation = (c.rotation + 1) & 3;
      }
    }
    this.afterMove();
  }

  selectAll(): void {
    this.selected = new Set(this.current().components.map((c) => c.id));
    this.selectedWire = -1;
  }

  copySelection(): void {
    if (this.selected.size === 0) return;
    this.clipboard = new Circuit();
    this.clipboard.components = this.current().components.filter((c) => this.selected.has(c.id)).map(cloneComponent);
    this.clipboard.wires = this.current()
      .wires.filter((w) => this.selected.has(w.from.component) && this.selected.has(w.to.component))
      .map((w) => ({ from: { ...w.from }, to: { ...w.to }, bends: w.bends.map((b) => ({ ...b })) }));
    this.pasteCount = 0;
  }

  cut(): void {
    this.copySelection();
    this.deleteSelection();
  }

  canPaste(): boolean {
    return this.clipboard.components.length > 0;
  }

  /** Pastes next to the original, or with its top left corner at a grid point */
  paste(at?: Vec): void {
    if (!this.canPaste()) return;
    if (at) {
      const corner = this.snapped(at);
      const parts = this.clipboard.components;
      const left = Math.min(...parts.map((c) => c.pos.x));
      const top = Math.min(...parts.map((c) => c.pos.y));
      this.pasteCircuit(this.clipboard, { x: corner.x - left, y: corner.y - top });
      return;
    }
    this.pasteCount++;
    this.pasteCircuit(this.clipboard, { x: 2 * this.pasteCount, y: 2 * this.pasteCount });
  }

  duplicate(): void {
    this.copySelection();
    this.paste();
  }

  private pasteCircuit(source: Circuit, offset: Point): void {
    this.beginChange();
    const ids = new Map<number, number>();
    this.selected.clear();
    this.selectedWire = -1;
    const here = this.current();
    for (const original of source.components) {
      if (original.kind === 'chip' && !this.canPlace(original.props.chip)) continue; // a chip cannot contain itself
      const c = cloneComponent(original);
      const id = here.nextId++;
      ids.set(c.id, id);
      c.id = id;
      c.pos = { x: c.pos.x + offset.x, y: c.pos.y + offset.y };
      here.components.push(c);
      this.selected.add(id);
    }
    for (const w of source.wires) {
      const from = ids.get(w.from.component);
      const to = ids.get(w.to.component);
      if (from === undefined || to === undefined) continue;
      here.wires.push({
        from: { component: from, pin: w.from.pin },
        to: { component: to, pin: w.to.pin },
        bends: w.bends.map((b) => ({ x: b.x + offset.x, y: b.y + offset.y })),
      });
    }
    this.changed();
  }

  // ------------------------------------------------------------------------------- Hit testing

  snapped(world: Vec): Point {
    return { x: Math.round(world.x), y: Math.round(world.y) };
  }

  pinAt(world: Vec): PinRef | undefined {
    let best: PinRef | undefined;
    let bestDistance = 0.45;
    for (const c of this.current().components) {
      const spec = this.specOf(c);
      for (let i = 0; i < spec.pins.length; i++) {
        const p = pinPosition(c, spec, i);
        const d = Math.hypot(world.x - p.x, world.y - p.y);
        if (d < bestDistance) {
          bestDistance = d;
          best = { component: c.id, pin: i };
        }
      }
    }
    return best;
  }

  private insideBox(c: Component, world: Vec, margin = 0): boolean {
    const size = rotatedSize(c, this.specOf(c));
    return world.x >= c.pos.x - margin && world.x <= c.pos.x + size.x + margin && world.y >= c.pos.y - margin && world.y <= c.pos.y + size.y + margin;
  }

  /** The id of the part under the point, or -1 */
  componentAt(world: Vec): number {
    const parts = this.current().components;
    for (let i = parts.length - 1; i >= 0; i--) if (this.insideBox(parts[i], world, 0.05)) return parts[i].id;
    return -1;
  }

  /** The index of the wire under the point, or -1 */
  wireAt(world: Vec): number {
    const wires = this.current().wires;
    for (let i = 0; i < wires.length; i++) {
      const path = this.wirePath(wires[i]);
      for (let k = 1; k < path.length; k++) if (distanceToSegment(world, path[k - 1], path[k]) < 0.25) return i;
    }
    return -1;
  }

  /** Nothing to press here: no pin, part or wire (a touch there pans the view) */
  emptyAt(world: Vec): boolean {
    return !this.pinAt(world) && this.componentAt(world) < 0 && this.wireAt(world) < 0;
  }

  wirePath(w: Wire): Point[] {
    return wirePathOf(this.current(), this.doc.library, w);
  }

  pinValue(component: number, pin: number): Value {
    const net = this.compiled.net(component, pin);
    return net >= 0 ? this.sim.value(net) : Value.x(1);
  }

  isInteractive(c: Component): boolean {
    return c.kind === 'switch' || c.kind === 'button' || c.kind === 'input_pin';
  }

  /** A click (not a drag) on a switch, input pin bit or button */
  private interact(c: Component, world: Vec, press: boolean): boolean {
    const prim = this.compiled.prim(c.id);
    if (c.kind === 'button') {
      if (prim >= 0) this.sim.setSource(prim, Value.of(press ? 1 : 0, 1));
      return true;
    }
    if (press) return false; // switches and pins change on release (a drag moves them instead)
    if (c.kind === 'switch') {
      c.props.value ^= 1;
    } else if (c.kind === 'input_pin') {
      const spec = this.specOf(c);
      const x = worldToLocal(c, spec, world.x, world.y).x;
      const width = c.props.width;
      const cell = Math.min(Math.max(Math.floor(x / (spec.w / width)), 0), width - 1);
      c.props.value = (c.props.value ^ (1 << (width - 1 - cell))) >>> 0;
    } else {
      return false;
    }
    this.modified = true;
    this.version++;
    if (prim >= 0) this.sim.setSource(prim, Value.of(c.props.value, c.props.width));
    return true;
  }

  // ------------------------------------------------------------------------------ Pointer input

  /** The main button went down at a grid point (shift: add to the selection, place more) */
  pointerDown(world: Vec, shift = false): void {
    this.mouse = world;
    this.pressWorld = world;

    if (this.mode === 'placing') {
      if (this.placeKind === 'chip' && !this.canPlace(this.placeProps.chip)) {
        this.mode = 'idle';
        return;
      }
      const ghost = this.ghost()!;
      this.beginChange();
      const id = this.current().add(this.placeKind, ghost.pos.x, ghost.pos.y, this.placeProps);
      this.current().find(id)!.rotation = this.placeRotation;
      this.changed();
      if (!shift) {
        this.mode = 'idle';
        this.selected = new Set([id]);
      }
      return;
    }

    if (this.mode === 'wiring') {
      const pin = this.pinAt(world);
      if (pin) this.finishWire(pin);
      else this.wireBends.push(this.snapped(world));
      return;
    }

    const pin = this.pinAt(world);
    if (pin) {
      this.mode = 'wiring';
      this.wireStart = pin;
      this.wireBends = [];
      this.selected.clear();
      this.selectedWire = -1;
      return;
    }

    const id = this.componentAt(world);
    if (id >= 0) {
      const c = this.current().find(id)!;
      this.selectedWire = -1;
      this.pressedComponent = id;
      if (this.isInteractive(c) && !shift) {
        this.mode = 'pressing';
        this.interact(c, world, true);
        return;
      }
      if (shift) {
        if (!this.selected.delete(id)) this.selected.add(id);
      } else if (!this.selected.has(id)) {
        this.selected = new Set([id]);
      }
      this.startMove();
      return;
    }

    const wire = this.wireAt(world);
    if (wire >= 0) {
      // A click selects the wire, a drag starts a branch from it
      this.selected.clear();
      this.selectedWire = wire;
      this.pressedWire = wire;
      this.mode = 'wirePressed';
      return;
    }

    if (!shift) this.selected.clear();
    this.selectedWire = -1;
    this.mode = 'selecting';
  }

  private startMove(): void {
    this.mode = 'moving';
    this.beforeMove = this.doc.clone();
    this.moved = { x: 0, y: 0 };
  }

  /** The pointer moved; `dragged`: it went further than a click since it was pressed */
  pointerMove(world: Vec, dragged: boolean): void {
    this.mouse = world;
    switch (this.mode) {
      case 'wirePressed':
        if (dragged) this.startBranch(this.pressedWire, this.pressWorld);
        break;
      case 'pressing': {
        if (!dragged) break;
        // Dragging a switch moves it
        const c = this.current().find(this.pressedComponent);
        if (c && c.kind === 'button') this.interact(c, world, false);
        if (!this.selected.has(this.pressedComponent)) this.selected = new Set([this.pressedComponent]);
        this.startMove();
        this.drag(world);
        break;
      }
      case 'moving':
        this.drag(world);
        break;
      default:
        break;
    }
  }

  private drag(world: Vec): void {
    const total = this.snapped({ x: world.x - this.pressWorld.x, y: world.y - this.pressWorld.y });
    const dx = total.x - this.moved.x;
    const dy = total.y - this.moved.y;
    if (dx === 0 && dy === 0) return;
    this.shiftSelection(dx, dy);
    this.moved = total;
    this.findJunctions();
  }

  /** Moves the selected parts, and the bends of the wires between them */
  private shiftSelection(dx: number, dy: number): void {
    const moves = (id: number) => this.selected.has(id) && !this.isLocked(id);
    for (const id of this.selected) {
      const c = this.current().find(id);
      if (c && moves(id)) c.pos = { x: c.pos.x + dx, y: c.pos.y + dy };
    }
    for (const w of this.current().wires) {
      if (moves(w.from.component) && moves(w.to.component)) w.bends = w.bends.map((b) => ({ x: b.x + dx, y: b.y + dy }));
    }
  }

  /** Moves the selection by grid steps (the arrow keys); several in a row are one undo step */
  nudge(dx: number, dy: number): void {
    if (this.mode !== 'idle' || ![...this.selected].some((id) => !this.isLocked(id))) return;
    const now = () => `${this.version} ${[...this.selected].join()}`;
    if (this.nudged !== now()) this.beginChange();
    this.shiftSelection(dx, dy);
    this.afterMove();
    this.nudged = now();
  }

  /** The main button went up */
  pointerUp(world: Vec, dragged: boolean): void {
    this.mouse = world;
    switch (this.mode) {
      case 'moving':
        this.endGesture(false); // the move becomes an undo step
        break;
      case 'wirePressed':
        this.mode = 'idle';
        break;
      case 'pressing': {
        const c = this.current().find(this.pressedComponent);
        if (c) {
          this.interact(c, world, false);
          this.selected = new Set([this.pressedComponent]);
        }
        this.mode = 'idle';
        break;
      }
      case 'selecting': {
        const lo = { x: Math.min(world.x, this.pressWorld.x), y: Math.min(world.y, this.pressWorld.y) };
        const hi = { x: Math.max(world.x, this.pressWorld.x), y: Math.max(world.y, this.pressWorld.y) };
        for (const c of this.current().components) {
          const size = rotatedSize(c, this.specOf(c));
          if (c.pos.x < hi.x && c.pos.x + size.x > lo.x && c.pos.y < hi.y && c.pos.y + size.y > lo.y) this.selected.add(c.id);
        }
        this.mode = 'idle';
        break;
      }
      case 'wiring':
        if (dragged) {
          const pin = this.pinAt(world);
          if (pin && !(pin.component === this.wireStart.component && pin.pin === this.wireStart.pin)) {
            this.finishWire(pin);
          } else if (!pin) {
            // Let go on the grid: keep drawing, the point is a bend
            this.wireBends.push(this.snapped(world));
          }
        }
        break;
      default:
        break;
    }
  }

  /** A secondary click (not a drag): cancels wiring and placing, else selects what it is on and
   *  says what that is (contextTarget, and contextPin for the timing diagram) */
  secondaryClick(world: Vec = this.mouse): void {
    this.contextPin = null;
    this.contextTarget = null;
    if (this.mode === 'wiring' || this.mode === 'placing') {
      this.mode = 'idle';
      this.wireBends = [];
      return;
    }
    const pin = this.pinAt(world);
    const part = pin ? -1 : this.componentAt(world);
    const wire = pin || part >= 0 ? -1 : this.wireAt(world);
    if (pin) {
      this.contextPin = pin;
      this.contextTarget = 'pin';
    } else if (part >= 0) {
      if (!this.selected.has(part)) this.selected = new Set([part]);
      this.selectedWire = -1;
      this.contextTarget = 'part';
    } else if (wire >= 0) {
      this.contextPin = { ...this.current().wires[wire].from };
      this.selected.clear();
      this.selectedWire = wire;
      this.contextTarget = 'wire';
    } else {
      this.contextTarget = 'empty';
    }
  }

  private isOutput(spec: ComponentSpec, pin: number): boolean {
    return pin >= 0 && pin < spec.pins.length && spec.pins[pin].output;
  }

  /** The bends for a wire routed around parts and the wires (except wire `skip`) of other signals */
  private autoRoute(wire: Wire, skip: number): Point[] {
    const here = this.current();
    const a = here.find(wire.from.component);
    const b = here.find(wire.to.component);
    if (!a || !b) return [];
    // The wires and pins of the two ends' signals may touch it; everything else is in the way
    const netA = this.compiled.net(wire.from.component, wire.from.pin);
    const netB = this.compiled.net(wire.to.component, wire.to.pin);
    const other = (net: number) => net < 0 || (net !== netA && net !== netB);
    const boxOf = (c: Component): Box => {
      const size = rotatedSize(c, this.specOf(c));
      return { x0: c.pos.x, y0: c.pos.y, x1: c.pos.x + size.x, y1: c.pos.y + size.y };
    };
    const from = pinPosition(a, this.specOf(a), wire.from.pin);
    const to = pinPosition(b, this.specOf(b), wire.to.pin);
    const others = here.wires
      .filter((w, i) => i !== skip && other(this.compiled.net(w.from.component, w.from.pin)))
      .map((w) => this.wirePath(w));
    const request: RouteRequest = { from, to, fromFacing: facingOf(from, boxOf(a)), toFacing: facingOf(to, boxOf(b)), parts: [], notes: [], others, avoid: [] };
    for (const c of here.components) {
      if (c.kind === 'text') {
        request.notes!.push(boxOf(c)); // a wire may cross a note, but would rather not
        continue;
      }
      request.parts.push(boxOf(c));
      const spec = this.specOf(c);
      for (let i = 0; i < spec.pins.length; i++) if (other(this.compiled.net(c.id, i))) request.avoid.push(pinPosition(c, spec, i));
    }
    const found = route(request);
    if (found) {
      // The usual route needs no bends stored: it follows the wire's ends when they move
      const plain = wirePath(from, to, []);
      const same = plain.length === found.corners.length && plain.every((p, i) => p.x === found.corners[i].x && p.y === found.corners[i].y);
      return same ? [] : bendsOf(found);
    }
    // Nothing within reach: at least keep off the other signals' wires where a column allows
    return routeAround(from, to, others, request.avoid);
  }

  /** Whether Edit > Tidy wires has anything to do: a selected wire, or wires between selected parts */
  canTidy(): boolean {
    return this.selectedWire >= 0 || this.current().wires.some((w) => this.selected.has(w.from.component) && this.selected.has(w.to.component));
  }

  /** Routes the selected wires (and those between selected parts) again around parts and other
   *  signals' wires; how many */
  tidyWires(): number {
    const chosen = this.current()
      .wires.map((w, i) => (i === this.selectedWire || (this.selected.has(w.from.component) && this.selected.has(w.to.component)) ? i : -1))
      .filter((i) => i >= 0);
    if (chosen.length === 0) return 0;
    this.beginChange();
    for (const i of chosen) {
      const w = this.current().wires[i];
      w.bends = [];
      w.bends = this.autoRoute(w, i);
    }
    this.changed();
    return chosen.length;
  }

  private finishWire(end: PinRef): void {
    if (end.component === this.wireStart.component && end.pin === this.wireStart.pin) return;
    const here = this.current();
    const a = here.find(this.wireStart.component);
    const b = here.find(end.component);
    if (!a || !b) {
      this.mode = 'idle';
      return;
    }
    const wire: Wire = { from: { ...this.wireStart }, to: { ...end }, bends: this.wireBends.map((p) => ({ ...p })) };
    // Wires go from an output to an input where possible
    const turned = !this.isOutput(this.specOf(a), this.wireStart.pin) && this.isOutput(this.specOf(b), end.pin);
    if (turned) {
      [wire.from, wire.to] = [wire.to, wire.from];
      wire.bends.reverse();
    }
    if (wire.bends.length === 0) wire.bends = this.autoRoute(wire, -1);
    this.beginChange();
    here.wires.push(wire);
    this.wireBends = [];
    this.mode = 'idle';
    this.changed();
    this.listener.wireAdded?.(wire);
  }

  /** A new wire from the same source as wire `index`, along it up to the point nearest `world` */
  private startBranch(index: number, world: Vec): void {
    const wire = this.current().wires[index];
    const path = wire ? this.wirePath(wire) : [];
    if (path.length < 2) {
      this.mode = 'idle';
      return;
    }
    let segment = 1;
    let best = Infinity;
    for (let k = 1; k < path.length; k++) {
      const d = distanceToSegment(world, path[k - 1], path[k]);
      if (d < best) {
        best = d;
        segment = k;
      }
    }
    const a = path[segment - 1];
    const b = path[segment];
    let grab = this.snapped(world);
    const clamp = (v: number, p: number, q: number) => Math.min(Math.max(v, Math.min(p, q)), Math.max(p, q));
    grab = a.y === b.y ? { x: clamp(grab.x, a.x, b.x), y: a.y } : { x: a.x, y: clamp(grab.y, a.y, b.y) };
    // The branch follows the wire's corners up to the grab point, then goes its own way
    this.wireBends = path.slice(1, segment).map((p) => ({ ...p }));
    const last = this.wireBends[this.wireBends.length - 1];
    if (!last || last.x !== grab.x || last.y !== grab.y) this.wireBends.push(grab);
    this.wireStart = { ...wire.from };
    this.selectedWire = -1;
    this.mode = 'wiring';
  }

  // ------------------------------------------------------------------------- What the view shows

  /** The part being placed, at the pointer */
  ghost(): Component | null {
    if (this.mode !== 'placing') return null;
    const ghost: Component = { id: 0, kind: this.placeKind, pos: { x: 0, y: 0 }, rotation: this.placeRotation, label: '', props: cloneProps(this.placeProps) };
    const size = rotatedSize(ghost, this.specOf(ghost));
    ghost.pos = this.snapped({ x: this.mouse.x - size.x / 2, y: this.mouse.y - size.y / 2 });
    return ghost;
  }

  /** The wire being drawn, to the pointer (or the pin under it) */
  wirePreview(): Point[] | null {
    if (this.mode !== 'wiring') return null;
    const start = this.current().find(this.wireStart.component);
    if (!start) return null;
    const from = pinPosition(start, this.specOf(start), this.wireStart.pin);
    let to = this.snapped(this.mouse);
    const pin = this.pinAt(this.mouse);
    if (pin) {
      const end = this.current().find(pin.component)!;
      to = pinPosition(end, this.specOf(end), pin.pin);
    }
    return wirePath(from, to, this.wireBends);
  }

  /** The pin to ring under the pointer */
  hoverPin(): Point | null {
    if (this.mode !== 'idle' && this.mode !== 'wiring') return null;
    const pin = this.pinAt(this.mouse);
    if (!pin) return null;
    const c = this.current().find(pin.component)!;
    return pinPosition(c, this.specOf(c), pin.pin);
  }

  /** The part (its id) or wire (its index) that a press would act on; a pin has its ring instead */
  hoverTarget(): { kind: 'part' | 'wire'; id: number } | null {
    if (this.mode !== 'idle' || this.pinAt(this.mouse)) return null;
    const part = this.componentAt(this.mouse);
    if (part >= 0) return { kind: 'part', id: part };
    const wire = this.wireAt(this.mouse);
    return wire >= 0 ? { kind: 'wire', id: wire } : null;
  }

  /** The signal under the pointer (of a pin or wire): all of it lights up; -1 for none */
  hoverNet(): number {
    if (this.mode !== 'idle' && this.mode !== 'wiring') return -1;
    const pin = this.pinAt(this.mouse);
    if (pin) return this.compiled.net(pin.component, pin.pin);
    const target = this.hoverTarget();
    if (target?.kind !== 'wire') return -1;
    const { from } = this.current().wires[target.id];
    return this.compiled.net(from.component, from.pin);
  }

  /** Text for the status bar about the thing under the pointer */
  hoverText(): string {
    const world = this.mouse;
    const pin = this.pinAt(world);
    if (pin) {
      const c = this.current().find(pin.component)!;
      const p = this.specOf(c).pins[pin.pin];
      const v = this.pinValue(pin.component, pin.pin);
      let text = `${info(c.kind).name} pin ${p.name} (${p.output ? 'output' : 'input'}, ${p.width} bit${p.width > 1 ? 's' : ''}): ${v.binary()}`;
      if (v.width > 1) text += `  = ${v.hex()}  = ${v.decimal()}`;
      return text;
    }
    const id = this.componentAt(world);
    if (id >= 0) {
      const c = this.current().find(id)!;
      const problem = this.compiled.diagnostics.find((d) => d.component === id);
      if (problem) return `${info(c.kind).name}: ${problem.message}`;
      return `${c.kind === 'chip' ? c.props.chip : info(c.kind).name} - ${info(c.kind).tooltip}`;
    }
    if (this.mode !== 'moving' && this.overlaps.some((s) => distanceToSegment(world, s.a, s.b) < 0.3)) {
      return 'Wires of different signals lie on top of each other here: they are not connected';
    }
    const wire = this.current().wires[this.wireAt(world)];
    const source = wire && this.current().find(wire.from.component);
    if (source) {
      const v = this.pinValue(wire.from.component, wire.from.pin);
      const name = source.label || (source.kind === 'chip' ? source.props.chip : info(source.kind).name);
      const more = v.width > 1 ? `  = ${v.hex()}  = ${v.decimal()}` : '';
      return `Signal of ${name}, pin ${this.specOf(source).pins[wire.from.pin]?.name ?? '?'}: ${v.binary()}${more}`;
    }
    return '';
  }

  private findOverlaps(): void {
    const wires = this.current().wires;
    const paths = wires.map((w) => this.wirePath(w));
    // A broken wire is a signal of its own
    const nets = wires.map((w, i) => {
      const net = this.compiled.net(w.from.component, w.from.pin);
      return net >= 0 ? net : -2 - i;
    });
    this.overlaps = wireOverlaps(paths, nets);
    this.findJunctions();
  }

  /** Wires from the same output that run together and then split get a dot where they split */
  private findJunctions(): void {
    const bySource = new Map<string, { source: PinRef; paths: Point[][] }>();
    for (const w of this.current().wires) {
      const key = `${w.from.component}/${w.from.pin}`;
      if (!bySource.has(key)) bySource.set(key, { source: { ...w.from }, paths: [] });
      bySource.get(key)!.paths.push(gridPoints(this.wirePath(w)));
    }
    this.junctions = [];
    for (const { source, paths } of bySource.values()) {
      for (let i = 0; i < paths.length; i++) {
        for (let j = i + 1; j < paths.length; j++) {
          const a = paths[i];
          const b = paths[j];
          let same = 0;
          while (same < a.length && same < b.length && a[same].x === b[same].x && a[same].y === b[same].y) same++;
          if (same > 1 && same < a.length && same < b.length) this.junctions.push({ at: a[same - 1], source });
        }
      }
    }
  }

  /** Top-level parts driving each net (they glow when it changes) */
  driversByNet(): Map<number, number[]> {
    const drivers = new Map<number, number[]>();
    for (const c of this.current().components) {
      const spec = this.specOf(c);
      spec.pins.forEach((pin, i) => {
        const net = this.compiled.net(c.id, i);
        if (!pin.output || net < 0) return;
        if (!drivers.has(net)) drivers.set(net, []);
        drivers.get(net)!.push(c.id);
      });
    }
    return drivers;
  }

  // -------------------------------------------------------------------------------- Properties

  /** A property field was left: the next edit is a new undo step */
  endEdit(): void {
    this.editSnapshot = false;
  }

  /** Changes a part's label and settings: one undo step per edit session (see endEdit) */
  editComponent(id: number, label: string, props: Props): void {
    const c = this.current().find(id);
    if (!c || this.isLocked(id)) return;
    const next = cloneProps(props);
    sanitize(c.kind, next);
    const structural = !propsEqual(next, c.props);
    if (!structural && label === c.label) return;
    if (!this.editSnapshot) {
      this.beginChange();
      this.editSnapshot = true;
    }
    const target = this.current().find(id)!;
    const before = this.specOf(target);
    target.label = label;
    target.props = next;
    this.modified = true;
    this.version++;
    if (structural) {
      this.remapPins(id, before);
      this.changed();
    }
  }

  // -------------------------------------------------------------------------------- Simulation

  /** Called every frame with the time since the last one; simulates for at most FRAME_MS */
  update(seconds: number, now: () => number = () => performance.now()): void {
    this.eventTimer += seconds;
    if (this.eventTimer >= 1) {
      this.eventsPerSecond = this.eventCounter;
      this.eventCounter = 0;
      this.eventTimer = 0;
    }
    if (!this.running) return;
    this.tickDebt += this.ticksPerSecond * seconds;
    const ticks = Math.floor(this.tickDebt);
    if (ticks === 0) return;
    // In chunks, so a frame never takes much longer than FRAME_MS however fast the speed is set
    const deadline = now() + FRAME_MS;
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
      if (now() > deadline) break;
    }
    this.tickDebt -= done;
    this.behind = done < ticks && !oscillating;
    if (done < ticks) this.tickDebt = 0;
    this.oscillating = oscillating;
  }

  stepTick(): void {
    this.running = false;
    this.oscillating = this.sim.advance(1, EVENT_BUDGET).budgetExhausted;
  }

  stepEvent(): void {
    this.running = false;
    this.sim.stepEvent();
  }

  // ---------------------------------------------------------------------------- Timing diagram
  // The main circuit's signals (none are recorded while a chip is open)

  get timingSignals(): readonly TimingSignal[] {
    return this.doc.main.timing;
  }

  private signalNet(index: number): number {
    if (this.editPath.length > 0 || index < 0 || index >= this.doc.main.timing.length) return -1;
    const { pin } = this.doc.main.timing[index];
    return this.compiled.net(pin.component, pin.pin);
  }

  private watchSignals(): void {
    for (let i = 0; i < this.doc.main.timing.length; i++) {
      const net = this.signalNet(i);
      if (net >= 0) this.sim.watch(net);
    }
  }

  /** Adds the net of a pin of the main circuit (an undo step); false when it is shown already or a
   *  chip is open */
  addSignal(pin: PinRef): boolean {
    if (this.editPath.length > 0 || !this.doc.main.find(pin.component)) return false;
    // One row per net: a pin on a net that is shown already adds nothing
    const net = this.compiled.net(pin.component, pin.pin);
    for (let i = 0; i < this.doc.main.timing.length; i++) {
      const other = this.doc.main.timing[i].pin;
      if ((other.component === pin.component && other.pin === pin.pin) || (net >= 0 && this.signalNet(i) === net)) {
        return false;
      }
    }
    this.beginChange();
    this.doc.main.timing.push({ pin: { ...pin }, name: '' });
    this.watchSignals();
    return true;
  }

  /** Adds a part's signal: a probe's, LED's or output pin's input, otherwise its first output */
  addSignalOf(component: number): boolean {
    const c = this.current().find(component);
    if (!c) return false;
    const spec = this.specOf(c);
    const display = c.kind === 'probe' || c.kind === 'led' || c.kind === 'output_pin' || c.kind === 'hex_display';
    const pin = spec.pins.findIndex((p) => p.output !== display);
    return pin >= 0 && this.addSignal({ component, pin });
  }

  removeSignal(index: number): void {
    if (index < 0 || index >= this.doc.main.timing.length) return;
    this.beginChange();
    this.doc.main.timing.splice(index, 1);
  }

  /** Up (-1) or down (+1) */
  moveSignal(index: number, by: number): void {
    const timing = this.doc.main.timing;
    const to = index + by;
    if (index < 0 || index >= timing.length || to < 0 || to >= timing.length) return;
    this.beginChange();
    const list = this.doc.main.timing;
    [list[index], list[to]] = [list[to], list[index]];
  }

  renameSignal(index: number, name: string): void {
    if (index < 0 || index >= this.doc.main.timing.length || this.doc.main.timing[index].name === name) return;
    this.beginChange();
    this.doc.main.timing[index].name = name;
  }

  /** Its name, or "A", "Counter 4.CO" (the part and pin) when it has none */
  signalName(index: number): string {
    const t = this.doc.main.timing[index];
    if (!t) return '';
    if (t.name !== '') return t.name;
    const c = this.doc.main.find(t.pin.component);
    if (!c) return '?';
    const base = c.label !== '' ? c.label : `${info(c.kind).name} ${c.id}`;
    const spec = engineSpecOf(c, this.doc.library);
    const pin = spec.pins[t.pin.pin];
    if (!pin) return base;
    // The pin is named unless it is the part's only pin of its direction
    const same = spec.pins.filter((p) => p.output === pin.output).length;
    return same === 1 ? base : `${base}.${pin.name}`;
  }

  signalWidth(index: number): number {
    const net = this.signalNet(index);
    return net >= 0 ? this.compiled.netlist.nets[net].width : 1;
  }

  /** What was recorded (null while a chip is open or the pin is not connected) */
  signalHistory(index: number): History | null {
    const net = this.signalNet(index);
    return net >= 0 ? this.sim.history(net) : null;
  }

  /** Starts every history again (time goes on) */
  clearHistories(): void {
    this.sim.unwatchAll();
    this.watchSignals();
  }

  /** Power on again: every wire unknown, stored values 0 */
  resetSimulation(): void {
    this.rebuild('powerOn', false);
  }
}
