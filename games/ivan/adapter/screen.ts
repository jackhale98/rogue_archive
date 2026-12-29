// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The game's window on the page. The engine draws all of it, the map in
 * squares of 16 by 16 pixels; a phone shows the part around the character.
 */
import type { Presentation } from '@rogue-archive/game-api';
import type { Ask } from './ask.ts';

export const SQUARE = 16;
/** A square of the map on a phone, at least (CSS px). */
const PHONE_SQUARE = 22;

export interface Part {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Whole device pixels for each of the game's keep its picture sharp; a window
 * that does not fit even once is made smaller.
 */
export function fitScale(size: Part, width: number, height: number): number {
  const scale = Math.min(width / size.width, height / size.height);
  return scale >= 1 ? Math.floor(scale) : scale;
}

const right = (part: Part) => part.x + part.width;
const bottom = (part: Part) => part.y + part.height;

/** What two parts have in common; null for nothing. */
export function overlap(a: Part, b: Part): Part | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(right(a), right(b)) - x;
  const height = Math.min(bottom(a), bottom(b)) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** The smallest part that holds both. */
export function around(a: Part, b: Part): Part {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(right(a), right(b)) - x, height: Math.max(bottom(a), bottom(b)) - y };
}

/** The start of `length` out of `all` that has `middle` in the middle, without leaving it. */
export function follow(middle: number, length: number, all: number): number {
  if (length >= all) return (all - length) / 2;
  return Math.round(Math.min(Math.max(middle - length / 2, 0), all - length));
}

export class Screen {
  readonly canvas = document.createElement('canvas');
  /** The game's window as it last was, and the canvas it is drawn from. */
  #image = new ImageData(1, 1);
  readonly #window = document.createElement('canvas');
  /** Where that canvas is behind the image. */
  #behind: Part | null = null;
  readonly #mount: HTMLElement;
  readonly #resizes: ResizeObserver;
  #ask: Ask | null = null;
  #presentation: Presentation | null = null;
  #frame = 0;
  /** What is shown of the window, where, and at which scale (device px). */
  #shown = { x: 0, y: 0, width: 0, height: 0, scale: 1, left: 0, top: 0 };
  readonly #onCurrent: () => void;

  /** `onCurrent` is called once what `update` brought is on the page, or is not in view. */
  constructor(mount: HTMLElement, onCurrent: () => void) {
    this.#onCurrent = onCurrent;
    this.canvas.className = 'ivan-canvas';
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'IVAN game screen');
    this.canvas.style.cssText = 'display:block;outline:none;background:#000';
    this.#mount = mount;
    mount.append(this.canvas);
    this.#resizes = new ResizeObserver(() => this.#draw());
    this.#resizes.observe(mount);
  }

  update(width: number, height: number, rects: Int32Array, pixels: Uint8Array): void {
    if (this.#image.width !== width || this.#image.height !== height) {
      this.#image = new ImageData(width, height);
      Object.assign(this.#window, { width, height });
      this.#shown = { ...this.#shown, x: 0, y: 0, width, height };
    }
    const { data } = this.#image;
    let at = 0;
    let inView = false;
    for (let i = 0; i < rects.length; i += 4) {
      const part: Part = { x: rects[i]!, y: rects[i + 1]!, width: rects[i + 2]!, height: rects[i + 3]! };
      for (let row = part.y; row < bottom(part); row++, at += part.width * 4)
        data.set(pixels.subarray(at, at + part.width * 4), (row * width + part.x) * 4);
      this.#behind = this.#behind ? around(this.#behind, part) : part;
      inView ||= overlap(part, this.#shown) !== null;
    }
    if (inView) this.#draw();
    else this.#onCurrent();
  }

  look(ask: Ask): void {
    this.#ask = ask;
    this.#draw();
  }

  present(presentation: Presentation | null): void {
    this.#presentation = presentation;
    this.#draw();
  }

  squareToClient(x: number, y: number): { x: number; y: number } | null {
    const view = this.#ask?.view;
    if (!view) return null;
    const box = this.canvas.getBoundingClientRect();
    const px = view.at[0] + (x - view.camera[0] + 0.5) * SQUARE;
    const py = view.at[1] + (y - view.camera[1] + 0.5) * SQUARE;
    const { scale, left, top } = this.#shown;
    const ratio = this.canvas.width / box.width;
    const at = {
      x: box.left + (left + (px - this.#shown.x) * scale) / ratio,
      y: box.top + (top + (py - this.#shown.y) * scale) / ratio,
    };
    return at.x >= box.left && at.y >= box.top && at.x < box.right && at.y < box.bottom ? at : null;
  }

  /** The square of the level at a point of the page. */
  clientToSquare(x: number, y: number): [number, number] | null {
    const view = this.#ask?.view;
    if (!view) return null;
    const box = this.canvas.getBoundingClientRect();
    const ratio = this.canvas.width / box.width;
    const { scale, left, top } = this.#shown;
    const column = Math.floor(
      (((x - box.left) * ratio - left) / scale + this.#shown.x - view.at[0]) / SQUARE,
    );
    const row = Math.floor((((y - box.top) * ratio - top) / scale + this.#shown.y - view.at[1]) / SQUARE);
    if (column < 0 || row < 0 || column >= view.squares[0] || row >= view.squares[1]) return null;
    const square: [number, number] = [view.camera[0] + column, view.camera[1] + row];
    return square.every((at, i) => at >= 0 && at < view.area[i]!) ? square : null;
  }

  destroy(): void {
    this.#resizes.disconnect();
    cancelAnimationFrame(this.#frame);
    this.canvas.remove();
  }

  #draw(): void {
    this.#frame ||= requestAnimationFrame(() => {
      this.#frame = 0;
      this.#paint();
      this.#onCurrent();
    });
  }

  #paint(): void {
    const { canvas } = this;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.floor(this.#mount.clientWidth * ratio);
    const height = Math.floor(this.#mount.clientHeight * ratio);
    if (width === 0 || height === 0 || this.#image.width === 1) return;
    if (canvas.width !== width || canvas.height !== height) {
      Object.assign(canvas, { width, height });
      // One pixel of the canvas is one of the screen, also where 412 CSS pixels are 1081.5.
      canvas.style.width = `${width / ratio}px`;
      canvas.style.height = `${height / ratio}px`;
    }

    const view = this.#ask?.view;
    const kind = this.#ask?.ask.kind;
    const onMap = kind === 'command' || kind === 'direction' || kind === 'position';
    const compact = this.#presentation?.compact ?? false;
    let part: Part = { x: 0, y: 0, width: this.#window.width, height: this.#window.height };
    const {
      top: insetTop,
      bottom,
      left: insetLeft,
      right,
    } = this.#presentation?.insets ?? {
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
    };
    const area = {
      x: Math.round(insetLeft * ratio),
      y: Math.round(insetTop * ratio),
      width: Math.max(1, width - Math.round((insetLeft + right) * ratio)),
      height: Math.max(1, height - Math.round((insetTop + bottom) * ratio)),
    };
    let scale: number;
    if (compact && onMap && view) {
      scale = Math.max(1, Math.ceil((PHONE_SQUARE * ratio) / SQUARE));
      const [x, y] = view.cursor ?? view.player;
      const map = { width: view.squares[0] * SQUARE, height: view.squares[1] * SQUARE };
      const w = Math.min(map.width, Math.floor(area.width / scale));
      const h = Math.min(map.height, Math.floor(area.height / scale));
      part = {
        x: view.at[0] + follow((x - view.camera[0] + 0.5) * SQUARE, w, map.width),
        y: view.at[1] + follow((y - view.camera[1] + 0.5) * SQUARE, h, map.height),
        width: w,
        height: h,
      };
    } else {
      scale = fitScale(part, area.width, area.height);
    }
    const left = area.x + Math.floor((area.width - part.width * scale) / 2);
    const top = area.y + Math.floor((area.height - part.height * scale) / 2);
    this.#shown = { ...part, scale, left, top };
    // One upload, of what is shown: Safari takes its time for each.
    const old = this.#behind && overlap(this.#behind, part);
    if (old) {
      const window = this.#window.getContext('2d')!;
      window.putImageData(this.#image, 0, 0, old.x, old.y, old.width, old.height);
      if (old.width === this.#behind!.width && old.height === this.#behind!.height) this.#behind = null;
    }
    const context = canvas.getContext('2d')!;
    context.imageSmoothingEnabled = scale < 1;
    context.fillStyle = '#000';
    context.fillRect(0, 0, width, height);
    context.drawImage(
      this.#window,
      part.x,
      part.y,
      part.width,
      part.height,
      left,
      top,
      part.width * scale,
      part.height * scale,
    );
  }
}
