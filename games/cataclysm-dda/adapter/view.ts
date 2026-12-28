// SPDX-License-Identifier: CC-BY-SA-3.0
/**
 * Where the game's canvas goes on the page. The game's smallest screen is 80
 * columns by 24 rows (640 by 384 px), wider than a phone held upright, so
 * there the page shows part of it: the map across the whole width, with the
 * sidebar beside it off the edge (drag to it, or press the status), or a
 * whole screen fitted to the width (pinch to read it).
 */
export const MIN_WIDTH = 640;
export const MIN_HEIGHT = 384;

export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What to show: the map, the sidebar, or the whole screen. */
export type Shown = 'map' | 'status' | 'all';

export interface Sidebar {
  /** Columns taken by the sidebar on each side of the map. */
  left: number;
  right: number;
  /** Width of a column in canvas pixels. */
  cell: number;
}

export interface Placement {
  /** The canvas's own size: what the game draws at. */
  width: number;
  height: number;
  /** Its scale and the page position of its corner. */
  scale: number;
  x: number;
  y: number;
}

/** The tallest screen asked for (60 rows): more only costs the game drawing. */
const MAX_HEIGHT = 960;
/** Free areas this much taller or shorter keep the canvas as it is: resizing it redraws everything. */
const SAME_ENOUGH = 0.25;

/**
 * The canvas's size: the free area, or on a phone the smallest width the game
 * takes, as tall as the free area once that width is fitted to it. `before`:
 * its size now, kept while it is close enough (the controls' height changes
 * with their buttons).
 */
export function canvasSize(
  area: Area,
  before?: { width: number; height: number },
): { width: number; height: number } {
  if (area.width >= MIN_WIDTH)
    return { width: Math.round(area.width), height: Math.max(MIN_HEIGHT, Math.round(area.height)) };
  const ideal = (area.height * MIN_WIDTH) / area.width;
  // Whole rows of 16 px.
  const height = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.floor(ideal / 16) * 16));
  if (before?.width === MIN_WIDTH && Math.abs(before.height - height) <= before.height * SAME_ENOUGH)
    return before;
  return { width: MIN_WIDTH, height };
}

/** The columns of the canvas a view shows, in canvas pixels. */
function region(shown: Shown, width: number, sidebar: Sidebar | null): { x: number; width: number } {
  const all = { x: 0, width };
  if (!sidebar || shown === 'all') return all;
  const left = sidebar.left * sidebar.cell;
  const right = sidebar.right * sidebar.cell;
  if (left + right <= 0 || left + right >= width) return all;
  if (shown === 'map') return { x: left, width: width - left - right };
  return left > right ? { x: 0, width: left } : { x: width - right, width: right };
}

/**
 * Places the canvas so that `shown` fills the area's width: the map with the
 * player (the middle of it) in the middle, the sidebar from its top, a whole
 * screen all of it. `zoom` enlarges it, and `pan` moves it, both by the
 * player's fingers; the canvas always covers the area where it can.
 */
export function place(
  area: Area,
  size: { width: number; height: number },
  shown: Shown,
  sidebar: Sidebar | null,
  zoom = 1,
  pan = { x: 0, y: 0 },
): Placement & { pan: { x: number; y: number } } {
  const { width, height } = size;
  if (width <= area.width && height <= area.height)
    return { width, height, scale: 1, x: area.x, y: area.y, pan: { x: 0, y: 0 } };
  const part = region(shown, width, sidebar);
  const fitWidth = area.width / part.width;
  const scale = (shown === 'all' ? Math.min(fitWidth, area.height / height) : fitWidth) * zoom;
  const homeX = area.x + area.width / 2 - (part.x + part.width / 2) * scale;
  const homeY = shown === 'status' ? area.y : area.y + area.height / 2 - (height / 2) * scale;
  const clamp = (value: number, start: number, free: number, taken: number) =>
    taken <= free ? start + (free - taken) / 2 : Math.min(start, Math.max(start + free - taken, value));
  const x = clamp(homeX + pan.x, area.x, area.width, width * scale);
  const y = clamp(homeY + pan.y, area.y, area.height, height * scale);
  return { width, height, scale, x, y, pan: { x: x - homeX, y: y - homeY } };
}

/** Contexts drawn on the map, whose sidebar is as during play. */
const ON_THE_MAP = new Set(['DEFAULTMODE', 'LOOK', 'TARGET']);

/** The game describes what the cursor is on in the sidebar, off a phone's screen. */
export const DESCRIBED = new Set(['LOOK', 'TARGET']);

/** More of it than this covers the map. */
const MOST_LINES = 12;

/**
 * The text of the panel at the top of the sidebar, which the game draws over
 * it: `rows` are the sidebar's columns of the screen. `help`: the panel ends
 * with the keys it takes, which the page's buttons already are.
 */
export function describedText(rows: readonly string[], help: boolean): string[] {
  const top = rows.findIndex((row) => row.startsWith('┌'));
  const bottom = rows.findIndex((row, i) => i > top && row.startsWith('└'));
  const panel = top >= 0 && bottom > top ? rows.slice(top + 1, bottom) : rows;
  const lines = panel.map((row) => row.replace(/[│─└┌┐┘├┴┤┬┼]/g, ' ').trim());
  const before = help ? lines.slice(0, Math.max(0, lines.lastIndexOf(''))) : [];
  return (before.some((line) => line !== '') ? before : lines)
    .filter((line) => line !== '')
    .slice(0, MOST_LINES);
}

/** What a keybinding context is about: the map, or a screen of its own. */
export function shownFor(inGame: boolean, context: string): Shown {
  return inGame && ON_THE_MAP.has(context) ? 'map' : 'all';
}
