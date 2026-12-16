import { TestBed } from '@angular/core/testing';

import { App, toPosition, toSpeed } from './app';
import { SimulationService } from './sim/simulation.service';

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

/** Renders the app after the example has been fetched */
async function open() {
  const fixture = TestBed.createComponent(App);
  await fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
  return fixture;
}

describe('App', () => {
  beforeEach(async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(CIRCUIT)));
    await TestBed.configureTestingModule({ imports: [App] }).compileComponents();
  });

  afterEach(() => vi.restoreAllMocks());

  it('opens the first example and shows the controls', async () => {
    const fixture = await open();
    const page = fixture.nativeElement as HTMLElement;
    expect(globalThis.fetch).toHaveBeenCalledWith('examples/basics.json');
    const buttons = [...page.querySelectorAll('header button')].map((b) => b.textContent?.trim());
    expect(buttons).toEqual(['Pause', 'Step tick', 'Step event', 'Reset', 'Fit']);
    expect(page.querySelectorAll('option')).toHaveLength(11);
    expect(page.querySelector('footer')?.textContent).toContain('2 parts');
    expect(page.querySelector('canvas')).toBeTruthy();
  });

  it('pauses, steps and runs the simulation', async () => {
    const fixture = await open();
    const sim = TestBed.inject(SimulationService);
    const page = fixture.nativeElement as HTMLElement;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    await fixture.whenStable();
    expect(sim.running()).toBe(false);
    expect(page.querySelector('header button')?.textContent?.trim()).toBe('Run');
    const before = sim.time();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '.' }));
    await fixture.whenStable();
    expect(sim.time()).toBe(before + 1);
    expect(page.querySelector('.time')?.textContent).toContain(`t = ${before + 1}`);
  });

  it('flips a switch and the LED follows', async () => {
    const fixture = await open();
    const sim = TestBed.inject(SimulationService);
    sim.setRunning(false);
    const sw = sim.document.main.components.find((c) => c.kind === 'switch')!;
    sim.interact(sw, true);
    sim.interact(sw, false);
    sim.sim.settle(1000);
    expect(sim.pinValue(2, 0).isOne).toBe(true);
  });

  it('maps the speed slider logarithmically', () => {
    expect(toSpeed(0)).toBe(1);
    expect(toSpeed(1000)).toBe(100000);
    expect(toSpeed(toPosition(20))).toBe(20);
  });
});
