// The side panels: how wide they are and whether they are open. Dragging a panel's edge changes its
// width, dragging it far in collapses it. Saved in the format of the desktop app's layout.json
// (core/layout.hpp).

export type Side = 'left' | 'right';
/** What a width belongs to: the right panel is wider while a lesson is open, with its own width */
export type Panel = 'toolbox' | 'properties' | 'lesson';

export interface Limits {
  min: number;
  max: number;
  initial: number;
}

export const LIMITS: Record<Panel, Limits> = {
  toolbox: { min: 180, max: 480, initial: 276 },
  properties: { min: 230, max: 560, initial: 290 },
  lesson: { min: 300, max: 680, initial: 370 },
};

/** The part of the window's width one panel may take, so the canvas keeps room */
export const MAX_SHARE = 0.38;
/** Dragged narrower than this part of the smallest width, a panel collapses */
export const COLLAPSE_SHARE = 0.6;

export interface Layout {
  widths: Record<Panel, number>;
  open: Record<Side, boolean>;
}

export function initialLayout(): Layout {
  return {
    widths: { toolbox: LIMITS.toolbox.initial, properties: LIMITS.properties.initial, lesson: LIMITS.lesson.initial },
    open: { left: true, right: true },
  };
}

export function clampWidth(panel: Panel, width: number): number {
  const { min, max } = LIMITS[panel];
  return Math.round(Math.min(Math.max(width, min), max));
}

/** The width drawn in a window this wide: the set one, or less when the window is narrow */
export function shownWidth(panel: Panel, width: number, windowWidth: number): number {
  return Math.max(LIMITS[panel].min, Math.min(width, Math.floor(windowWidth * MAX_SHARE)));
}

/** The layout after dragging a panel's edge until the panel would be `width` wide */
export function dragged(layout: Layout, side: Side, panel: Panel, width: number): Layout {
  if (width < LIMITS[panel].min * COLLAPSE_SHARE) return { ...layout, open: { ...layout.open, [side]: false } };
  return {
    widths: { ...layout.widths, [panel]: clampWidth(panel, width) },
    open: { ...layout.open, [side]: true },
  };
}

export function saveLayout(layout: Layout): string {
  return JSON.stringify({ format: 'logicsim-layout', version: 1, widths: layout.widths, open: layout.open });
}

/** A missing or broken text gives the initial layout; widths out of range are clamped */
export function loadLayout(text: string | null): Layout {
  const layout = initialLayout();
  try {
    const j = JSON.parse(text ?? '') as { format?: unknown; widths?: Record<string, unknown>; open?: Record<string, unknown> } | null;
    if (j?.format !== 'logicsim-layout') return layout;
    for (const panel of Object.keys(LIMITS) as Panel[]) {
      const width = j.widths?.[panel];
      if (typeof width === 'number' && Number.isFinite(width)) layout.widths[panel] = clampWidth(panel, width);
    }
    for (const side of ['left', 'right'] as const) {
      const open = j.open?.[side];
      if (typeof open === 'boolean') layout.open[side] = open;
    }
  } catch {
    // Not JSON: the initial layout
  }
  return layout;
}
