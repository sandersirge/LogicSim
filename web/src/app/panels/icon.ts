// The line icons of the window, drawn in the colour of the text around them.
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

const PATHS = {
  play: 'M5 3.2v9.6L12.8 8z',
  pause: 'M5 3.5v9M11 3.5v9',
  'step-tick': 'M3.5 3.5v9L10 8zM12.5 3.5v9',
  'step-event': 'M9 2 4 9h4l-1 5 5-7H8z',
  reset: 'M3.2 8a4.8 4.8 0 1 0 1.6-3.6M3 2.6v2.9h2.9',
  fit: 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10',
  learn: 'M1.5 6 8 3l6.5 3L8 9zM4 7.4v3.4c2.4 1.9 5.6 1.9 8 0V7.4',
  chevrons: 'm4 4 4 4-4 4M8.5 4l4 4-4 4',
  chevron: 'm4 6 4 4 4-4',
  search: 'M11.3 7a4.3 4.3 0 1 1-8.6 0 4.3 4.3 0 0 1 8.6 0M10.2 10.2l3.3 3.3',
  undo: 'M5.5 2.8 2.5 5.8l3 3M2.5 5.8h6.7a3.7 3.7 0 0 1 0 7.4H6',
  redo: 'M10.5 2.8l3 3-3 3M13.5 5.8H6.8a3.7 3.7 0 0 0 0 7.4H10',
  rotate: 'M12.8 8a4.8 4.8 0 1 1-1.6-3.6M13 2.6v2.9h-2.9',
  delete: 'M3 4.5h10M6.5 4.5V2.8h3v1.7M4.4 4.5l.6 8.7h6l.6-8.7M6.9 7v3.7M9.1 7v3.7',
  parts: 'M2.5 2.5H7V7H2.5zM9 2.5h4.5V7H9zM2.5 9H7v4.5H2.5zM9 9h4.5v4.5H9z',
  sliders: 'M2.5 5h5M11 5h2.5M2.5 11h2M8 11h5.5M7.5 5a1.75 1.75 0 1 0 3.5 0 1.75 1.75 0 1 0-3.5 0M4.5 11A1.75 1.75 0 1 0 8 11a1.75 1.75 0 1 0-3.5 0',
  close: 'm4 4 8 8M12 4l-8 8',
} as const;

export type IconName = keyof typeof PATHS;
const FILLED: IconName[] = ['play', 'step-tick', 'step-event'];

@Component({
  selector: 'app-icon',
  template: `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" [class.filled]="filled()"><path [attr.d]="path()" /></svg>`,
  styles: `
    :host { display: inline-grid; flex: none; }
    svg { fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
    .filled { fill: currentColor; stroke-width: 1.2; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Icon {
  readonly name = input.required<IconName>();
  protected readonly path = computed(() => PATHS[this.name()]);
  protected readonly filled = computed(() => FILLED.includes(this.name()));
}
