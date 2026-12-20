// The window: the menu bar and toolbar, the toolbox, the circuit canvas, the properties panel and
// a status bar, with the keyboard shortcuts of the desktop app.
import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';

import { CircuitCanvas } from './canvas/circuit-canvas';
import { Editor } from './editor/editor';
import { EditorService } from './editor/editor.service';
import { allKinds } from './engine/components';
import { EXAMPLES } from './examples';
import { LearnDialog } from './learning/learn-dialog';
import { LearningService } from './learning/learning.service';
import { LessonPanel } from './learning/lesson-panel';
import { TourOverlay } from './learning/tour-overlay';
import { ChipDialog } from './panels/chip-dialog';
import { CommandPalette } from './panels/command-palette';
import { Command, menuCommands } from './panels/commands';
import { ContextMenu } from './panels/context-menu';
import { Icon } from './panels/icon';
import { LayoutService } from './panels/layout.service';
import { Menu, MenuBar, MenuItem } from './panels/menu-bar';
import { Properties } from './panels/properties';
import { SettingsService } from './panels/settings.service';
import { ShortcutsDialog } from './panels/shortcuts-dialog';
import { Splitter } from './panels/splitter';
import { Toolbox } from './panels/toolbox';
import { TimingPanel } from './panels/timing-panel';
import { TruthTableDialog } from './panels/truth-table-dialog';

// The speed slider is logarithmic: position 0..1000 -> 1..100 000 ticks per second
export const toSpeed = (position: number) => Math.round(Math.pow(10, (position / 1000) * 5));
export const toPosition = (speed: number) => Math.round((Math.log10(speed) / 5) * 1000);

@Component({
  selector: 'app-root',
  imports: [ChipDialog, CircuitCanvas, CommandPalette, ContextMenu, Icon, LearnDialog, LessonPanel, MenuBar, Properties, ShortcutsDialog, Splitter, TimingPanel, Toolbox, TourOverlay, TruthTableDialog],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:keydown)': 'key($event)', '(window:hashchange)': 'openLink()' },
})
export class App implements OnInit {
  protected readonly service = inject(EditorService);
  protected readonly learning = inject(LearningService);
  protected readonly layout = inject(LayoutService);
  private readonly settings = inject(SettingsService);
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
      canUndo: e.canUndo(),
      canRedo: e.canRedo(),
      selection: e.hasSelection(),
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
          { label: 'Copy link', action: () => void this.service.copyLink() },
          { label: 'Save as image...', enabled: e.current().components.length > 0, action: () => this.savePicture() },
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
          { label: 'Edit label', shortcut: 'F2', enabled: e.selected.size === 1 && e.canEditText([...e.selected][0]), action: () => this.editText() },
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
          { label: 'Zoom to 100%', shortcut: '0', action: () => this.canvas().zoomTo(1) },
          { label: this.settings.minimap() ? 'Hide the overview' : 'Overview of large circuits', action: () => this.settings.toggleMinimap() },
          { label: this.settings.light() ? 'Dark theme' : 'Light theme', action: () => this.settings.toggleLight() },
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
        items: [
          { label: 'All commands...', shortcut: 'Ctrl+K', action: () => this.service.commandsOpen.set(true) },
          { label: 'Truth table...', action: () => this.service.truthTableOpen.set(true) },
        ],
      },
      {
        label: 'Help',
        items: [
          { label: 'Learn...', shortcut: 'F1', action: () => this.learning.learnOpen.set(true) },
          { label: 'Tour of the window', action: () => this.learning.startTour() },
          { label: '', separator: true },
          { label: 'Keyboard and mouse...', shortcut: '?', action: () => this.service.shortcutsOpen.set(true) },
        ],
      },
    ];
  });

  /** What the command list offers: the menus, parts and chips to place, labelled parts and lessons */
  protected readonly commands = computed<Command[]>(() => {
    if (!this.service.commandsOpen()) return [];
    const e = this.editor;
    const own = ['All commands'];
    return [
      ...menuCommands(this.menus()).filter((c) => !own.includes(c.title)),
      ...allKinds()
        .filter((k) => k.kind !== 'chip')
        .map((k) => ({ title: k.name, group: 'Place', run: () => this.service.act((x) => x.startPlacing(k.kind)) })),
      ...[...e.doc.library.chips.keys()]
        .filter((name) => e.canPlace(name))
        .map((name) => ({ title: name, group: 'Place chip', run: () => this.service.act((x) => x.startPlacingChip(name)) })),
      ...e.current().components
        .filter((c) => c.label !== '')
        .map((c) => ({ title: c.label, group: 'Go to', run: () => this.canvas().goTo(c.id) })),
      ...(this.learning.course()?.lessons ?? []).map((l) => ({ title: l.title, group: 'Lesson', run: () => this.learning.startLesson(l.id) })),
    ];
  });

  /** The menu of a right click or long press, for what it was on */
  protected readonly contextItems = computed<MenuItem[]>(() => {
    const menu = this.service.contextMenu();
    if (!menu) return [];
    const e = this.editor;
    const line: MenuItem = { label: '', separator: true };
    const inChip = e.editPath.length > 0;
    const signal = (add: (x: Editor) => void): MenuItem => ({
      label: 'Show in timing diagram',
      enabled: !inChip,
      hint: inChip ? 'The timing diagram shows the signals of the main circuit' : '',
      action: () => {
        this.service.act(add);
        this.service.timingOpen.set(true);
      },
    });
    const edit = (label: string, shortcut: string, action: (x: Editor) => void, enabled = true): MenuItem => ({
      label, shortcut, enabled, action: () => this.service.act(action),
    });
    const pin = e.contextPin;
    const pinSignal = pin ? [signal((x) => x.addSignal(pin))] : [];
    if (menu.target === 'pin') return pinSignal;
    if (menu.target === 'wire') {
      return [...pinSignal, edit('Tidy wire', '', (x) => x.tidyWires()), line, edit('Delete', 'Del', (x) => x.deleteSelection())];
    }
    if (menu.target === 'empty') {
      const at = this.canvas().worldAt(menu);
      return [
        edit('Paste here', '', (x) => x.paste(at), e.canPaste()),
        edit('Select all', 'Ctrl+A', (x) => x.selectAll(), e.current().components.length > 0),
        line,
        { label: 'Fit circuit', shortcut: 'F', action: () => this.fit() },
      ];
    }
    const ids = [...e.selected];
    const one = ids.length === 1 ? e.current().find(ids[0]) : undefined;
    const locked = ids.every((id) => e.isLocked(id));
    const items: MenuItem[] = [];
    if (one?.kind === 'chip') {
      items.push(edit('Open chip', '', (x) => x.enterChip(one.props.chip), e.doc.library.find(one.props.chip) !== undefined));
    }
    if (one) {
      const what = one.kind === 'text' ? 'text' : one.kind === 'tunnel' ? 'name' : 'label';
      items.push({ label: `Edit ${what}`, shortcut: 'F2', enabled: !locked, action: () => this.editText() });
      if (one.kind !== 'text' && one.kind !== 'tunnel') items.push(signal((x) => x.addSignalOf(one.id)));
    }
    items.push(
      edit('Rotate', 'R', (x) => x.rotateSelection(), !locked && one?.kind !== 'text'),
      line,
      edit('Cut', 'Ctrl+X', (x) => x.cut(), !locked),
      edit('Copy', 'Ctrl+C', (x) => x.copySelection()),
      edit('Duplicate', 'Ctrl+D', (x) => x.duplicate()),
      edit('Delete', 'Del', (x) => x.deleteSelection(), !locked),
    );
    if (!one) items.push(line, { label: 'New chip from selection...', action: () => this.service.chipDialog.set(true) });
    return items;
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
    const start = (shown: boolean) => {
      if (!shown) void this.service.openExample('basics.json');
      void this.learning.init(shown);
    };
    if (location.hash) void this.service.openLink().then((opened) => start(restored || opened));
    else start(restored);
  }

  /** A link to a circuit was opened in this window */
  protected openLink(): void {
    void this.service.openLink();
  }

  private savePicture(): void {
    void this.service.savePicture(this.canvas().picture());
  }

  protected undo(): void {
    this.service.act((e) => e.undo());
  }

  protected redo(): void {
    this.service.act((e) => e.redo());
  }

  protected rotate(): void {
    this.service.act((e) => e.rotateSelection());
  }

  protected remove(): void {
    this.service.act((e) => e.deleteSelection());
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

  /** Edits the selected part's label (a note's text) on the canvas */
  protected editText(): void {
    const [id] = this.editor.selected;
    if (this.editor.selected.size === 1 && this.editor.canEditText(id)) this.service.editingText.set(id);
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
    // The arrow keys move the selection, unless the focus is in a panel; with Shift further
    const nudge = (dx: number, dy: number) => {
      const onPage = target === document.body || target instanceof HTMLCanvasElement;
      if (!onPage || this.editor.selected.size === 0) return;
      const by = e.shiftKey ? 5 : 1;
      act((x) => x.nudge(dx * by, dy * by));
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
        case 'k':
          e.preventDefault();
          this.service.commandsOpen.set(true);
          return;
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
      case 'ArrowLeft': return nudge(-1, 0);
      case 'ArrowRight': return nudge(1, 0);
      case 'ArrowUp': return nudge(0, -1);
      case 'ArrowDown': return nudge(0, 1);
      case 'F2':
        this.editText();
        return;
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
      case '0':
        this.canvas().zoomTo(1);
        return;
      case '?':
        this.service.shortcutsOpen.set(true);
        return;
      default:
        return;
    }
  }
}
