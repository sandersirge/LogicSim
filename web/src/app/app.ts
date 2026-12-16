// The window: a toolbar (simulation controls, examples), the circuit canvas and a status bar.
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal, viewChild } from '@angular/core';

import { CircuitCanvas } from './canvas/circuit-canvas';
import { EXAMPLES } from './examples';
import { SimulationService } from './sim/simulation.service';

// The speed slider is logarithmic: position 0..1000 -> 1..100 000 ticks per second
export const toSpeed = (position: number) => Math.round(Math.pow(10, (position / 1000) * 5));
export const toPosition = (speed: number) => Math.round((Math.log10(speed) / 5) * 1000);

@Component({
  selector: 'app-root',
  imports: [CircuitCanvas],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:keydown)': 'key($event)' },
})
export class App implements OnInit {
  protected readonly sim = inject(SimulationService);
  protected readonly examples = EXAMPLES;
  protected readonly example = signal('basics.json');
  protected readonly hover = signal('');
  protected readonly message = signal('');
  protected readonly speedPosition = computed(() => toPosition(this.sim.ticksPerSecond()));
  private readonly canvas = viewChild.required(CircuitCanvas);

  ngOnInit(): void {
    void this.open(this.example());
  }

  protected async open(file: string): Promise<void> {
    this.example.set(file);
    try {
      const response = await fetch(`examples/${file}`);
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      const title = EXAMPLES.find((e) => e.file === file)?.title ?? file;
      this.message.set(this.sim.loadJson(await response.json(), title));
    } catch (e) {
      this.message.set(`Could not open ${file}: ${(e as Error).message}`);
    }
  }

  protected setSpeed(position: string): void {
    this.sim.setSpeed(toSpeed(Number(position)));
  }

  protected fit(): void {
    this.canvas().fit();
  }

  protected key(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === ' ') {
      this.sim.setRunning(!this.sim.running());
      e.preventDefault();
    } else if (e.key === '.') {
      this.sim.stepTick();
    } else if (e.key === 'f' || e.key === 'F') {
      this.fit();
    } else if (e.key === '+' || e.key === '=') {
      this.canvas().zoomBy(1.25);
    } else if (e.key === '-') {
      this.canvas().zoomBy(0.8);
    }
  }
}
