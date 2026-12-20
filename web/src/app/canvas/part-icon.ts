// A small picture of each kind of part, drawn by the same code as the circuit, for the toolbox.
import { Component, Library, specOf } from '../engine/circuit';
import { Kind, defaultProps } from '../engine/components';
import { Camera, GRID } from './geometry';
import { drawComponent } from './painter';

export const ICON_WIDTH = 44;
export const ICON_HEIGHT = 30;
// Drawn larger and scaled down by the browser: sharp on any screen, and the canvas's smallest text
// sizes come out in proportion
const OVERSAMPLE = 4;
const MARGIN = 0.25; // grid units around the part
const MAX_SCALE = 14; // pixels per grid unit, so that a switch is not as large as a RAM

const cache = new Map<Kind, string>();
/** The colours changed: the pictures are drawn again */
export function clearIcons(): void {
  cache.clear();
}

let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null | undefined; // null: there is no canvas (tests)

/** The picture as a data URL ('' where there is no canvas) */
export function partIcon(kind: Kind): string {
  const known = cache.get(kind);
  if (known !== undefined) return known;
  if (ctx === undefined) {
    canvas = document.createElement('canvas');
    canvas.width = ICON_WIDTH * OVERSAMPLE;
    canvas.height = ICON_HEIGHT * OVERSAMPLE;
    ctx = canvas.getContext('2d');
  }
  let url = '';
  if (ctx && canvas) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const props = defaultProps(kind);
    if (kind === 'text') props.text = 'Text';
    const part: Component = { id: 0, kind, pos: { x: 0, y: 0 }, rotation: 0, label: '', props };
    const library = new Library();
    const spec = specOf(part, library);
    const scale = Math.min(ICON_WIDTH / (spec.w + 2 * MARGIN), ICON_HEIGHT / (spec.h + 2 * MARGIN), MAX_SCALE) * OVERSAMPLE;
    const camera = new Camera();
    camera.zoom = scale / GRID;
    camera.offset = { x: (canvas.width - spec.w * scale) / 2, y: (canvas.height - spec.h * scale) / 2 };
    drawComponent(ctx, camera, part, spec, {}, library);
    url = canvas.toDataURL();
  }
  cache.set(kind, url);
  return url;
}
