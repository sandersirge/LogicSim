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
