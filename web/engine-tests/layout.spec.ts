// The side panels' widths: dragging, collapsing, limits and the saved form.
import { describe, expect, it } from 'vitest';

import { LIMITS, dragged, initialLayout, loadLayout, saveLayout, shownWidth } from '../src/app/panels/layout';

describe('layout of the side panels', () => {
  it('follows the dragged edge within the limits', () => {
    const start = initialLayout();
    expect(dragged(start, 'left', 'toolbox', 301.4).widths.toolbox).toBe(301);
    expect(dragged(start, 'left', 'toolbox', 5000).widths.toolbox).toBe(LIMITS.toolbox.max);
    expect(dragged(start, 'left', 'toolbox', LIMITS.toolbox.min - 20).widths.toolbox).toBe(LIMITS.toolbox.min);
    expect(start).toEqual(initialLayout()); // a new layout each time
  });

  it('collapses when dragged far in, keeping the width, and opens when dragged back', () => {
    const wide = dragged(initialLayout(), 'right', 'properties', 400);
    const closed = dragged(wide, 'right', 'properties', 60);
    expect(closed.open).toEqual({ left: true, right: false });
    expect(closed.widths.properties).toBe(400);
    expect(dragged(closed, 'right', 'properties', 250).open.right).toBe(true);
  });

  it('keeps a width of its own for the lesson', () => {
    const layout = dragged(initialLayout(), 'right', 'lesson', 500);
    expect(layout.widths.lesson).toBe(500);
    expect(layout.widths.properties).toBe(LIMITS.properties.initial);
  });

  it('leaves the canvas room in a narrow window', () => {
    expect(shownWidth('toolbox', 480, 1000)).toBe(380);
    expect(shownWidth('toolbox', 276, 1000)).toBe(276);
    expect(shownWidth('toolbox', 276, 300)).toBe(LIMITS.toolbox.min);
  });

  it('is saved and read back, and a broken file gives the usual layout', () => {
    const layout = dragged(dragged(initialLayout(), 'left', 'toolbox', 333), 'right', 'properties', 0);
    expect(loadLayout(saveLayout(layout))).toEqual(layout);
    for (const bad of [null, '', '{', 'null', '[]', '{"format":"other"}', '{"format":"logicsim-layout","widths":{"toolbox":"x"},"open":{"left":3}}']) {
      expect(loadLayout(bad)).toEqual(initialLayout());
    }
    expect(loadLayout('{"format":"logicsim-layout","widths":{"toolbox":9999,"lesson":1}}').widths).toEqual({
      toolbox: LIMITS.toolbox.max, properties: LIMITS.properties.initial, lesson: LIMITS.lesson.min,
    });
  });
});
