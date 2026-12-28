// SPDX-License-Identifier: CC-BY-SA-3.0
/**
 * Where the game's canvas goes on the page. The game's smallest screen is 80
 * columns by 24 rows (640 by 384 px), wider than a phone held upright, so
 * there the page shows part of it: the map across the whole width, with the
 * sidebar beside it off the edge (drag to it, or press the status), or a
 * whole screen fitted to the width (pinch to read it).
 *
 * The map in tiles gets a larger canvas than the game's own screens: beside
 * the sidebar the smallest one has room for nine tiles only.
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
  /** The scale without the fingers' zoom, and how far they moved it. */
  fit: number;
  pan: { x: number; y: number };
  /** What is not to be seen of it (canvas pixels, as CSS's inset()): nothing of the map. */
  cut: { top: number; right: number; bottom: number; left: number };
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

/** A pixel of the map's canvas is at least this large (CSS px): some 18 tiles of 32 px across a phone. */
const SMALLEST_PIXEL = 0.6;
/** The tallest canvas for the map: more only costs the game drawing. */
const MAX_MAP_HEIGHT = 1440;
/** Rows more than the map needs that are not worth a redraw of everything. */
const SPARE_HEIGHT = 384;

/**
 * The size of a pixel of the map's canvas on the page (CSS px): a whole
 * number of the screen's own dots, or some columns of a tile would be wider
 * than others.
 */
export function mapScale(dpr: number): number {
  return Math.max(1, Math.ceil(SMALLEST_PIXEL * dpr - 0.001)) / dpr;
}

/**
 * The canvas for the map in tiles on a phone: the map as wide as the free
 * area at that scale and the sidebar beside it; tall enough to go on under
 * the controls (`height`: the whole page's) with the player in the middle of
 * what is free. `before`: its size now, kept while it does.
 */
export function mapCanvasSize(
  area: Area,
  height: number,
  sidebar: Sidebar,
  dpr: number,
  before?: { width: number; height: number },
): { width: number; height: number } {
  const scale = mapScale(dpr);
  const columns = sidebar.left + sidebar.right + Math.ceil(area.width / scale / sidebar.cell - 0.001);
  const width = Math.max(MIN_WIDTH, columns * sidebar.cell);
  const middle = area.y + area.height / 2;
  const reach = (2 * Math.max(middle, height - middle)) / scale;
  const rows = Math.ceil(Math.min(MAX_MAP_HEIGHT, Math.max(MIN_HEIGHT, reach)) / 16) * 16;
  if (before?.width === width && before.height >= rows && before.height <= rows + SPARE_HEIGHT) return before;
  return { width, height: rows };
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

/** How the canvas was made and what the fingers did to it. */
export interface Look {
  zoom?: number;
  pan?: { x: number; y: number };
  /** Dots of the screen to a CSS pixel. */
  dpr?: number;
  /** The canvas was made for the map in tiles (mapCanvasSize): it has a scale of its own. */
  tiles?: boolean;
}

/** The sidebar gives up this much of the width at most for letters whose strokes are all as wide. */
const EVEN_ENOUGH = 0.85;

/**
 * Places the canvas so that `shown` fills the area's width: the map with the
 * player (the middle of it) in the middle, the sidebar from its top, a whole
 * screen all of it. `zoom` enlarges it, and `pan` moves it, both by the
 * player's fingers; the canvas always covers the area where it can. The map
 * goes on under the controls; what is to be read stops at them, and can be
 * moved out from under them.
 */
export function place(
  area: Area,
  size: { width: number; height: number },
  shown: Shown,
  sidebar: Sidebar | null,
  { zoom = 1, pan = { x: 0, y: 0 }, dpr = 1, tiles = false }: Look = {},
): Placement {
  const { width, height } = size;
  if (width <= area.width && height <= area.height)
    return {
      width,
      height,
      scale: 1,
      x: area.x,
      y: area.y,
      fit: 1,
      pan: { x: 0, y: 0 },
      cut: { top: 0, right: 0, bottom: 0, left: 0 },
    };
  const part = region(shown, width, sidebar);
  const fitWidth = area.width / part.width;
  const even = Math.floor(fitWidth * dpr) / dpr;
  const fit =
    shown === 'all'
      ? Math.min(fitWidth, area.height / height)
      : shown === 'status' && even >= fitWidth * EVEN_ENOUGH
        ? even
        : // The map at its own scale may be a little wider than the area: its edges are off it.
          shown === 'map' && tiles
          ? Math.max(mapScale(dpr), fitWidth)
          : fitWidth;
  // Enlarged by whole dots, or some strokes would be wider than others.
  const scale = zoom > 1 ? Math.max(fit, Math.round(fit * zoom * dpr) / dpr) : fit;
  const homeX = area.x + area.width / 2 - (part.x + part.width / 2) * scale;
  const homeY = shown === 'status' ? area.y : area.y + area.height / 2 - (height / 2) * scale;
  const clamp = (value: number, start: number, free: number, taken: number) =>
    taken <= free ? start + (free - taken) / 2 : Math.min(start, Math.max(start + free - taken, value));
  // The sidebar alone, or all of the canvas: from the map a finger can pull the sidebar in.
  const own = shown === 'status' ? part : { x: 0, width };
  const dot = (value: number) => Math.round(value * dpr) / dpr;
  const movedX = clamp(homeX + pan.x + own.x * scale, area.x, area.width, own.width * scale) - own.x * scale;
  const movedY = clamp(homeY + pan.y, area.y, area.height, height * scale);
  const x = dot(movedX);
  const y = dot(movedY);
  const over = (value: number) => (shown === 'map' ? 0 : Math.max(0, value / scale));
  return {
    width,
    height,
    scale,
    x,
    y,
    fit,
    pan: { x: movedX - homeX, y: movedY - homeY },
    cut: {
      top: over(area.y - y),
      right: width - own.x - own.width,
      bottom: over(y + height * scale - area.y - area.height),
      left: own.x,
    },
  };
}

/** Contexts drawn on the map, whose sidebar is as during play; the overmap has a legend there. */
const ON_THE_MAP = new Set(['DEFAULTMODE', 'LOOK', 'TARGET', 'OVERMAP']);

/** The game describes what the cursor is on in the sidebar, off a phone's screen. */
export const DESCRIBED = new Set(['LOOK', 'TARGET', 'OVERMAP']);

/** Columns of the overmap's legend (overmap_ui.cpp, OVERMAP_LEGEND_WIDTH). */
export const legendColumns = (termX: number): number => Math.min(55, Math.max(28, Math.floor(termX / 5)));

/** More of it than this covers the map. */
const MOST_LINES = 12;
/** Which mod a thing comes from: of no use in the moment. */
const ORIGIN = /^Origin: /;
/** The keys the aiming panel ends with (ranged.cpp, draw_controls_list): the page has buttons for them. */
const AIMING_KEYS = /^(?:(?:Move cursor|Shift view) with |Mouse: |\[[^\]]+\] Cycle targets;)/;
/** One of its ways to aim; the bar of its chances is the next line. */
const AIM = /^\[[^\]]+\] (.+?) \| Moves to fire: +(\d+)( \(\d+\))?$/;
/** Its bars are as wide as it is. After what they are about, these fit a phone: two such lines sideways. */
const STEADINESS_BAR = 20;
const AIM_BAR = 13;
const shortBar = (line: string, length: number) =>
  line.replace(/\[([^\]]{21,})\]/, (_, bar: string) => {
    const cells = [...bar];
    return `[${Array.from({ length }, (_cell, i) => cells[Math.floor((i * cells.length) / length)]).join('')}]`;
  });

/** The overmap's legend starts with what is under the cursor; its keys follow (draw_om_sidebar). */
const LEGEND_LINES = 12;

/**
 * The columns beside the map (`left` or `right` of them), from the screen's
 * rows: the sidebar, and the panels the game draws over it.
 */
export function besideTheMap(rows: readonly string[], left: number, right: number): string[] {
  return rows.map((row) => {
    const cells = [...row];
    return (left > right ? cells.slice(0, left) : cells.slice(cells.length - right)).join('');
  });
}

/**
 * "Smash where? (Direction button or mouse)", which the game writes in the
 * middle of its first rows, off a phone's screen (action.cpp,
 * choose_direction); null when it is not there.
 */
export function directionPrompt(rows: readonly string[]): string[] | null {
  for (const row of rows.slice(0, 6)) {
    const found = /\(Direction button( or mouse)?\)/.exec(row);
    if (!found) continue;
    // In the middle: as far from the left as its end is from the right. What is before it is the map.
    const start = Math.max(0, row.length - found.index - found[0].length - 1);
    const question = row.slice(start, found.index).replace(/^[^\p{L}"'“‘]+/u, '');
    return [question.trim(), found[1] ? 'Use the pad, or tap the place.' : 'Use the pad.'];
  }
  return null;
}

/**
 * The game's lines with its line breaks taken out, for a page of another
 * width: a line goes on in the next where that one's first word had no room
 * in `width` columns (and does not look like a new sentence).
 */
export function unwrap(lines: readonly string[], width: number): string[] {
  const joined: string[] = [];
  let last = '';
  for (const line of lines) {
    const word = /^[\p{Ll}\d(]\S*/u.exec(line)?.[0];
    if (word && last && last.length + 1 + word.length > width) joined.push(`${joined.pop()!} ${line}`);
    else joined.push(line);
    last = line;
  }
  return joined;
}

/** What the overmap's legend says of the place under the cursor, and where that is (its last line). */
export function legendText(rows: readonly string[]): string[] {
  const lines = rows.map((row) => row.replace(/│/g, ' ').trim());
  const last = lines.findLastIndex((line) => line !== '');
  // The last one ends with a key, as far as there is room for it: "LEVEL 0, 0'40 - Toggl".
  const where = (lines[last] ?? '').replace(/ - .*$/, '');
  const place = unwrap(lines.slice(0, Math.min(LEGEND_LINES, last)), (rows[0]?.length ?? 0) - 2);
  return [...place, where].filter((line) => line !== '' && !ORIGIN.test(line));
}

/** The lines of the panel the game draws over the top of the sidebar: `rows` are the sidebar's columns. */
function panelLines(rows: readonly string[]): string[] {
  const top = rows.findIndex((row) => row.startsWith('┌'));
  // (A long last line can run over the lower edge.)
  const bottom = rows.findIndex((row, i) => i > top && row.startsWith('└'));
  const panel = top < 0 ? rows : rows.slice(top + 1, bottom > top ? bottom : undefined);
  return panel.map((row) => row.replace(/[│─└┌┐┘├┴┤┬┼]/g, ' ').trim());
}

/**
 * What that panel says of a place. `names`, the screen's commands: a line
 * "e - Show extended description" is a button of the page's.
 */
export function describedText(rows: readonly string[], names: readonly string[] = []): string[] {
  const said = panelLines(rows).filter(
    (line) => line !== '' && !ORIGIN.test(line) && !names.some((name) => line.endsWith(` - ${name}`)),
  );
  return unwrap(said, (rows[0]?.length ?? 0) - 2).slice(0, MOST_LINES);
}

/** All the aiming panel says but its keys: the target, the weapon, and each way to aim in one line with its bar. */
export function aimingText(rows: readonly string[]): string[] {
  const lines = panelLines(rows);
  const keys = lines.findIndex((line) => AIMING_KEYS.test(line));
  const said = (keys > 0 ? lines.slice(0, keys) : lines).filter((line) => line !== '' && !ORIGIN.test(line));
  const text: string[] = [];
  for (const line of unwrap(said, (rows[0]?.length ?? 0) - 2)) {
    const aim = AIM.exec(text.at(-1) ?? '');
    if (aim && /^\[[^\]]{21,}\]$/.test(line)) {
      const [, name = '', moves = '', more = ''] = aim;
      const how = `${name.padEnd(11)} ${moves.padStart(3)}${more} moves`;
      text.splice(-1, 1, `${how} ${shortBar(line, AIM_BAR)}`);
    } else text.push(line);
  }
  return text.map((line) => shortBar(line, STEADINESS_BAR));
}

/** What a keybinding context is about: the map, or a screen of its own. */
export function shownFor(inGame: boolean, context: string): Shown {
  return inGame && ON_THE_MAP.has(context) ? 'map' : 'all';
}
