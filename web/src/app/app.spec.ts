import { TestBed } from '@angular/core/testing';

import { App, toPosition, toSpeed } from './app';
import { EditorService } from './editor/editor.service';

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
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(CIRCUIT)));
    await TestBed.configureTestingModule({ imports: [App] }).compileComponents();
  });

  afterEach(() => vi.restoreAllMocks());

  it('opens the first example and shows the menus, toolbox and controls', async () => {
    const fixture = await open();
    const page = fixture.nativeElement as HTMLElement;
    expect(globalThis.fetch).toHaveBeenCalledWith('examples/basics.json');
    const menus = [...page.querySelectorAll('app-menu-bar nav > .menu > button')].map((b) => b.textContent?.trim());
    expect(menus).toEqual(['File', 'Edit', 'Simulation', 'View', 'Help']);
    const toolbar = [...page.querySelectorAll('.toolbar button:not(.narrow)')].map((b) => b.textContent?.trim());
    expect(toolbar).toEqual(['Pause', 'Step tick', 'Step event', 'Reset', 'Fit']);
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

  it('maps the speed slider logarithmically', () => {
    expect(toSpeed(0)).toBe(1);
    expect(toSpeed(1000)).toBe(100000);
    expect(toSpeed(toPosition(20))).toBe(20);
  });
});
