// A round status mark: a tick in a green circle when done, else a ring that fills up with the
// fraction done (animated when it changes).
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

const R = 10;
const CIRCUMFERENCE = 2 * Math.PI * R;

@Component({
  selector: 'app-status-mark',
  template: `
    <svg viewBox="0 0 24 24" [attr.width]="size()" [attr.height]="size()" aria-hidden="true">
      @if (done()) {
        <circle class="done" cx="12" cy="12" r="11" />
        <path class="tick" d="M6.8 12.2 L10.4 15.8 L17.4 8.4" />
      } @else {
        <circle class="ring" cx="12" cy="12" [attr.r]="R" />
        <circle class="arc" cx="12" cy="12" [attr.r]="R" [attr.stroke-dasharray]="C" [attr.stroke-dashoffset]="offset()" />
      }
    </svg>
  `,
  styles: `
    :host { display: inline-flex; flex: none; }
    .ring { fill: none; stroke: var(--button-hover); stroke-width: 2; }
    .arc { fill: none; stroke: var(--progress); stroke-width: 2.6; transform: rotate(-90deg); transform-origin: center;
           transition: stroke-dashoffset 400ms ease-out; }
    .done { fill: var(--progress); animation: pop 320ms cubic-bezier(0.2, 1.6, 0.4, 1); transform-origin: center; }
    .tick { fill: none; stroke: white; stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round;
            stroke-dasharray: 18; animation: draw 360ms 120ms ease-out backwards; }
    @keyframes pop { from { transform: scale(0.4); opacity: 0; } }
    @keyframes draw { from { stroke-dashoffset: 18; } }
    @media (prefers-reduced-motion: reduce) { .done, .tick { animation: none; } .arc { transition: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatusMark {
  readonly fraction = input(0);
  readonly done = input(false);
  readonly size = input(22);
  protected readonly R = R;
  protected readonly C = CIRCUMFERENCE;
  protected readonly offset = computed(() => CIRCUMFERENCE * (1 - Math.min(Math.max(this.fraction(), 0), 1)));
}
