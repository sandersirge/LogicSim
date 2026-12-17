import { TestBed } from '@angular/core/testing';

import { App, toPosition, toSpeed } from './app';
import { EditorService } from './editor/editor.service';
import { LearningService } from './learning/learning.service';

// A switch wired to an LED, as a circuit file
const CIRCUIT = {
  format: 'logicsim',
  version: 1,
  circuit: {
    name: 'Test',
    components: [
      { id: 1, type: 'switch', x: 0, y: 0 },
      { id: 2, type: 'led', x: 6, y: 0 },
    ],
    wires: [{ from: [1, 'out'], to: [2, 'in'] }],
  },
};

// A course of one lesson with a read step and a step that wants a NOT gate
const COURSE = {
  format: 'logicsim-course',
  version: 1,
  topics: [{ id: 'gates', title: 'Gates', description: 'Gates', lessons: ['not-gate'] }],
};
const LESSON = {
  format: 'logicsim-lesson',
  version: 1,
  id: 'not-gate',
  title: 'The NOT gate',
  summary: 'Turns a signal around',
  start: { circuit: { name: 'x', components: [{ id: 1, type: 'switch', x: 0, y: 0, label: 'A' }], wires: [] } },
  locked: [1],
  steps: [
    { title: 'Read', text: 'A NOT gate.\n\n| A | Y |\n|---|---|\n| 0 | 1 |' },
    {
      title: 'Place it',
      text: 'Place a NOT gate.',
      hints: ['In the toolbox'],
      check: { type: 'has', kind: 'not' },
      solution: { circuit: { name: 'x', components: [{ id: 1, type: 'switch', x: 0, y: 0, label: 'A' }, { id: 2, type: 'not', x: 5, y: 0 }], wires: [] } },
    },
  ],
};

/** Renders the app after the first example has been fetched */
async function open() {
  const fixture = TestBed.createComponent(App);
  await fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
  return fixture;
}

function press(key: string, options: KeyboardEventInit = {}) {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, ...options }));
}

describe('App', () => {
  beforeEach(async () => {
    localStorage.clear();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const file = String(url);
      if (file === 'lessons/course.json') return new Response(JSON.stringify(COURSE));
      if (file === 'lessons/not-gate.json') return new Response(JSON.stringify(LESSON));
      return new Response(JSON.stringify(CIRCUIT));
    });
    await TestBed.configureTestingModule({ imports: [App] }).compileComponents();
  });

  afterEach(() => vi.restoreAllMocks());

  it('opens the first example and shows the menus, toolbox and controls', async () => {
    const fixture = await open();
    const page = fixture.nativeElement as HTMLElement;
    expect(globalThis.fetch).toHaveBeenCalledWith('examples/basics.json');
    const menus = [...page.querySelectorAll('app-menu-bar nav > .menu > button')].map((b) => b.textContent?.trim());
    expect(menus).toEqual(['File', 'Edit', 'Simulation', 'View', 'Tools', 'Help']);
    const toolbar = [...page.querySelectorAll('.toolbar button:not(.narrow)')].map((b) => b.textContent?.trim());
    expect(toolbar).toEqual(['Pause', 'Step tick', 'Step event', 'Reset', 'Fit', 'Learn']);
    expect(page.querySelector('app-toolbox')?.textContent).toContain('Multiplexer');
    expect(page.querySelector('footer')?.textContent).toContain('2 parts');
    expect(page.querySelector('.title')?.textContent).toContain('Test');
  });

  it('pauses and steps from the keyboard', async () => {
    const fixture = await open();
    const editor = TestBed.inject(EditorService).editor;
    const page = fixture.nativeElement as HTMLElement;
    press(' ');
    await fixture.whenStable();
    expect(editor.running).toBe(false);
    expect(page.querySelector('.toolbar .primary')?.textContent?.trim()).toBe('Run');
    const before = editor.sim.now();
    press('.');
    await fixture.whenStable();
    expect(editor.sim.now()).toBe(before + 1);
    expect(page.querySelector('.time')?.textContent).toContain(`t = ${before + 1}`);
  });

  it('places a part from the toolbox and shows its properties', async () => {
    const fixture = await open();
    const editor = TestBed.inject(EditorService).editor;
    const page = fixture.nativeElement as HTMLElement;
    const and = [...page.querySelectorAll<HTMLButtonElement>('app-toolbox .parts button')].find((b) => b.textContent?.trim() === 'AND')!;
    and.click();
    await fixture.whenStable();
    expect(editor.mode).toBe('placing');
    expect(and.classList).toContain('active');
    editor.pointerDown({ x: 20, y: 20 });
    TestBed.inject(EditorService).changed();
    await fixture.whenStable();
    expect(page.querySelector('app-properties .name')?.textContent).toBe('AND');
    const inputs = page.querySelector<HTMLInputElement>('app-properties input[type="range"]')!;
    inputs.value = '4';
    inputs.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(editor.current().components.at(-1)!.props.inputs).toBe(4);
    press('z', { ctrlKey: true });
    expect(editor.current().components.at(-1)!.props.inputs).toBe(2);
    press('Delete');
    expect(editor.current().components).toHaveLength(2);
  });

  it('assembles a program into a ROM, shows errors and undoes it in one step', async () => {
    const fixture = await open();
    const service = TestBed.inject(EditorService);
    const editor = service.editor;
    const page = fixture.nativeElement as HTMLElement;
    service.act((e) => e.startPlacing('rom'));
    service.act((e) => e.pointerDown({ x: 30, y: 30 }));
    const rom = editor.current().components.at(-1)!;
    expect(rom.kind).toBe('rom');
    await fixture.whenStable();
    const tab = (name: string) => [...page.querySelectorAll<HTMLButtonElement>('app-properties [role="tab"]')].find((b) => b.textContent === name)!;
    const button = (name: string) => [...page.querySelectorAll<HTMLButtonElement>('app-properties button')].find((b) => b.textContent?.trim() === name)!;
    expect(tab('Contents').getAttribute('aria-selected')).toBe('true');
    tab('Assembly').click();
    await fixture.whenStable();
    expect(page.querySelector('app-properties .hint')?.textContent).toContain('set Bits to 12');
    expect(button('Assemble').disabled).toBe(true);

    service.act((e) => e.editComponent(rom.id, rom.label, { ...rom.props, width: 12 }));
    editor.endEdit();
    await fixture.whenStable();
    const source = page.querySelector<HTMLTextAreaElement>('app-properties textarea.assembly')!;
    source.value = 'start: LDI 7\n  OUT\n  JZ lop';
    source.dispatchEvent(new Event('input'));
    button('Assemble').click();
    await fixture.whenStable();
    expect(page.querySelector('app-properties .assembly-errors')?.textContent).toContain("line 3: unknown label 'lop'");

    source.value = 'start: LDI 7\n  OUT\n  JZ start\n  HLT';
    source.dispatchEvent(new Event('input'));
    button('Assemble').click();
    await fixture.whenStable();
    const assembled = () => editor.current().find(rom.id)!.props;
    expect(assembled().data.slice(0, 5)).toEqual([0x107, 0xe00, 0xc00, 0xf00, 0]);
    expect(assembled().source).toBe('start: LDI 7\n  OUT\n  JZ start\n  HLT');
    expect(page.querySelector('app-properties .ok')?.textContent).toBe('The ROM holds this program');
    tab('Contents').click();
    await fixture.whenStable();
    expect(page.querySelector('app-properties .listing')?.textContent).toBe('00: 107  LDI 7\n01: E00  OUT\n02: C00  JZ 0\n03: F00  HLT');

    press('z', { ctrlKey: true });
    expect(assembled().data.every((w) => w === 0)).toBe(true);
    expect(assembled().source).toBe('');
  });

  it('shows the truth table from the Tools menu', async () => {
    const fixture = await open();
    const page = fixture.nativeElement as HTMLElement;
    const tools = [...page.querySelectorAll<HTMLButtonElement>('app-menu-bar nav > .menu > button')].find((b) => b.textContent?.trim() === 'Tools')!;
    tools.click();
    await fixture.whenStable();
    const item = [...page.querySelectorAll<HTMLButtonElement>('ul[role="menu"] button')].find((b) => b.textContent?.includes('Truth table'))!;
    item.click();
    await fixture.whenStable();
    const dialog = page.querySelector('app-truth-table-dialog dialog')!;
    expect(dialog.querySelector('h2')?.textContent).toContain('Truth table of');
    expect(dialog.textContent).toContain('1 input (1 bit), 1 output, 2 rows');
    const rows = [...dialog.querySelectorAll('.rows .row')].map((r) => r.textContent?.replace(/\s+/g, ''));
    expect(rows).toEqual(['00', '11']);
    expect(dialog.querySelector('.expressions')?.textContent).toMatch(/^LED 2 = Switch 1$/);
    const hex = [...dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]')][1];
    hex.click();
    await fixture.whenStable();
    expect(dialog.querySelector('.rows .row')?.textContent?.replace(/\s+/g, '')).toBe('00');
  });

  it('shows the timing diagram from the View menu and from a part', async () => {
    const fixture = await open();
    const page = fixture.nativeElement as HTMLElement;
    const menu = (label: string) =>
      [...page.querySelectorAll<HTMLButtonElement>('app-menu-bar nav > .menu > button')].find((b) => b.textContent?.trim() === label)!;
    const item = (text: string) => [...page.querySelectorAll<HTMLButtonElement>('ul[role="menu"] button')].find((b) => b.textContent?.includes(text))!;
    menu('View').click();
    await fixture.whenStable();
    item('Timing diagram').click();
    await fixture.whenStable();
    const panel = () => page.querySelector('app-timing-panel');
    expect(panel()?.textContent).toContain('Right-click a wire or a pin');

    const service = TestBed.inject(EditorService);
    const sw = service.editor.current().components.find((c) => c.kind === 'switch')!;
    service.act((e) => (e.selected = new Set([sw.id])));
    await fixture.whenStable();
    const show = [...page.querySelectorAll<HTMLButtonElement>('app-properties button')].find((b) => b.textContent?.includes('Show in timing diagram'))!;
    show.click();
    await fixture.whenStable();
    expect([...panel()!.querySelectorAll('.names .name')].map((n) => n.textContent)).toEqual([`Switch ${sw.id}`]);
    panel()!.querySelector<HTMLButtonElement>('button[aria-label^="Remove"]')!.click();
    await fixture.whenStable();
    expect(service.editor.timingSignals).toHaveLength(0);
    panel()!.querySelector<HTMLButtonElement>('.close')!.click();
    await fixture.whenStable();
    expect(panel()).toBeNull();
  });

  it('keeps the work in the browser and brings it back', async () => {
    const fixture = await open();
    const service = TestBed.inject(EditorService);
    service.act((e) => e.startPlacing('not'));
    service.act((e) => e.pointerDown({ x: 30, y: 30 }));
    service.keep();
    fixture.destroy();
    const other = new EditorService();
    expect(other.restore()).toBe(true);
    expect(other.editor.current().components).toHaveLength(3);
    expect(other.editor.modified).toBe(true);
  });

  it('makes a chip, opens it, goes back, deletes it and imports chips', async () => {
    const fixture = await open();
    const service = TestBed.inject(EditorService);
    const editor = service.editor;
    const page = fixture.nativeElement as HTMLElement;
    // An input pin wired through a NOT gate to an output pin
    for (const [kind, x] of [['input_pin', 0], ['not', 5], ['output_pin', 10]] as const) {
      service.act((e) => e.startPlacing(kind));
      service.act((e) => e.pointerDown({ x, y: 20 }));
    }
    service.act((e) => e.selectAll());
    await fixture.whenStable();
    const newChip = page.querySelector<HTMLButtonElement>('app-toolbox .chips .new')!;
    expect(newChip.disabled).toBe(false);
    newChip.click();
    await fixture.whenStable();
    expect(service.chipDialog()).toBe(true);
    const name = page.querySelector<HTMLInputElement>('app-chip-dialog input[name="name"]')!;
    name.value = 'Inverter';
    name.dispatchEvent(new Event('input'));
    page.querySelector<HTMLFormElement>('app-chip-dialog form')!.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    expect(service.chipDialog()).toBe(false);
    expect(editor.doc.library.chips.has('Inverter')).toBe(true);

    // Open it from the chip's menu: breadcrumbs lead back
    const chip = [...page.querySelectorAll('app-toolbox .chip')].find((c) => c.textContent?.includes('Inverter'))!;
    chip.querySelector<HTMLButtonElement>('.more')!.click();
    await fixture.whenStable();
    [...chip.querySelectorAll<HTMLButtonElement>('.menu button')].find((b) => b.textContent === 'Open chip')!.click();
    await fixture.whenStable();
    expect(editor.editPath).toEqual(['Inverter']);
    const crumbs = page.querySelector('.breadcrumbs')!;
    expect(crumbs.textContent).toContain('Inverter');
    crumbs.querySelector<HTMLButtonElement>('button')!.click();
    await fixture.whenStable();
    expect(editor.editPath).toEqual([]);
    expect(page.querySelector('.breadcrumbs')).toBeNull();

    // Unused, so it can be deleted
    chip.querySelector<HTMLButtonElement>('.more')!.click();
    await fixture.whenStable();
    const remove = [...page.querySelectorAll<HTMLButtonElement>('app-toolbox .menu button')].find((b) => b.textContent === 'Delete chip')!;
    expect(remove.disabled).toBe(false);
    remove.click();
    expect(editor.doc.library.chips.has('Inverter')).toBe(false);

    // Importing a file without chips says so
    service.importChipsText(JSON.stringify(CIRCUIT), 'plain.json');
    expect(service.message()).toBe('plain.json has no chips.');
  });

  it('shows the tour on the first visit, and does a lesson from the Learn window', async () => {
    const fixture = await open();
    const page = fixture.nativeElement as HTMLElement;
    // The course loads its lessons in parallel: wait until the tour has started (up to 5 s, as
    // reading 36 lessons can take a while on a busy machine)
    for (let i = 0; i < 500 && !page.querySelector('app-tour-overlay h2'); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      await fixture.whenStable();
    }
    const learning = TestBed.inject(LearningService);
    const editor = TestBed.inject(EditorService).editor;
    expect(page.querySelector('app-tour-overlay h2')?.textContent).toBe('Welcome to LogicSim');
    expect(learning.progress.tourSeen).toBe(true);
    learning.tourStop();

    press('F1');
    await fixture.whenStable();
    expect(learning.learnOpen()).toBe(true);
    const start = [...page.querySelectorAll<HTMLButtonElement>('app-learn-dialog .lesson button')].find((b) => b.textContent?.trim() === 'Start')!;
    start.click();
    await fixture.whenStable();
    expect(learning.learnOpen()).toBe(false);
    expect(editor.name).toBe('The NOT gate');
    expect(editor.isLocked(1)).toBe(true);
    const panel = page.querySelector('app-lesson-panel')!;
    expect(panel.querySelector('table')?.textContent).toContain('A');
    expect(page.querySelector('.lesson-status')?.textContent).toContain('step 1 of 2');

    const button = (label: string) => [...panel.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === label)!;
    button('Next').click();
    await fixture.whenStable();
    button('Check').click();
    await fixture.whenStable();
    expect(panel.querySelector('.not-yet')?.textContent).toContain('Place a NOT gate');
    // Placing the gate is noticed without Check
    TestBed.inject(EditorService).act((e) => {
      e.startPlacing('not');
      e.pointerDown({ x: 5, y: 5 });
    });
    await fixture.whenStable();
    expect(panel.querySelector('.correct')).not.toBeNull();
    button('Finish').click();
    await fixture.whenStable();
    expect(panel.querySelector('.finished')?.textContent).toContain('Lesson complete!');
    expect(learning.progress.completed(learning.course()!.lessons[0])).toBe(true);
    expect(localStorage.getItem('logicsim.progress')).toContain('not-gate');

    // Opening something else ends the lesson
    TestBed.inject(EditorService).newDocument();
    await fixture.whenStable();
    expect(learning.session()).toBeNull();
    expect(page.querySelector('app-lesson-panel')).toBeNull();
  });

  it('maps the speed slider logarithmically', () => {
    expect(toSpeed(0)).toBe(1);
    expect(toSpeed(1000)).toBe(100000);
    expect(toSpeed(toPosition(20))).toBe(20);
  });
});
