// The overview in the corner of the canvas: the whole circuit, and a frame around what is in view.
import { Editor } from '../editor/editor';
import { info } from '../engine/components';
import { Bounds, Camera, GRID, rotatedSize } from './geometry';
import { COLORS, HUES, css, strokePath, valueColor } from './painter';

const MARGIN = 8; // pixels around the circuit

/** The camera that shows all of the bounds in the overview, centred */
export function minimapCamera(width: number, height: number, bounds: Bounds): Camera {
  const w = Math.max(bounds.x1 - bounds.x0, 1);
  const h = Math.max(bounds.y1 - bounds.y0, 1);
  const camera = new Camera();
  camera.zoom = Math.min((width - 2 * MARGIN) / w, (height - 2 * MARGIN) / h) / GRID;
  camera.offset = {
    x: width / 2 - ((bounds.x0 + bounds.x1) / 2) * camera.scale,
    y: height / 2 - ((bounds.y0 + bounds.y1) / 2) * camera.scale,
  };
  return camera;
}

/** The part of the circuit that a camera shows on a canvas of this size */
export function viewOf(camera: Camera, width: number, height: number): Bounds {
  const a = camera.toWorld({ x: 0, y: 0 });
  const b = camera.toWorld({ x: width, y: height });
  return { x0: a.x, y0: a.y, x1: b.x, y1: b.y };
}

/** Whether some of the circuit is out of view (by more than a grid unit: labels have some room) */
export function outOfView(bounds: Bounds, view: Bounds): boolean {
  return bounds.x0 < view.x0 - 1 || bounds.y0 < view.y0 - 1 || bounds.x1 > view.x1 + 1 || bounds.y1 > view.y1 + 1;
}

export function drawMinimap(ctx: CanvasRenderingContext2D, width: number, height: number, map: Camera, editor: Editor, view: Bounds): void {
  ctx.fillStyle = css(COLORS.canvas);
  ctx.fillRect(0, 0, width, height);
  const circuit = editor.current();
  for (const w of circuit.wires) {
    strokePath(ctx, editor.wirePath(w).map((p) => map.toScreen(p)), css(valueColor(editor.pinValue(w.from.component, w.from.pin)), 0.8), 1);
  }
  for (const c of circuit.components) {
    const size = rotatedSize(c, editor.specOf(c));
    const at = map.toScreen(c.pos);
    const selected = editor.selected.has(c.id);
    ctx.fillStyle = selected ? css(COLORS.selected) : css(HUES[info(c.kind).category], c.kind === 'text' ? 0.35 : 0.85);
    ctx.fillRect(at.x, at.y, Math.max(1.5, size.x * map.scale), Math.max(1.5, size.y * map.scale));
  }
  const a = map.toScreen({ x: view.x0, y: view.y0 });
  const b = map.toScreen({ x: view.x1, y: view.y1 });
  const x0 = Math.max(a.x, 1);
  const y0 = Math.max(a.y, 1);
  const x1 = Math.min(b.x, width - 1);
  const y1 = Math.min(b.y, height - 1);
  ctx.fillStyle = css(COLORS.selected, 0.1);
  ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  ctx.strokeStyle = css(COLORS.selected, 0.9);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
}
