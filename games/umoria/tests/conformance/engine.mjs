// SPDX-License-Identifier: GPL-3.0-or-later
//
// Runs the built game (games/umoria/dist, the files the site ships) under Node.
// ScriptHost plays a script as host-script.cpp does natively: a line of keys
// for each time the game waits.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));

export const EVENT = { key: 1, redraw: 2 };

/** The engine files, read once. */
export async function loadFiles(dir = DIST) {
  // The glue is made for a worker (-sENVIRONMENT=worker).
  globalThis.self ??= globalThis;
  globalThis.location ??= { href: 'http://localhost/' };
  const [{ default: create }, wasm, data] = await Promise.all([
    import(pathToFileURL(path.join(dir, 'umoria.mjs')).href),
    readFile(path.join(dir, 'umoria.wasm')),
    readFile(path.join(dir, 'umoria-data.data')),
  ]);
  return { create, wasm, data };
}

/** A new engine, not started. `host` is what port/host-web.js describes. */
export async function createEngine(files, { host, home = {}, log = () => {} }) {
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
  for (const [name, bytes] of Object.entries(home)) module.FS.writeFile(`/umoria/${name}`, bytes);
  return module;
}

/** The keys of a script's line: `\e` Escape, `\r` Return, `\b` Backspace, `\\`, `^A` Ctrl+A, `^^`. */
export function keysOf(line) {
  const keys = [];
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    const next = line[i + 1];
    if (c === '\\' && next !== undefined) {
      keys.push({ e: 27, r: 13, b: 8, '\\': 92 }[next]);
      i++;
    } else if (c === '^' && next !== undefined) {
      keys.push(next === '^' ? 94 : next.charCodeAt(0) & 31);
      i++;
    } else keys.push(c.charCodeAt(0));
  }
  return keys;
}

/** The other way round. */
export const lineOf = (keys) =>
  keys
    .map((key) => {
      const known = { 27: '\\e', 13: '\\r', 8: '\\b', 92: '\\\\', 94: '^^' }[key];
      return known ?? (key < 32 ? `^${String.fromCharCode(key + 64)}` : String.fromCharCode(key));
    })
    .join('');

/** A day in spring 2024, noon. */
export const START = 1709294400000;

export class ScriptHost {
  constructor(lines, { onAsk = () => {} } = {}) {
    this.lines = [...lines];
    this.onAsk = onAsk;
    this.queue = [];
    this.asks = [];
    this.over = new Promise((done) => (this.finish = done));
  }

  poll() {
    return this.queue.shift() ?? null;
  }

  wait(done) {
    const line = this.nextLine();
    if (line === undefined) {
      this.finish({ over: true }); // the game never gets an answer
      return;
    }
    for (const key of keysOf(line)) this.queue.push([EVENT.key, key]);
    setImmediate(done);
  }

  yield(done) {
    setImmediate(done);
  }

  /** Time stands still for the game: nothing in it depends on how long a turn takes. */
  now() {
    return 0;
  }

  screen(characters, columns, lines, x, y) {
    this.characters = characters;
    this.cursor = [x, y];
  }

  level(characters, width, height) {
    this.map = { characters, width, height };
  }

  ask(json) {
    this.asks.push(json);
    this.asked = JSON.parse(json);
    this.onAsk(this.asked, json, this);
  }

  nextLine() {
    return this.lines.shift();
  }

  exit(code) {
    this.finish({ exit: code });
  }

  abort(what) {
    this.finish({ abort: String(what) });
  }

  screenText() {
    return rows(this.characters, 80, 24);
  }

  mapText() {
    return this.map ? rows(this.map.characters, this.map.width, this.map.height) : '';
  }
}

export function rows(characters, width, height) {
  const text = [];
  for (let y = 0; y < height; y++) {
    const row = [...characters.subarray(y * width, (y + 1) * width)];
    text.push(String.fromCharCode(...row.map((c) => c || 32)).trimEnd());
  }
  return text.join('\n');
}

/**
 * Plays until the host has no more answers or the game ends. `args` are the
 * program's; `seed` a number for its -s. Returns how it ended and the files.
 */
export async function play(files, host, { seed, fresh = false, args = [], home, log } = {}) {
  Date.now = () => START;
  const module = await createEngine(files, { host, home, log });
  const all = [...(fresh ? ['-n'] : []), ...(seed ? ['-s', String(seed)] : []), ...args];
  Promise.resolve(module.callMain(all)).catch((error) => host.abort(error?.stack ?? error));
  const end = await host.over;
  return { end, asks: host.asks, module, host };
}

/** A file the game left, or null. */
export const fileOf = (module, name) =>
  module.FS.analyzePath(`/umoria/${name}`).exists ? Buffer.from(module.FS.readFile(`/umoria/${name}`)) : null;
