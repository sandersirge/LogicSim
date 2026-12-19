// The window: the menu bar and toolbar, the toolbox, the circuit canvas, the properties panel and
// a status bar, with the keyboard shortcuts of the desktop app.
import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';

import { CircuitCanvas } from './canvas/circuit-canvas';
import { EditorService } from './editor/editor.service';
import { EXAMPLES } from './examples';
import { LearnDialog } from './learning/learn-dialog';
import { LearningService } from './learning/learning.service';
import { LessonPanel } from './learning/lesson-panel';
import { TourOverlay } from './learning/tour-overlay';
import { ChipDialog } from './panels/chip-dialog';
import { Icon } from './panels/icon';
import { LayoutService } from './panels/layout.service';
import { Menu, MenuBar } from './panels/menu-bar';
import { Properties } from './panels/properties';
import { Splitter } from './panels/splitter';
import { Toolbox } from './panels/toolbox';
import { TimingPanel } from './panels/timing-panel';
import { TruthTableDialog } from './panels/truth-table-dialog';

// The speed slider is logarithmic: position 0..1000 -> 1..100 000 ticks per second
export const toSpeed = (position: number) => Math.round(Math.pow(10, (position / 1000) * 5));
export const toPosition = (speed: number) => Math.round((Math.log10(speed) / 5) * 1000);

@Component({
  selector: 'app-root',
  imports: [ChipDialog, CircuitCanvas, Icon, LearnDialog, LessonPanel, MenuBar, Properties, Splitter, TimingPanel, Toolbox, TourOverlay, TruthTableDialog],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:keydown)': 'key($event)' },
})
export class App implements OnInit {
  protected readonly service = inject(EditorService);
  protected readonly learning = inject(LearningService);
  protected readonly layout = inject(LayoutService);
  /** The lesson being done, for the status bar */
  protected readonly lessonStatus = computed(() => {
    this.learning.changes();
    const s = this.learning.session();
    return s ? `Lesson: ${s.lesson.title}, step ${s.step + 1} of ${s.count}` : '';
  });
  private readonly editor = this.service.editor;
  protected readonly hover = signal('');
  /** On narrow screens the side panels open over the canvas */
  protected readonly panel = signal<'toolbox' | 'properties' | null>(null);
  private readonly canvas = viewChild.required(CircuitCanvas);
  private readonly toolbox = viewChild.required(Toolbox);
  private readonly fileInput = viewChild.required<{ nativeElement: HTMLInputElement }>('file');
  private readonly chipsInput = viewChild.required<{ nativeElement: HTMLInputElement }>('chips');

  /** Inside a chip: the way back up, from the main circuit down */
  protected readonly breadcrumbs = computed(() => {
    this.service.changes();
    const e = this.editor;
    if (e.editPath.length === 0) return [];
    return [e.doc.main.name || 'Circuit', ...e.editPath];
  });

  protected readonly state = computed(() => {
    this.service.changes();
    this.service.frame();
    const e = this.editor;
    return {
      running: e.running,
      speed: e.ticksPerSecond,
      speedPosition: toPosition(e.ticksPerSecond),
      time: e.sim.now(),
      oscillating: e.oscillating,
      behind: e.behind && e.running,
      parts: e.current().components.length,
      nets: e.compiled.netlist.nets.length,
      events: e.eventsPerSecond,
      problem: e.compiled.diagnostics.find((d) => d.error)?.message ?? '',
      title: `${e.modified ? '• ' : ''}${e.name}${e.editPath.length > 0 ? ' › ' + e.editPath.join(' › ') : ''}`,
      placing: e.mode === 'placing',
    };
  });

  protected readonly menus = computed<Menu[]>(() => {
    this.service.changes();
    const e = this.editor;
    const selection = e.hasSelection();
    return [
      {
        label: 'File',
        items: [
          { label: 'New', shortcut: 'Ctrl+N', action: () => this.newDocument() },
          { label: 'Open...', shortcut: 'Ctrl+O', action: () => this.open() },
          { label: 'Examples', items: EXAMPLES.map((x) => ({ label: x.title, action: () => this.openExample(x.file) })) },
          { label: '', separator: true },
          { label: 'Save', shortcut: 'Ctrl+S', action: () => void this.service.save() },
          { label: 'Save as...', shortcut: 'Ctrl+Shift+S', action: () => void this.service.saveAs() },
          { label: '', separator: true },
          { label: 'Import chips...', action: () => void this.service.importChips(() => this.chipsInput().nativeElement.click()) },
          { label: 'Export chips...', enabled: e.doc.library.chips.size > 0, action: () => void this.service.exportChips() },
          { label: '', separator: true },
          { label: 'Your work is kept in this browser until you open or start another circuit.', note: true },
        ],
      },
      {
        label: 'Edit',
        items: [
          { label: 'Undo', shortcut: 'Ctrl+Z', enabled: e.canUndo(), action: () => this.service.act((x) => x.undo()) },
          { label: 'Redo', shortcut: 'Ctrl+Y', enabled: e.canRedo(), action: () => this.service.act((x) => x.redo()) },
          { label: '', separator: true },
          { label: 'Cut', shortcut: 'Ctrl+X', enabled: selection, action: () => this.service.act((x) => x.cut()) },
          { label: 'Copy', shortcut: 'Ctrl+C', enabled: selection, action: () => this.service.act((x) => x.copySelection()) },
          { label: 'Paste', shortcut: 'Ctrl+V', enabled: e.canPaste(), action: () => this.service.act((x) => x.paste()) },
          { label: 'Duplicate', shortcut: 'Ctrl+D', enabled: selection, action: () => this.service.act((x) => x.duplicate()) },
          { label: 'Delete', shortcut: 'Del', enabled: selection, action: () => this.service.act((x) => x.deleteSelection()) },
          { label: 'Rotate', shortcut: 'R', enabled: selection || e.mode === 'placing', action: () => this.service.act((x) => x.rotateSelection()) },
          { label: '', separator: true },
          { label: 'Tidy wires', enabled: e.canTidy(), action: () => this.service.act((x) => x.tidyWires()) },
          { label: 'Select all', shortcut: 'Ctrl+A', action: () => this.service.act((x) => x.selectAll()) },
        ],
      },
      {
        label: 'Simulation',
        items: [
          { label: e.running ? 'Pause' : 'Run', shortcut: 'Space', action: () => this.toggleRunning() },
          { label: 'Step one tick', shortcut: '.', action: () => this.service.act((x) => x.stepTick()) },
          { label: 'Step one event', action: () => this.service.act((x) => x.stepEvent()) },
          { label: 'Reset (power on)', action: () => this.service.act((x) => x.resetSimulation()) },
        ],
      },
      {
        label: 'View',
        items: [
          { label: 'Fit circuit', shortcut: 'F', action: () => this.canvas().fit() },
          { label: 'Zoom in', shortcut: '+', action: () => this.canvas().zoomBy(1.25) },
          { label: 'Zoom out', shortcut: '-', action: () => this.canvas().zoomBy(0.8) },
          { label: '', separator: true },
          {
            label: this.service.timingOpen() ? 'Hide timing diagram' : 'Timing diagram',
            action: () => this.service.timingOpen.update((open) => !open),
          },
          { label: this.layout.open().left ? 'Hide toolbox' : 'Toolbox', shortcut: 'T', action: () => this.layout.toggle('left') },
          { label: this.layout.open().right ? 'Hide properties' : 'Properties', shortcut: 'P', action: () => this.layout.toggle('right') },
        ],
      },
      {
        label: 'Tools',
        items: [{ label: 'Truth table...', action: () => this.service.truthTableOpen.set(true) }],
      },
      {
        label: 'Help',
        items: [
          { label: 'Learn...', shortcut: 'F1', action: () => this.learning.learnOpen.set(true) },
          { label: 'Tour of the window', action: () => this.learning.startTour() },
          { label: '', separator: true },
          { label: 'Mouse', note: true },
          { label: '• Toolbox click, then grid click: place (Shift: place more)', note: true },
          { label: '• Drag from a pin to a pin: wire (a click on the grid adds a bend)', note: true },
          { label: '• Drag from a wire: a branch of it', note: true },
          { label: '• Drag a part: move; drag on the grid: select an area', note: true },
          { label: '• Click a switch / input pin bit: flip it; hold a button', note: true },
          { label: '• Double-click a chip: open it', note: true },
          { label: '• Right or middle drag: pan; wheel: zoom; right click: cancel', note: true },
          { label: 'Touch', note: true },
          { label: '• Drag on empty space: pan; two fingers: zoom', note: true },
          { label: 'Wire colours', note: true },
          { label: '• bright green 1, dark green 0, blue unknown (X), yellow partly known', note: true },
        ],
      },
    ];
  });

  constructor() {
    // A part picked from the toolbox drawer (narrow screens): the drawer makes way for placing it
    effect(() => {
      if (this.state().placing && untracked(this.panel) === 'toolbox') this.panel.set(null);
    });
    // The tour points at parts in both panels, and a lesson is read in the right one
    const touring = computed(() => (this.learning.changes(), this.learning.tour.active));
    const lesson = computed(() => (this.learning.changes(), this.learning.session()?.lesson.id));
    effect(() => {
      if (!touring()) return;
      untracked(() => {
        this.layout.setOpen('left', true);
        this.layout.setOpen('right', true);
        this.toolbox().search.set('');
      });
    });
    effect(() => {
      if (lesson()) untracked(() => this.layout.setOpen('right', true));
    });
  }

  ngOnInit(): void {
    const restored = this.service.restore();
    if (!restored) void this.service.openExample('basics.json');
    void this.learning.init(restored);
  }

  protected toggleRunning(): void {
    this.service.act((e) => (e.running = !e.running));
  }

  protected stepTick(): void {
    this.service.act((e) => e.stepTick());
  }

  protected stepEvent(): void {
    this.service.act((e) => e.stepEvent());
  }

  protected reset(): void {
    this.service.act((e) => e.resetSimulation());
  }

  protected setSpeed(position: string): void {
    this.service.setSpeed(toSpeed(Number(position)));
  }

  protected fit(): void {
    this.canvas().fit();
  }

  protected newDocument(): void {
    if (this.service.mayDiscard()) this.service.newDocument();
  }

  protected open(): void {
    if (this.service.mayDiscard()) void this.service.open(() => this.fileInput().nativeElement.click());
  }

  protected openExample(file: string): void {
    if (this.service.mayDiscard()) void this.service.openExample(file);
  }

  protected fileChosen(input: HTMLInputElement): void {
    const file = input.files?.[0];
    if (file) void this.service.openFile(file);
    input.value = '';
  }

  protected chipsChosen(input: HTMLInputElement): void {
    const file = input.files?.[0];
    if (file) void file.text().then((text) => this.service.importChipsText(text, file.name));
    input.value = '';
  }

  protected leaveTo(depth: number): void {
    this.service.act((e) => e.leaveTo(depth));
  }

  protected togglePanel(panel: 'toolbox' | 'properties'): void {
    this.panel.update((open) => (open === panel ? null : panel));
  }

  protected key(e: KeyboardEvent): void {
    // Typing into a field is not a shortcut
    const target = e.target;
    if (target instanceof HTMLElement && (target.closest('input, textarea, select') || target.isContentEditable)) return;
    // Nor is a key pressed in a dialog: the circuit is behind it
    if (document.querySelector('dialog[open]')) return;
    const act = (command: Parameters<EditorService['act']>[0]) => {
      this.service.act(command);
      e.preventDefault();
    };
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (e.ctrlKey || e.metaKey) {
      switch (key) {
        case 'z': return act((x) => (e.shiftKey ? x.redo() : x.undo()));
        case 'y': return act((x) => x.redo());
        case 'a': return act((x) => x.selectAll());
        case 'c': return act((x) => x.copySelection());
        case 'x': return act((x) => x.cut());
        case 'v': return act((x) => x.paste());
        case 'd': return act((x) => x.duplicate());
        case 'n':
          e.preventDefault();
          return this.newDocument();
        case 'o':
          e.preventDefault();
          return this.open();
        case 's':
          e.preventDefault();
          void (e.shiftKey ? this.service.saveAs() : this.service.save());
          return;
        default:
          return;
      }
    }
    if (e.altKey) return;
    if (key === 'F1') {
      e.preventDefault();
      this.learning.learnOpen.set(true);
      return;
    }
    switch (key) {
      case 'Delete':
      case 'Backspace': return act((x) => x.deleteSelection());
      case 'r': return act((x) => x.rotateSelection());
      case 'Escape': return act((x) => x.cancel());
      case ' ': return act((x) => (x.running = !x.running));
      case '.': return act((x) => x.stepTick());
      case 'f':
        this.fit();
        return;
      case 't':
        this.layout.toggle('left');
        return;
      case 'p':
        this.layout.toggle('right');
        return;
      case 's':
        e.preventDefault();
        if (this.layout.narrow()) this.panel.set('toolbox');
        else this.layout.setOpen('left', true);
        this.toolbox().focusSearch();
        return;
      case '+':
      case '=':
        this.canvas().zoomBy(1.25);
        return;
      case '-':
        this.canvas().zoomBy(0.8);
        return;
      default:
        return;
    }
  }
}
