// SPDX-License-Identifier: GPL-2.0-or-later
//
// Runs the built game (games/ivan/dist, the files the site ships) under Node.
// ScriptHost plays a script as host-script.cpp does natively: a line for each
// time the game waits, on a clock that only moves when the game waits for it.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));

export const EVENT = { key: 1, pick: 2, char: 3, submit: 4, mark: 5, click: 6, redraw: 7, shown: 8, keep: 9 };

/** The engine files, read once. */
export async function loadFiles(dir = DIST) {
  // The glue is made for a worker (-sENVIRONMENT=worker).
  globalThis.self ??= globalThis;
  globalThis.location ??= { href: 'http://localhost/' };
  const [{ default: create }, wasm, data] = await Promise.all([
    import(pathToFileURL(path.join(dir, 'ivan.mjs')).href),
    readFile(path.join(dir, 'ivan.wasm')),
    readFile(path.join(dir, 'ivan-data.data')),
  ]);
  return { create, wasm, data };
}

/** A new engine, not started. `host` is what port/host-web.js describes. */
export async function createEngine(files, { host, home, log = () => {} }) {
  const module = await files.create({
    raHost: host,
    wasmBinary: files.wasm,
    locateFile: (name) => name,
    getPreloadedPackage: () =>
      files.data.buffer.slice(files.data.byteOffset, files.data.byteOffset + files.data.byteLength),
    print: log,
    printErr: log,
    onExit: (code) => host.exit?.(code),
    onAbort: (what) => host.abort?.(what),
  });
  module.FS.mkdirTree('/save/ivan');
  if (home) copyIn(module.FS, home, '/save');
  return module;
}

function copyIn(FS, from, to) {
  if (!existsSync(from)) return;
  for (const name of readdirSync(from)) {
    const source = path.join(from, name);
    const target = `${to}/${name}`;
    if (statSync(source).isDirectory()) {
      if (!FS.analyzePath(target).exists) FS.mkdir(target);
      copyIn(FS, source, target);
    } else {
      FS.writeFile(target, readFileSync(source));
      // The game lists its saved games by date.
      FS.utime(target, statSync(source).atimeMs, statSync(source).mtimeMs);
    }
  }
}

/** Writes what the game left in its user directory to a directory on disk. */
export function copyOut(FS, from, to) {
  mkdirSync(to, { recursive: true });
  for (const name of FS.readdir(from)) {
    if (name === '.' || name === '..') continue;
    const source = `${from}/${name}`;
    if (FS.isDir(FS.stat(source).mode)) copyOut(FS, source, path.join(to, name));
    else writeFileSync(path.join(to, name), FS.readFile(source));
  }
}

export class ScriptHost {
  constructor(lines, { seed = 0, width = 0, height = 0, onAsk = () => {}, onShot = () => {} } = {}) {
    this.lines = lines.filter((line) => line.trim() !== '');
    this.settings = [seed, width, height];
    this.onAsk = onAsk;
    this.onShot = onShot;
    this.queue = [];
    this.clock = 0;
    this.idle = 0;
    this.asked = false;
    this.over = new Promise((done) => (this.finish = done));
  }

  poll() {
    if (this.asked && this.queue.length === 0) {
      this.asked = false;
      this.nextLine();
    }
    const event = this.queue.shift() ?? null;
    if (event) this.idle = 0;
    return event;
  }

  wait(milliseconds, wake, done) {
    if (this.stopped) return; // the script is over: the game never gets an answer
    if (milliseconds < 0) this.asked = true;
    else {
      this.clock += milliseconds > 0 ? milliseconds : 1;
      if (wake && ++this.idle > 3) this.asked = true;
    }
    setImmediate(done);
  }

  now() {
    return this.clock;
  }

  visible() {
    return true;
  }

  setting(n) {
    return this.settings[n];
  }

  frame(w, h, rects, pixels) {
    if (this.picture?.length !== w * h * 4) this.picture = new Uint8Array(w * h * 4);
    this.width = w;
    this.height = h;
    let at = 0;
    for (let i = 0; i < rects.length; i += 4) {
      const [x, y, rw, rh] = rects.subarray(i, i + 4);
      for (let row = y; row < y + rh; row++, at += rw * 4)
        this.picture.set(pixels.subarray(at, at + rw * 4), (row * w + x) * 4);
    }
  }

  ask(json) {
    this.asked = true;
    const ask = JSON.parse(json);
    this.waitNumber = ask.wait;
    this.onAsk(ask, json);
  }

  exit(code) {
    this.finish({ exit: code });
  }

  abort(what) {
    this.finish({ abort: String(what) });
  }

  nextLine() {
    while (this.queue.length === 0) {
      const line = this.lines.shift();
      if (line === undefined) {
        this.stopped = true;
        this.finish({ over: true });
        return;
      }
      const [, what, rest] = /^(\w+) ?(.*)$/.exec(line);
      const wait = this.waitNumber;
      if (what === 'key')
        this.queue.push([EVENT.key, /^'.'$/.test(rest) ? rest.charCodeAt(1) : Number(rest), 0]);
      else if (what === 'pick') this.queue.push([EVENT.pick, wait, Number(rest)]);
      else if (what === 'text') {
        for (const c of rest) this.queue.push([EVENT.char, wait, c.charCodeAt(0)]);
        this.queue.push([EVENT.submit, wait, 0]);
      } else if (what === 'mark' || what === 'click') {
        const [x, y] = rest.split(' ').map(Number);
        this.queue.push([EVENT[what], wait, (x << 16) | y]);
      } else if (what === 'keep') this.queue.push([EVENT.keep, 0, 0]);
      else if (what === 'shot') this.onShot(rest, this);
    }
  }
}

/** A day without a feast (the game has presents on some): 1 March 2024, noon. */
const START = 1709294400000;

/** Plays a script to its end, on the script's clock. Returns how it ended and what the game asked. */
export async function play(files, lines, { home, log, ...options } = {}) {
  return playHost(files, new ScriptHost(lines, options), { home, log });
}

/** The same for a host that finds its own lines (random.mjs). */
export async function playHost(files, host, { home, log } = {}) {
  const asks = [];
  host.onAsk = (_ask, json) => asks.push(json);
  // The game reads the clock for animations, names of files and the seed of
  // the names it proposes (host-script.cpp does the same).
  Object.defineProperty(performance, 'now', { value: () => host.clock, configurable: true });
  Date.now = () => START + host.clock;
  const module = await createEngine(files, { host, home, log });
  Promise.resolve(module.callMain([])).catch((error) => host.abort(error?.stack ?? error));
  const end = await host.over;
  return { end, asks, module, host };
}
