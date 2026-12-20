// The editor for Angular: wraps the Editor with signals the panels redraw from, feeds the
// animations, opens and saves files, and keeps the work in the browser's storage.

import { Injectable, OnDestroy, signal } from '@angular/core';

import { Wire } from '../engine/circuit';
import { loadDocument, saveDocument, saveLibrary } from '../engine/json-io';
import { Animator } from '../canvas/animator';
import { ContextTarget, Editor } from './editor';
import { hasCircuit, packCircuit, unpackCircuit } from './share';

const STORAGE_KEY = 'logicsim.work';
const SAVE_DELAY_MS = 400;
const FRAME_SIGNAL_MS = 100; // how often panels showing live values redraw

/** What the File System Access API gives where the browser has it (Chromium) */
interface FileHandle {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string | Blob): Promise<void>; close(): Promise<void> }>;
}
interface PickerWindow {
  showOpenFilePicker?(options: object): Promise<FileHandle[]>;
  showSaveFilePicker?(options: object): Promise<FileHandle>;
}
const LONG_LINK = 8000; // characters; longer links do not work everywhere
const PICKER_TYPES = [{ description: 'LogicSim circuit', accept: { 'application/json': ['.json'] } }];

@Injectable({ providedIn: 'root' })
export class EditorService implements OnDestroy {
  readonly editor = new Editor();
  readonly animator = new Animator();
  /** Bumped after every command: panels that show the document or the selection redraw */
  readonly changes = signal(0);
  /** Bumped about ten times a second: panels that show live values (time, memory) redraw */
  readonly frame = signal(0);
  /** A message for the user (errors opening files, chips imported...) */
  readonly message = signal('');
  /** Bumped when the user opens another document (a file, an example, New): a lesson ends */
  readonly opened = signal(0);
  /** The New chip dialog is open */
  readonly chipDialog = signal(false);
  /** Tools > Truth table is open */
  readonly truthTableOpen = signal(false);
  /** The command list (Ctrl+K) is open */
  readonly commandsOpen = signal(false);
  /** Help > Keyboard and mouse is open */
  readonly shortcutsOpen = signal(false);
  /** View > Timing diagram is shown */
  readonly timingOpen = signal(false);
  /** A secondary click or long press: the menu for what it was on (in canvas pixels) */
  readonly contextMenu = signal<{ x: number; y: number; target: ContextTarget } | null>(null);
  /** The part whose text is edited on the canvas, -1 for none */
  readonly editingText = signal(-1);
  /** New wires and when they were drawn (they grow from their source) */
  readonly grown = new WeakMap<Wire, number>();

  private lastFrameSignal = 0;
  private timingSignals = 0;
  private savedVersion = -1;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private fileHandle: FileHandle | null = null;

  constructor() {
    this.editor.listener = {
      rebuilt: () => {
        this.animator.clear();
        this.animator.drivers = this.editor.driversByNet();
      },
      netChanged: (net, value, previous) => this.animator.netChanged(net, value, previous, performance.now()),
      wireAdded: (wire) => this.grown.set(wire, performance.now()),
    };
    this.animator.ticksPerSecond = this.editor.ticksPerSecond;
  }

  /** Runs a command on the editor and lets the panels know */
  act<T>(command: (editor: Editor) => T): T {
    const result = command(this.editor);
    this.changed();
    return result;
  }

  changed(): void {
    // A new signal in the timing diagram (or a document that has some) shows it
    const signals = this.editor.timingSignals.length;
    if (signals > this.timingSignals) this.timingOpen.set(true);
    this.timingSignals = signals;
    this.changes.update((n) => n + 1);
    this.scheduleSave();
  }

  /** Called by the canvas every frame */
  update(seconds: number, now: number): void {
    this.editor.update(seconds);
    if (now - this.lastFrameSignal >= FRAME_SIGNAL_MS) {
      this.lastFrameSignal = now;
      this.frame.update((n) => n + 1);
    }
  }

  setSpeed(ticksPerSecond: number): void {
    this.editor.ticksPerSecond = ticksPerSecond;
    this.animator.ticksPerSecond = ticksPerSecond;
    this.changed();
  }

  // ------------------------------------------------------------------------------------- Files

  /** True when it is fine to replace the document (saved, or the user says so) */
  mayDiscard(): boolean {
    // The browser's storage keeps only the document on screen, so replacing it loses the changes
    if (!this.editor.modified || this.editor.doc.main.components.length === 0) return true;
    return confirm(`"${this.editor.name}" has changes that are not saved to a file. Discard them?`);
  }

  newDocument(): void {
    this.fileHandle = null;
    this.opened.update((n) => n + 1);
    this.act((e) => e.newDocument());
  }

  /** Shows a circuit file's text; returns false (and says why) when it cannot be read */
  openText(text: string, fileName: string, handle: FileHandle | null = null): boolean {
    const loaded = loadDocument(text);
    if (!loaded.ok) {
      this.message.set(`Could not open ${fileName}: ${loaded.error}`);
      return false;
    }
    const name = loaded.document.main.name || fileName.replace(/\.json$/i, '');
    this.fileHandle = handle;
    this.opened.update((n) => n + 1);
    this.act((e) => e.load(loaded.document, name, loaded.warnings));
    this.message.set(loaded.warnings.length > 0 ? `Some parts were skipped: ${loaded.warnings.join('; ')}` : '');
    return true;
  }

  async openExample(file: string): Promise<void> {
    try {
      const response = await fetch(`examples/${file}`);
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      this.openText(await response.text(), file);
    } catch (e) {
      this.message.set(`Could not open ${file}: ${(e as Error).message}`);
    }
  }

  /** Asks for a circuit file: the browser's file picker (keeps the file to save back into) */
  async open(fallback: () => void): Promise<void> {
    const picker = window as PickerWindow;
    if (!picker.showOpenFilePicker) {
      fallback(); // an <input type="file">
      return;
    }
    try {
      const [handle] = await picker.showOpenFilePicker({ types: PICKER_TYPES });
      const file = await handle.getFile();
      this.openText(await file.text(), file.name, handle);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') this.message.set(`Could not open the file: ${(e as Error).message}`);
    }
  }

  async openFile(file: File): Promise<void> {
    this.openText(await file.text(), file.name);
  }

  /** Saves into the file it came from, or asks where */
  async save(): Promise<void> {
    if (this.fileHandle) await this.writeTo(this.fileHandle);
    else await this.saveAs();
  }

  async saveAs(): Promise<void> {
    const handle = await this.saveFile(saveDocument(this.editor.doc), `${this.editor.name || 'circuit'}.json`);
    if (handle === undefined) return;
    if (handle === null) {
      this.act((e) => e.markSaved(e.name)); // downloaded
      return;
    }
    this.fileHandle = handle;
    this.act((e) => e.markSaved(handle.name.replace(/\.json$/i, '')));
  }

  /** Copies a link that holds the circuit */
  async copyLink(): Promise<void> {
    const name = this.editor.doc.main.name || this.editor.name;
    const file = JSON.parse(saveDocument(this.editor.doc)) as { circuit: { name: string } };
    file.circuit.name = name;
    const link = location.href.replace(/#.*$/, '') + (await packCircuit(JSON.stringify(file)));
    const long = link.length > LONG_LINK ? `\nIt is long (${link.length} characters): some programs cut such links off. A file is safer.` : '';
    try {
      await navigator.clipboard.writeText(link);
      this.message.set(`The link is copied. The whole circuit is in it: whoever opens it gets a copy.${long}`);
    } catch {
      this.message.set(`The browser does not allow copying. The link:\n${link}`);
    }
  }

  /** Opens the circuit of the address, if there is one (asks first when there are changes) */
  async openLink(): Promise<boolean> {
    if (!hasCircuit(location.hash)) return false;
    const text = await unpackCircuit(location.hash);
    // Once: a reload shows the work as it is then
    history.replaceState(history.state, '', location.pathname + location.search);
    if (text === null) {
      this.message.set('This link has no whole circuit in it: it may have been cut off.');
      return false;
    }
    return this.mayDiscard() && this.openText(text, 'the circuit of the link');
  }

  async savePicture(picture: HTMLCanvasElement | null): Promise<void> {
    const image = picture && (await new Promise<Blob | null>((resolve) => picture.toBlob(resolve, 'image/png')));
    if (!image) {
      this.message.set(picture ? 'The picture could not be made.' : 'There is nothing to make a picture of yet.');
      return;
    }
    const types = [{ description: 'PNG image', accept: { 'image/png': ['.png'] } }];
    await this.saveFile(image, `${this.editor.name || 'circuit'}.png`, types);
  }

  /** Asks where to save the text and saves it: the handle, null when downloaded, undefined when
   *  cancelled or failed */
  private async saveFile(data: string | Blob, suggested: string, types = PICKER_TYPES as object[]): Promise<FileHandle | null | undefined> {
    const picker = window as PickerWindow;
    if (!picker.showSaveFilePicker) {
      // No file system access: download it
      const link = document.createElement('a');
      link.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: 'application/json' }));
      link.download = suggested;
      link.click();
      URL.revokeObjectURL(link.href);
      return null;
    }
    try {
      const handle = await picker.showSaveFilePicker({ suggestedName: suggested, types });
      const writable = await handle.createWritable();
      await writable.write(data);
      await writable.close();
      return handle;
    } catch (e) {
      if ((e as Error).name !== 'AbortError') this.message.set(`Could not save: ${(e as Error).message}`);
      return undefined;
    }
  }

  // ------------------------------------------------------------------------------------- Chips

  /** Adds the chips of a circuit or chip library file */
  importChipsText(text: string, fileName: string): void {
    const loaded = loadDocument(text);
    if (!loaded.ok) {
      this.message.set(`Could not import ${fileName}: ${loaded.error}`);
      return;
    }
    if (loaded.document.library.chips.size === 0) {
      this.message.set(`${fileName} has no chips.`);
      return;
    }
    const lines = this.act((e) => e.importChips(loaded.document.library));
    this.message.set([...lines, ...loaded.warnings.map((w) => `  ${w}`)].join('\n'));
  }

  /** Asks for a circuit or chip library file and adds its chips */
  async importChips(fallback: () => void): Promise<void> {
    const picker = window as PickerWindow;
    if (!picker.showOpenFilePicker) {
      fallback();
      return;
    }
    try {
      const [handle] = await picker.showOpenFilePicker({ types: PICKER_TYPES });
      const file = await handle.getFile();
      this.importChipsText(await file.text(), file.name);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') this.message.set(`Could not import: ${(e as Error).message}`);
    }
  }

  /** Saves every chip of the document as a chip library */
  async exportChips(): Promise<void> {
    await this.saveFile(saveLibrary(this.editor.doc.library), 'chips.json');
  }

  private async writeTo(handle: FileHandle): Promise<void> {
    try {
      const writable = await handle.createWritable();
      await writable.write(saveDocument(this.editor.doc));
      await writable.close();
      this.act((e) => e.markSaved(handle.name.replace(/\.json$/i, '')));
    } catch (e) {
      this.message.set(`Could not save: ${(e as Error).message}`);
    }
  }

  // ---------------------------------------------------------------------- The browser's storage

  /** Shows the work kept in the browser's storage; false when there is none */
  restore(): boolean {
    try {
      const kept = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as { name: string; text: string; modified: boolean } | null;
      if (!kept) return false;
      const loaded = loadDocument(kept.text);
      if (!loaded.ok) return false;
      this.act((e) => {
        e.load(loaded.document, kept.name);
        e.modified = kept.modified;
      });
      this.savedVersion = this.editor.version;
      return true;
    } catch {
      return false;
    }
  }

  /** A save still waiting must not write into the storage of whatever comes next (tests) */
  ngOnDestroy(): void {
    clearTimeout(this.saveTimer);
  }

  private scheduleSave(): void {
    if (this.editor.version === this.savedVersion) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.keep(), SAVE_DELAY_MS);
  }

  /** Keeps the document in the browser's storage (it is there again on the next visit) */
  keep(): void {
    this.savedVersion = this.editor.version;
    try {
      const e = this.editor;
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ name: e.name, text: saveDocument(e.doc), modified: e.modified }));
    } catch {
      // Storage full or not allowed: the work is just not kept
    }
  }
}
