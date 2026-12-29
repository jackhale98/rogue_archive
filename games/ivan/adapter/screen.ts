// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * The game's window on the page. The engine draws all of it, the map in
 * squares of 16 by 16 pixels; a phone shows the part around the character, and
 * nothing of the lists and texts the game draws over it while the page has a
 * dialog for them.
 */
import type { Presentation } from '@rogue-archive/game-api';
import type { Ask } from './ask.ts';
import type { Shows } from './protocol.ts';

export const SQUARE = 16;
/** A square of the map on a phone, at least, and how far pinching goes (CSS px). */
const PHONE_SQUARE = 22;
const SMALLEST = 10;
const LARGEST = 34;
/** How fast the map follows the character: most of the way in this time. */
const FOLLOW_MS = 55;
/** Farther than this is another place, not a way (squares). */
const JUMP = 12;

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

/**
 * Where `all` starts so that `middle` of it is in the middle of a space, without
 * leaving a gap at either end; what is smaller than the space is centred.
 */
export function follow(middle: number, all: number, from: number, space: number): number {
  if (all <= space) return Math.round(from + (space - all) / 2);
  return Math.round(Math.min(Math.max(from + space / 2 - middle, from + space - all), from));
}

/** How many device pixels one of the game's may take on a phone. */
export function steps(ratio: number): { least: number; start: number; most: number } {
  const least = Math.max(1, Math.round((SMALLEST * ratio) / SQUARE));
  return {
    least,
    start: Math.max(least, Math.ceil((PHONE_SQUARE * ratio) / SQUARE)),
    most: Math.max(least + 1, Math.round((LARGEST * ratio) / SQUARE)),
  };
}

/** How the page shows the window. */
export interface Manner {
  /** The part around the character, as on a phone, or all of it. */
  close: boolean;
  /** The page has dialogs for what the game draws over the map. */
  dialogs: boolean;
}

/** The game's lists and pages are as wide as its own window, 800 pixels, lets them be, and as long. */
const PAGE = { width: 688, height: 690 };
/** What the game draws in the middle of its window; other questions are in the corner at the top left. */
const CENTRED = new Set<string>(['menu', 'page', 'help', 'alert']);

/** The part of a phone's large window that has the question in it: all of it would be too small to read. */
export function questionPart(kind: string, all: Part): Part {
  const width = Math.min(PAGE.width, all.width);
  const height = Math.min(PAGE.height, all.height);
  return CENTRED.has(kind)
    ? { x: Math.round((all.width - width) / 2), y: Math.round((all.height - height) / 2), width, height }
    : { x: 0, y: 0, width, height };
}

type Point = readonly [number, number];

/**
 * The game's title picture without its menu, for which the page has buttons: the
 * name and the drawing, from the middle of the window, and the share of the
 * page's width each may take.
 */
const TITLE: readonly (Part & { share: number })[] = [
  { x: -122, y: -212, width: 254, height: 40, share: 0.72 },
  { x: -225, y: 80, width: 626, height: 222, share: 1 },
];

export class Screen {
  readonly canvas = document.createElement('canvas');
  /** The game's window as it last was, and the canvas it is drawn from. */
  #image = new ImageData(1, 1);
  readonly #window = document.createElement('canvas');
  /** Where that canvas is behind the image. */
  #behind: Part | null = null;
  readonly #mount: HTMLElement;
  readonly #resizes: ResizeObserver;
  readonly #onCurrent: () => void;
  #ask: Ask | null = null;
  #shows: Shows = { covered: true, map: null };
  #manner: Manner = { close: false, dialogs: false };
  /** What is kept free of the page's own things (CSS px). */
  #insets: Presentation['insets'] = { top: 0, right: 0, bottom: 0, left: 0 };
  #frame = 0;
  /** The part of the window on the page, and where the level's first pixel is on it (device px). */
  #shown = { part: { x: 0, y: 0, width: 0, height: 0 } as Part, scale: 1, x: 0, y: 0 };
  /** Pinching: how large the map is meant to be, in steps; 0: as it starts. */
  #zoom = 0;
  /** Dragged away from the character, by this much (device px). */
  #pan = { x: 0, y: 0 };
  /** What the map followed last, and when it was last drawn. */
  #followed: Point | null = null;
  #paintedAt = 0;

  /** `onCurrent` is called once what `update` brought is on the page, or is not in view. */
  constructor(mount: HTMLElement, onCurrent: () => void) {
    this.#onCurrent = onCurrent;
    this.canvas.className = 'ivan-canvas';
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'IVAN game screen');
    this.canvas.style.cssText = 'display:block;outline:none;background:#000;touch-action:none';
    this.#mount = mount;
    mount.append(this.canvas);
    this.#resizes = new ResizeObserver(() => this.#draw());
    this.#resizes.observe(mount);
  }

  update(width: number, height: number, rects: Int32Array, pixels: Uint8Array, shows: Shows): void {
    if (this.#image.width !== width || this.#image.height !== height) {
      this.#image = new ImageData(width, height);
      Object.assign(this.#window, { width, height });
      this.#shown.part = { x: 0, y: 0, width, height };
    }
    const { data } = this.#image;
    let at = 0;
    let inView = this.#moved(shows);
    for (let i = 0; i < rects.length; i += 4) {
      const part: Part = { x: rects[i]!, y: rects[i + 1]!, width: rects[i + 2]!, height: rects[i + 3]! };
      for (let row = part.y; row < bottom(part); row++, at += part.width * 4)
        data.set(pixels.subarray(at, at + part.width * 4), (row * width + part.x) * 4);
      this.#behind = this.#behind ? around(this.#behind, part) : part;
      inView ||= overlap(part, this.#shown.part) !== null;
    }
    if (inView && !this.#hidden) this.#draw();
    else this.#onCurrent();
  }

  /** The game waits; `covered`: with something over the map. */
  look(ask: Ask, covered: boolean): void {
    const before = this.#ask?.view?.cursor;
    const { view } = ask;
    this.#ask = ask;
    if (String(before) !== String(view?.cursor)) this.#pan = { x: 0, y: 0 };
    if (view) this.#moved({ covered, map: { camera: view.camera, player: view.player } });
    else this.#shows = { covered, map: null };
    this.#draw();
  }

  present(manner: Manner, insets: Presentation['insets']): void {
    this.#manner = manner;
    this.#insets = insets;
    this.#draw();
  }

  pan(dx: number, dy: number): void {
    this.#pan = { x: this.#pan.x + dx, y: this.#pan.y + dy };
    this.#followed = null;
    this.#draw();
  }

  pinch(factor: number): void {
    const { least, start, most } = steps(window.devicePixelRatio || 1);
    this.#zoom = Math.min(Math.max((this.#zoom || start) * factor, least), most);
    this.#followed = null;
    this.#draw();
  }

  squareToClient(x: number, y: number): { x: number; y: number } | null {
    if (!this.#ask?.view) return null;
    const box = this.canvas.getBoundingClientRect();
    const ratio = this.canvas.width / box.width;
    const { scale, x: left, y: top } = this.#shown;
    const at = {
      x: box.left + (left + (x + 0.5) * SQUARE * scale) / ratio,
      y: box.top + (top + (y + 0.5) * SQUARE * scale) / ratio,
    };
    return at.x >= box.left && at.y >= box.top && at.x < box.right && at.y < box.bottom ? at : null;
  }

  /** The square of the level at a point of the page. */
  clientToSquare(x: number, y: number): [number, number] | null {
    const view = this.#ask?.view;
    if (!view) return null;
    const box = this.canvas.getBoundingClientRect();
    const ratio = this.canvas.width / box.width;
    const { scale, x: left, y: top } = this.#shown;
    const square: [number, number] = [
      Math.floor(((x - box.left) * ratio - left) / scale / SQUARE),
      Math.floor(((y - box.top) * ratio - top) / scale / SQUARE),
    ];
    return square.every(
      (at, i) =>
        at >= 0 && at < view.area[i]! && at >= view.camera[i]! && at < view.camera[i]! + view.squares[i]!,
    )
      ? square
      : null;
  }

  destroy(): void {
    this.#resizes.disconnect();
    cancelAnimationFrame(this.#frame);
    this.canvas.remove();
  }

  get #title(): boolean {
    return this.#manner.dialogs && this.#ask?.ask.kind === 'menu' && this.#ask.status === null;
  }

  /** What the window shows has a dialog on the page: the map stays as it was. */
  get #hidden(): boolean {
    return this.#shows.covered && this.#manner.dialogs && !this.#title;
  }

  /** Notes what a new picture shows; true if the character is somewhere else. */
  #moved(shows: Shows): boolean {
    const before = this.#shows.map;
    this.#shows = shows;
    if (
      String(before?.player) === String(shows.map?.player) &&
      String(before?.camera) === String(shows.map?.camera)
    )
      return false;
    if (String(before?.player) !== String(shows.map?.player)) this.#pan = { x: 0, y: 0 };
    return true;
  }

  #draw(): void {
    this.#frame ||= requestAnimationFrame((now) => {
      this.#frame = 0;
      this.#paint(now);
      this.#onCurrent();
    });
  }

  #paint(now: number): void {
    const { canvas } = this;
    const ratio = window.devicePixelRatio || 1;
    const width = Math.floor(this.#mount.clientWidth * ratio);
    const height = Math.floor(this.#mount.clientHeight * ratio);
    if (width === 0 || height === 0) return;
    if (canvas.width !== width || canvas.height !== height) {
      Object.assign(canvas, { width, height });
      // One pixel of the canvas is one of the screen, also where 412 CSS pixels are 1081.5.
      canvas.style.width = `${width / ratio}px`;
      canvas.style.height = `${height / ratio}px`;
      this.#followed = null;
    }
    if (this.#image.width === 1) return;
    const { top, bottom: below, left, right: beside } = this.#insets;
    const space: Part = {
      x: Math.round(left * ratio),
      y: Math.round(top * ratio),
      width: Math.max(1, width - Math.round((left + beside) * ratio)),
      height: Math.max(1, height - Math.round((top + below) * ratio)),
    };
    const view = this.#ask?.view;
    const { map, covered } = this.#shows;
    const { kind } = this.#ask?.ask ?? {};
    const overview = kind === 'keys' && this.#ask!.ask.kind === 'keys' && this.#ask!.ask.overview === true;
    const close = this.#manner.close && view && map && !overview && (!covered || this.#manner.dialogs);
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#000';
    context.fillRect(0, 0, width, height);
    // The dialogs of the page have it all: there is no map yet.
    if (!close && this.#hidden) return;
    if (this.#title) return this.#paintTitle(context, space);

    let part: Part = { x: 0, y: 0, width: this.#window.width, height: this.#window.height };
    let scale: number;
    let at: { x: number; y: number };
    if (close) {
      const { least, start, most } = steps(ratio);
      scale = Math.min(Math.max(Math.round(this.#zoom || start), least), most);
      // In a wait the question's cursor counts; while the game walks, the character.
      const asking = String(map.player) === String(view.player) && view.cursor;
      const focus = asking || map.player;
      const all = view.area.map((squares) => squares * SQUARE * scale);
      const goal = [space.x, space.y].map((from, i) =>
        follow((focus[i]! + 0.5) * SQUARE * scale, all[i]!, from, i === 0 ? space.width : space.height),
      );
      const wanted = [this.#pan.x, this.#pan.y].map((moved, i) => {
        const from = i === 0 ? space.x : space.y;
        const room = i === 0 ? space.width : space.height;
        return all[i]! <= room ? goal[i]! : Math.min(Math.max(goal[i]! + moved, from + room - all[i]!), from);
      });
      this.#pan = { x: wanted[0]! - goal[0]!, y: wanted[1]! - goal[1]! };
      const [x, y] = this.#ease([wanted[0]!, wanted[1]!], SQUARE * scale * JUMP, now);
      at = { x, y };
      // The part of the window under the page: also what lies behind the page's buttons.
      const [firstX, firstY] = map.camera;
      const edge = {
        x: x + (firstX * SQUARE - view.at[0]) * scale,
        y: y + (firstY * SQUARE - view.at[1]) * scale,
      };
      const inWindow: Part = {
        x: Math.floor(-edge.x / scale),
        y: Math.floor(-edge.y / scale),
        width: Math.ceil(width / scale) + 1,
        height: Math.ceil(height / scale) + 1,
      };
      const level: Part = {
        x: view.at[0],
        y: view.at[1],
        width: Math.min(view.squares[0], view.area[0] - firstX) * SQUARE,
        height: Math.min(view.squares[1], view.area[1] - firstY) * SQUARE,
      };
      part = overlap(inWindow, level) ?? { ...level, width: 0, height: 0 };
      this.#blit(context, part, edge.x + part.x * scale, edge.y + part.y * scale, scale);
    } else {
      if (this.#manner.close && kind) {
        part = questionPart(kind, part);
        // Every bit helps: 80 of the game's letters are as wide as the phone.
        scale = Math.min(space.width / part.width, space.height / part.height);
      } else scale = fitScale(part, space.width, space.height);
      const x = space.x + Math.floor((space.width - part.width * scale) / 2);
      const y = space.y + Math.floor((space.height - part.height * scale) / 2);
      at = view
        ? {
            x: x + (view.at[0] - view.camera[0] * SQUARE) * scale,
            y: y + (view.at[1] - view.camera[1] * SQUARE) * scale,
          }
        : { x, y };
      this.#followed = null;
      this.#blit(context, part, x, y, scale);
    }
    this.#shown = { part, scale, ...at };
  }

  #paintTitle(context: CanvasRenderingContext2D, space: Part): void {
    const { width, height } = this.#window;
    const gap = space.height / 20;
    let y = space.y + gap;
    for (const { share, ...part } of TITLE) {
      const scale = Math.min((space.width * share) / part.width, 2 * (window.devicePixelRatio || 1));
      const at = { ...part, x: part.x + width / 2, y: part.y + height / 2 };
      this.#blit(context, at, space.x + (space.width - part.width * scale) / 2, y, scale);
      y += part.height * scale + gap;
    }
    // Uploaded in two parts: the rest is still to come.
    this.#behind = { x: 0, y: 0, width, height };
  }

  /** On the way to `goal`, unless it is far or the player wants no motion. */
  #ease(goal: Point, far: number, now: number): Point {
    const from = this.#followed;
    const time = Math.min(now - this.#paintedAt, 50);
    this.#paintedAt = now;
    const away = from ? Math.max(Math.abs(goal[0] - from[0]), Math.abs(goal[1] - from[1])) : 0;
    if (!from || away < 1 || away > far || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.#followed = goal;
      return goal;
    }
    const share = 1 - Math.exp(-Math.max(time, 8) / FOLLOW_MS);
    const step = (i: 0 | 1) => {
      const rest = goal[i] - from[i];
      return Math.abs(rest) <= 1
        ? goal[i]
        : from[i] + Math.sign(rest) * Math.max(1, Math.round(Math.abs(rest) * share));
    };
    this.#followed = [step(0), step(1)];
    this.#draw();
    return this.#followed;
  }

  #blit(to: CanvasRenderingContext2D, part: Part, x: number, y: number, scale: number): void {
    if (part.width <= 0 || part.height <= 0) return;
    // One upload, of what is shown: Safari takes its time for each.
    const old = this.#hidden ? null : this.#behind && overlap(this.#behind, part);
    if (old) {
      const window = this.#window.getContext('2d')!;
      window.putImageData(this.#image, 0, 0, old.x, old.y, old.width, old.height);
      if (old.width === this.#behind!.width && old.height === this.#behind!.height) this.#behind = null;
    }
    to.imageSmoothingEnabled = !Number.isInteger(scale);
    to.drawImage(
      this.#window,
      part.x,
      part.y,
      part.width,
      part.height,
      x,
      y,
      part.width * scale,
      part.height * scale,
    );
  }
}
