// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * What is on the canvas: the game's own screen of 80 by 24 characters, whole,
 * or on phones the level around the character, as the game says the player
 * knows it, which can be dragged and pinched.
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
import type { Ask, Scene } from './ask.ts';
import { symbolAt, type Level } from './travel.ts';

/** Where the map is on the game's screen (src/ui.h). */
const MAP_LEFT = 13;
const MAP_TOP = 1;
/** Height of a square in CSS px: at first, and how far a pinch goes. */
const CELL = 24;
const [LEAST, MOST] = [9, 64];

/** The game has one colour. These tell kinds of things apart, and only what their characters say. */
const COLORS = {
  text: '#d6dcd8',
  wall: '#79837e',
  floor: '#59625e',
  self: '#ffffff',
  creature: '#ff9a7a',
  stairs: '#f2d06b',
  door: '#c99a5b',
  thing: '#8fc7ff',
  trap: '#ff6f91',
  shop: '#f2d06b',
} as const;
type Color = keyof typeof COLORS;
const INDEX = Object.fromEntries(Object.keys(COLORS).map((name, i) => [name, i])) as Record<Color, number>;

const KINDS: readonly [characters: string, color: Color][] = [
  ['#%:', 'wall'],
  ['.', 'floor'],
  ['@', 'self'],
  ['<>', 'stairs'],
  ["+'", 'door'],
  ['^', 'trap'],
  ['123456', 'shop'],
];

function colorOf(character: number): Color {
  const symbol = String.fromCharCode(character);
  return (
    KINDS.find(([symbols]) => symbols.includes(symbol))?.[1] ?? (/[a-z]/i.test(symbol) ? 'creature' : 'thing')
  );
}

/** The characters of the game's screen, and its cursor. */
export interface Screen {
  characters: Uint8Array;
  columns: number;
  lines: number;
  x: number;
  y: number;
}

export interface Look {
  /** The level itself is shown, not the game's screen. */
  level: boolean;
  /** All of what is known of it, as large as it goes. */
  whole: boolean;
  colors: boolean;
}

export class MapView {
  readonly #renderer: TermRenderer;
  #level: Level | null = null;
  #screen: Screen | null = null;
  #ask: Ask | null = null;
  #look: Look = { level: false, whole: false, colors: false };
  #insets: Presentation['insets'] = { top: 0, right: 0, bottom: 0, left: 0 };
  #cell = CELL;
  #pan = { x: 0, y: 0 };
  /** Where the character stood when the map was dragged. */
  #at = '';

  constructor(mount: HTMLElement) {
    this.#renderer = new TermRenderer(mount);
    this.#renderer.setPalette(Object.values(COLORS));
    this.#renderer.onResize = () => this.#layout();
    const { canvas } = this.#renderer;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Umoria game screen');
  }

  get canvas(): HTMLCanvasElement {
    return this.#renderer.canvas;
  }

  get level(): Level | null {
    return this.#level;
  }

  setLevel(level: Level): void {
    this.#level = level;
    this.#draw();
  }

  setScreen(screen: Screen): void {
    this.#screen = screen;
    if (!this.#look.level) this.#draw();
  }

  show(ask: Ask | null, look: Look, insets: Presentation['insets']): void {
    this.#ask = ask;
    this.#look = look;
    this.#insets = insets;
    this.#draw();
  }

  /** Back to the character. */
  centre(): void {
    this.#pan = { x: 0, y: 0 };
    this.#layout();
  }

  pan(dx: number, dy: number): void {
    if (!this.#look.level || this.#look.whole) return;
    this.#pan = { x: this.#pan.x + dx, y: this.#pan.y + dy };
    this.#layout();
  }

  pinch(scale: number): void {
    if (!this.#look.level || this.#look.whole) return;
    const cell = Math.max(LEAST, Math.min(MOST, this.#cell * scale));
    const grown = cell / this.#cell;
    this.#pan = { x: this.#pan.x * grown, y: this.#pan.y * grown };
    this.#cell = cell;
    this.#layout();
  }

  /** The square of the level under a point of the page. */
  clientToSquare(clientX: number, clientY: number): [number, number] | null {
    const hit = this.#renderer.hitTest(clientX, clientY);
    if (hit?.kind !== 'cell') return null;
    if (this.#look.level) return [hit.x, hit.y];
    const { scene } = this.#ask ?? {};
    if (!scene || hit.x < MAP_LEFT || hit.y < MAP_TOP) return null;
    const [left, top, right, bottom] = scene.panel;
    const [x, y] = [hit.x - MAP_LEFT + left, hit.y - MAP_TOP + top];
    return x <= right && y <= bottom ? [x, y] : null;
  }

  squareToClient(x: number, y: number): { x: number; y: number } | null {
    if (this.#look.level) return this.#renderer.cellToClient(x, y);
    const { scene } = this.#ask ?? {};
    if (!scene) return null;
    return this.#renderer.cellToClient(x - scene.panel[0] + MAP_LEFT, y - scene.panel[1] + MAP_TOP);
  }

  rowText(y: number): string {
    const { characters, columns, lines } = this.#screen ?? { characters: [], columns: 0, lines: 0 };
    if (y < 0 || y >= lines) return '';
    return String.fromCharCode(...characters.slice(y * columns, (y + 1) * columns)).trimEnd();
  }

  screenText(): string {
    return Array.from({ length: this.#screen?.lines ?? 0 }, (_, y) => this.rowText(y)).join('\n');
  }

  destroy(): void {
    this.#renderer.destroy();
  }

  // -------------------------------------------------------------------------

  #draw(): void {
    this.#renderer.setGrid(this.#look.level ? this.#levelGrid() : this.#screenGrid());
    this.#layout();
  }

  #levelGrid(): Grid {
    const { characters, width, height } = this.#level ?? {
      characters: new Uint8Array(0),
      width: 0,
      height: 0,
    };
    const cells = new Uint8Array(width * height * 2);
    characters.forEach((character, i) => {
      cells[i * 2] = character;
      cells[i * 2 + 1] = this.#look.colors ? INDEX[colorOf(character)] : INDEX.text;
    });
    const at = this.#ask?.ask.kind === 'look' ? this.#ask.ask.at : null;
    return {
      cols: width,
      rows: height,
      cells,
      ...(at ? { cursor: { x: at[0], y: at[1], visible: true } } : {}),
    };
  }

  #screenGrid(): Grid {
    const { characters, columns, lines, x, y } = this.#screen ?? {
      characters: new Uint8Array(80 * 24),
      columns: 80,
      lines: 24,
      x: 0,
      y: 0,
    };
    const cells = new Uint8Array(columns * lines * 2);
    characters.forEach((character, i) => {
      cells[i * 2] = character;
      cells[i * 2 + 1] = this.#screenColor(i % columns, Math.floor(i / columns), character);
    });
    return { cols: columns, rows: lines, cells, cursor: { x, y, visible: this.#screen !== null } };
  }

  /** Colours only where the screen shows what the level has there: lists may lie over it. */
  #screenColor(x: number, y: number, character: number): number {
    const scene: Scene | null | undefined = this.#ask?.scene;
    if (!this.#look.colors || !scene || !this.#level || x < MAP_LEFT || y < MAP_TOP) return INDEX.text;
    if (this.#ask?.ask.kind !== 'command') return INDEX.text;
    const there = symbolAt(this.#level, x - MAP_LEFT + scene.panel[0], y - MAP_TOP + scene.panel[1]);
    return there === character ? INDEX[colorOf(character)] : INDEX.text;
  }

  #layout(): void {
    const renderer = this.#renderer;
    const { grid, dpr } = renderer;
    if (!grid || grid.cols === 0) return renderer.setViews([]);
    const { width, height } = renderer.size;
    const { top, right, bottom, left } = this.#insets;
    const area: Rect = {
      x: Math.round(left * dpr),
      y: Math.round(top * dpr),
      width: Math.max(1, width - Math.round((left + right) * dpr)),
      height: Math.max(1, height - Math.round((top + bottom) * dpr)),
    };
    const all: Rect = { x: 0, y: 0, width: grid.cols, height: grid.rows };
    if (!this.#look.level) return renderer.setViews([fittedView('screen', all, area)]);
    const used = usedRect(grid) ?? all;
    if (this.#look.whole) return renderer.setViews([fittedView('level', used, area, MOST * dpr)]);
    const focus = this.#focus();
    const at = String(focus);
    if (at !== this.#at) {
      // The character has gone on: the map follows again.
      this.#at = at;
      this.#pan = { x: 0, y: 0 };
    }
    const [x, y] = focus ?? [0, 0];
    // Some room around what is known, so that the character is not at the edge of the page.
    const room = { x: x - 200, y: y - 200, width: 400, height: 400 };
    const view = followView('level', room, area, this.#cell * dpr, { x, y }, this.#pan);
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

  /** The square in the middle: the character, or what the game shows. */
  #focus(): readonly [number, number] | null {
    const { ask, scene } = this.#ask ?? {};
    if (ask?.kind === 'look') return ask.at;
    if (ask?.kind === 'direction' && ask.map && scene) {
      const [left, top, right, bottom] = scene.panel;
      return [Math.round((left + right) / 2), Math.round((top + bottom) / 2)];
    }
    return scene?.at ?? null;
  }
}
