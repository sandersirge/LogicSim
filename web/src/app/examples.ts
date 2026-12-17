// The example circuits served from examples/ (the repository's folder, copied by the build).
// engine-tests checks that this list matches the folder.

export interface Example {
  file: string;
  title: string;
}

export const EXAMPLES: Example[] = [
  { file: 'basics.json', title: 'Basics: gates, a latch, a counter' },
  { file: 'gallery.json', title: 'Every part' },
  { file: 'alu.json', title: '4-bit ALU from adder chips' },
  { file: 'bus.json', title: 'Shared bus: registers, adder and RAM taking turns' },
  { file: 'counter-display.json', title: 'Counter on a 7-segment display' },
  { file: 'cpu.json', title: 'A tiny 8-bit computer' },
  { file: 'latches.json', title: 'Latches and flip-flops from gates' },
  { file: 'plexers.json', title: 'Multiplexer and decoder' },
  { file: 'ram.json', title: 'RAM' },
  { file: 'register-file.json', title: 'Register file' },
  { file: 'ring-oscillator.json', title: 'Ring oscillator' },
  { file: 'shift-register.json', title: 'Shift register' },
];
