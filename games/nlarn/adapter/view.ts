// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * What is on the canvas: the game's own screen of 90 by 28 characters, whole
 * (or, on a phone, the window that is open on it), or the map around the
 * character, which can be dragged and pinched.
 */
import {
  fittedView,
  followView,
  TermRenderer,
  usedRect,
  type Grid,
  type Rect,
} from '@rogue-archive/term-view';
import type { Presentation } from '@rogue-archive/game-api';
import type { Ask } from './ask.ts';
import { Cells, rowOf, windowRect } from './cells.ts';
import type { Picture } from './protocol.ts';

/** Height of a square in CSS px: at first, and how far a pinch goes. */
const CELL = 24;
const [LEAST, MOST] = [9, 64];

/** `map`: the map alone; `window`: what is open in front of it; `screen`: everything. */
export type Look = 'map' | 'window' | 'screen';

type Screen = Picture & { x: number; y: number };

const EMPTY: Grid = { cols: 1, rows: 1, cells: new Uint8Array(2) };

export class MapView {
  readonly #renderer: TermRenderer;
  readonly #cells = new Cells();
  #colors = 0;
  #map: Picture | null = null;
  #screen: Screen | null = null;
  #ask: Ask | null = null;
  #look: Look = 'screen';
  #insets: Presentation['insets'] = { top: 0, right: 0, bottom: 0, left: 0 };
  #cell = CELL;
  /** How much larger than fitting a window is shown. */
  #zoom = 1;
  #pan = { x: 0, y: 0 };
  /** What was in the middle when the map was dragged. */
  #at = '';

  constructor(mount: HTMLElement) {
    this.#renderer = new TermRenderer(mount, {
      glyph: (code) => this.#cells.glyph(code),
      fill: (index) => this.#cells.fill(index),
    });
    this.#renderer.onResize = () => this.#layout();
    const { canvas } = this.#renderer;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'NLarn game screen');
  }

  get canvas(): HTMLCanvasElement {
    return this.#renderer.canvas;
  }

  setMap(map: Picture): void {
    this.#map = map;
    if (this.#look === 'map') this.#draw();
  }

  setScreen(screen: Screen): void {
    this.#screen = screen;
    if (this.#look !== 'map') this.#draw();
  }

  /** A game is over: its last screen does not belong to the next one. */
  clear(): void {
    this.#map = this.#screen = this.#ask = null;
    this.#draw();
  }

  show(ask: Ask | null, look: Look, insets: Presentation['insets']): void {
    this.#ask = ask;
    this.#look = look;
    this.#insets = insets;
    this.#draw();
  }

  pan(dx: number, dy: number): void {
    if (this.#look === 'screen') return;
    this.#pan = { x: this.#pan.x + dx, y: this.#pan.y + dy };
    this.#layout();
  }

  pinch(scale: number): void {
    if (this.#look === 'screen') return;
    let grown: number;
    if (this.#look === 'map') {
      const cell = Math.max(LEAST, Math.min(MOST, this.#cell * scale));
      grown = cell / this.#cell;
      this.#cell = cell;
    } else {
      const zoom = Math.max(1, Math.min(6, this.#zoom * scale));
      grown = zoom / this.#zoom;
      this.#zoom = zoom;
    }
    this.#pan = { x: this.#pan.x * grown, y: this.#pan.y * grown };
    this.#layout();
  }

  /** The square of the map, or of the screen, under a point of the page. (The map is the screen's upper left corner.) */
  clientToSquare(clientX: number, clientY: number): [number, number] | null {
    const hit = this.#renderer.hitTest(clientX, clientY);
    return hit?.kind === 'cell' ? [hit.x, hit.y] : null;
  }

  squareToClient(x: number, y: number): { x: number; y: number } | null {
    return this.#renderer.cellToClient(x, y);
  }

  rowText(y: number): string {
    return this.#screen ? rowOf(this.#screen, y) : '';
  }

  screenText(): string {
    return Array.from({ length: this.#screen?.lines ?? 0 }, (_, y) => this.rowText(y)).join('\n');
  }

  mapText(): string {
    const map = this.#map;
    return map ? Array.from({ length: map.lines }, (_, y) => rowOf(map, y)).join('\n') : '';
  }

  destroy(): void {
    this.#renderer.destroy();
  }

  // -------------------------------------------------------------------------

  #draw(): void {
    // While a character is made there is nothing around them yet.
    const map = this.#ask?.scene ? this.#map : null;
    const picture = this.#look === 'map' ? map : this.#screen;
    const grid = picture ? this.#cells.grid(picture) : EMPTY;
    const { palette } = this.#cells;
    if (palette.length !== this.#colors) {
      this.#colors = palette.length;
      this.#renderer.setPalette(palette);
    }
    this.#renderer.setGrid({ ...grid, ...this.#cursor() });
    this.#layout();
  }

  #cursor(): Pick<Grid, 'cursor'> {
    if (this.#look !== 'map') {
      const { x, y } = this.#screen ?? { x: -1, y: 0 };
      return x < 0 ? {} : { cursor: { x, y, visible: true } };
    }
    const aim = this.#aim();
    return aim ? { cursor: { x: aim[0], y: aim[1], visible: true } } : {};
  }

  /** The place that is being chosen. */
  #aim(): readonly [number, number] | null {
    const question = this.#ask?.ask;
    return question?.kind === 'position' ? question.at : null;
  }

  #layout(): void {
    const renderer = this.#renderer;
    const { grid, dpr } = renderer;
    if (!grid) return;
    const { width, height } = renderer.size;
    const { top, right, bottom, left } = this.#insets;
    const area: Rect = {
      x: Math.round(left * dpr),
      y: Math.round(top * dpr),
      width: Math.max(1, width - Math.round((left + right) * dpr)),
      height: Math.max(1, height - Math.round((top + bottom) * dpr)),
    };
    const all: Rect = { x: 0, y: 0, width: grid.cols, height: grid.rows };
    if (this.#look === 'screen') return renderer.setViews([fittedView('screen', all, area)]);
    if (this.#look === 'window') return this.#layoutWindow(all, area);
    const focus = this.#aim() ?? this.#ask?.scene?.at ?? null;
    this.#follow(String(focus));
    const used = usedRect(grid) ?? all;
    const [x, y] = focus ?? [0, 0];
    // Some room around what is known, so that the character is not at the edge of the page.
    const room = { x: x - 200, y: y - 200, width: 400, height: 400 };
    const view = followView('map', room, area, this.#cell * dpr, { x, y }, this.#pan);
    // Dragged no farther than the known part goes.
    const clamp = (origin: number, cell: number, first: number, count: number, start: number, size: number) =>
      Math.min(start + size / 2 - first * cell, Math.max(start + size / 2 - (first + count) * cell, origin));
    const { cellWidth, cellHeight } = view;
    const originX = Math.round(clamp(view.originX, cellWidth, used.x, used.width, area.x, area.width));
    const originY = Math.round(clamp(view.originY, cellHeight, used.y, used.height, area.y, area.height));
    this.#pan = {
      x: this.#pan.x + originX - view.originX,
      y: this.#pan.y + originY - view.originY,
    };
    renderer.setViews([{ ...view, src: all, originX, originY }]);
  }

  /** The window that is open, as wide as the page; closer with a pinch. */
  #layoutWindow(all: Rect, area: Rect): void {
    const rect = (this.#screen && windowRect(this.#screen)) ?? all;
    this.#follow(JSON.stringify(rect));
    const fitted = fittedView('window', rect, area, MOST * this.#renderer.dpr);
    if (this.#zoom === 1) this.#pan = { x: 0, y: 0 };
    this.#renderer.setViews([
      this.#zoom === 1
        ? fitted
        : followView('window', rect, area, fitted.cellHeight * this.#zoom, null, this.#pan),
    ]);
  }

  /** What is in the middle has moved: the view goes with it again. */
  #follow(at: string): void {
    if (at === this.#at) return;
    this.#at = at;
    this.#pan = { x: 0, y: 0 };
  }
}
