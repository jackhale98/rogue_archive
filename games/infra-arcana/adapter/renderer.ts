// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Paints the game's frames (frame.ts) on a canvas: the text screen and the
 * map each in a view of their own (@rogue-archive/term-view's views and hit
 * test), so that a phone can show the map alone at any size. The map is drawn
 * with the game's characters or, once they are given, with its tiles.
 */
import { hitTest, type HitResult, type Rect, type View } from '@rogue-archive/term-view';
import { FILLED, OP, cssColor, type Frame, type Op } from './frame.ts';
import { INFO } from './protocol.ts';
import type { Tiles } from './tiles.ts';

const FONT = "'DejaVu Sans Mono', Menlo, Consolas, 'Liberation Mono', monospace";
/** The width of these fonts' characters, of their height. */
const FONT_RATIO = 0.6;

function paintCharacter(ctx: CanvasRenderingContext2D, op: Op, x: number, y: number, view: View): void {
  if (op.bg >>> 24 && (op.bg & 0xffffff) !== 0) {
    ctx.fillStyle = cssColor(op.bg);
    ctx.fillRect(x, y, view.cellWidth, view.cellHeight);
  }
  ctx.fillStyle = cssColor(op.fg);
  if (op.ch === FILLED) ctx.fillRect(x, y, view.cellWidth, view.cellHeight);
  else ctx.fillText(String.fromCharCode(op.ch), x + view.cellWidth / 2, y + view.cellHeight * 0.54);
}

/** Where something on the map is on the canvas, squares of the view's size unless said otherwise. */
const squareRect = (op: Op, view: View, scaleX = view.cellWidth, scaleY = view.cellHeight): Rect => ({
  x: view.originX + op.x * scaleX,
  y: view.originY + op.y * scaleY,
  width: op.w * scaleX,
  height: op.h * scaleY,
});

const isInView = ({ x, y, width, height }: Rect, view: View): boolean =>
  x < view.x + view.width && y < view.y + view.height && x + width > view.x && y + height > view.y;

const fontOf = (view: View): string =>
  `${Math.max(4, Math.round(Math.min(view.cellHeight * 0.86, view.cellWidth / FONT_RATIO)))}px ${FONT}`;

export class Renderer {
  readonly canvas = document.createElement('canvas');
  readonly #ctx: CanvasRenderingContext2D;
  readonly #observer: ResizeObserver;
  #frame: Frame | null = null;
  #views: View[] = [];
  #request = 0;
  onResize: (() => void) | null = null;
  /** The map's tiles; null: characters. */
  tiles: Tiles | null = null;

  constructor(container: HTMLElement) {
    this.canvas.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;outline-offset:-2px';
    this.canvas.tabIndex = 0;
    container.append(this.canvas);
    const ctx = this.canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is not available.');
    this.#ctx = ctx;
    this.#observer = new ResizeObserver(() => {
      this.#syncSize();
      this.onResize?.();
      this.draw();
    });
    this.#observer.observe(this.canvas);
    this.#syncSize();
  }

  get dpr(): number {
    return window.devicePixelRatio || 1;
  }

  /** In device pixels. */
  get size(): { width: number; height: number } {
    return { width: this.canvas.width, height: this.canvas.height };
  }

  get views(): readonly View[] {
    return this.#views;
  }

  /** The views: "screen" shows the text screen, "map" the map; either can be missing. */
  show(frame: Frame, views: View[]): void {
    this.#frame = frame;
    this.#views = views;
    this.draw();
  }

  /** The character or map square under a point; the map is on top. */
  hitTest(clientX: number, clientY: number): HitResult {
    const rect = this.canvas.getBoundingClientRect();
    const px = (clientX - rect.left) * (this.canvas.width / Math.max(1, rect.width));
    const py = (clientY - rect.top) * (this.canvas.height / Math.max(1, rect.height));
    return hitTest(this.#views, px, py);
  }

  /** Where the middle of a square or character is on the page; null if it is not shown. */
  toClient(name: string, x: number, y: number): { x: number; y: number } | null {
    const view = this.#views.find((entry) => entry.name === name);
    if (!view) return null;
    const px = view.originX + (x + 0.5) * view.cellWidth;
    const py = view.originY + (y + 0.5) * view.cellHeight;
    if (px < view.x || py < view.y || px >= view.x + view.width || py >= view.y + view.height) return null;
    const rect = this.canvas.getBoundingClientRect();
    const scale = rect.width / Math.max(1, this.canvas.width);
    return { x: rect.left + px * scale, y: rect.top + py * scale };
  }

  draw(): void {
    this.#request ||= requestAnimationFrame(() => {
      this.#request = 0;
      this.#paint();
    });
  }

  destroy(): void {
    cancelAnimationFrame(this.#request);
    this.#observer.disconnect();
    this.canvas.remove();
  }

  #syncSize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width * this.dpr));
    const height = Math.max(1, Math.round(rect.height * this.dpr));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  #paint(): void {
    const ctx = this.#ctx;
    const frame = this.#frame;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (!frame) return;
    const screen = this.#views.find((view) => view.name === 'screen');
    const map = this.#views.find((view) => view.name === 'map');
    if (map && this.tiles) {
      ctx.imageSmoothingEnabled = false;
      for (let i = 0; i < frame.count; i++) {
        const op = frame.at(i);
        if (op.kind === OP.square && isInView(squareRect(op, map), map)) this.tiles.prepare(op);
      }
    }
    let current: View | undefined;
    // What the game drew on the text screen before the map can lie under it, and after it over it.
    for (let i = 0; i < frame.count; i++) {
      const op = frame.at(i);
      const view = op.kind >= OP.square ? map : screen;
      if (!view) continue;
      if (view !== current) {
        if (current) ctx.restore();
        ctx.save();
        ctx.beginPath();
        ctx.rect(view.x, view.y, view.width, view.height);
        ctx.clip();
        ctx.font = fontOf(view);
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        current = view;
      }
      if (view === map) this.#paintMap(ctx, frame, op, view);
      else this.#paintText(ctx, frame, op, view);
    }
    if (current) ctx.restore();
  }

  #paintMap(ctx: CanvasRenderingContext2D, frame: Frame, op: Op, view: View): void {
    if (op.kind === OP.mapTint) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = cssColor((op.fg | 0xff000000) >>> 0);
      ctx.fillRect(view.x, view.y, view.width, view.height);
      ctx.restore();
      return;
    }
    const inPixels = op.kind === OP.mapFill;
    const scaleX = inPixels ? view.cellWidth / frame.info[INFO.squareWidth]! : view.cellWidth;
    const scaleY = inPixels ? view.cellHeight / frame.info[INFO.squareHeight]! : view.cellHeight;
    const rect = squareRect(op, view, scaleX, scaleY);
    if (!isInView(rect, view)) return;
    const { x, y, width, height } = rect;
    if (inPixels) {
      ctx.fillStyle = cssColor(op.fg);
      ctx.fillRect(x, y, width, height);
    } else if (!this.tiles?.paint(ctx, op, x, y, width, height)) {
      paintCharacter(ctx, op, x, y, view);
    }
  }

  #paintText(ctx: CanvasRenderingContext2D, frame: Frame, op: Op, view: View): void {
    const scaleX = view.cellWidth / frame.info[INFO.cellWidth]!;
    const scaleY = view.cellHeight / frame.info[INFO.cellHeight]!;
    const x = view.originX + op.x * scaleX;
    const y = view.originY + op.y * scaleY;
    const [width, height] = [op.w * scaleX, op.h * scaleY];
    if (op.kind === OP.fill) {
      ctx.fillStyle = cssColor(op.fg);
      ctx.fillRect(x, y, width, height);
      return;
    }
    if (op.kind === OP.outline) {
      ctx.strokeStyle = cssColor(op.fg);
      ctx.lineWidth = Math.max(1, Math.round(this.dpr));
      ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
      return;
    }
    if (op.bg >>> 24) {
      ctx.fillStyle = cssColor(op.bg);
      ctx.fillRect(x, y, view.cellWidth, view.cellHeight);
    }
    if (op.ch === 32) return;
    ctx.fillStyle = cssColor(op.fg);
    if (op.ch === FILLED) ctx.fillRect(x, y, view.cellWidth, view.cellHeight);
    else ctx.fillText(String.fromCharCode(op.ch), x + view.cellWidth / 2, y + view.cellHeight * 0.54);
  }
}
