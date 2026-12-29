// SPDX-License-Identifier: GPL-3.0-or-later
//
// Runs the built game (games/nlarn/dist, the files the site ships) under Node.
// ScriptHost plays a script as host-script.c does natively: a line for each
// time the game waits.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));

/** As in port/host.h. */
export const EVENT = {
  key: 1,
  mouse: 2,
  keep: 3,
  scores: 4,
  choose: 5,
  act: 6,
  count: 7,
  text: 8,
  aim: 9,
};

/** ncurses' numbers for the keys that are not characters, by the name a script has for them. */
export const SPECIAL = {
  D: 0o402,
  U: 0o403,
  L: 0o404,
  R: 0o405,
  H: 0o406,
  B: 0o407,
  X: 0o512,
  N: 0o522,
  P: 0o523,
  E: 0o550,
};

const PLAIN = { e: 27, r: 13, b: 8, '\\': 92 };

/** The engine files, read once. */
export async function loadFiles(dir = DIST) {
  // The glue is made for a worker (-sENVIRONMENT=worker).
  globalThis.self ??= globalThis;
  globalThis.location ??= { href: 'http://localhost/' };
  const [{ default: create }, wasm, data] = await Promise.all([
    import(pathToFileURL(path.join(dir, 'nlarn.mjs')).href),
    readFile(path.join(dir, 'nlarn.wasm')),
    readFile(path.join(dir, 'nlarn-data.data')),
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
  module.FS.mkdir('/user');
  module.FS.mkdir('/memorials');
  for (const [name, bytes] of Object.entries(home)) module.FS.writeFile(`/user/${name}`, bytes);
  return module;
}

/**
 * The events of a script's line. Keys: `\e` Escape, `\r` Return, `\b`
 * Backspace, `\\`, `^A` Ctrl+A, `^^`, `\U` `\D` `\L` `\R` the arrows, `\H`
 * `\E` Home and End, `\N` `\P` the page keys, `\X` Delete. Or an answer:
 * `@choose 2`, `@act 0 q`, `@count 12`, `@text words`, `@aim 12 4`, `@keep`,
 * `@scores`, `@mouse 12 4 <buttons>`.
 */
export function eventsOf(line) {
  if (line[0] === '@' && line.length > 1) {
    const [name, ...rest] = line.slice(1).split(' ');
    if (!(name in EVENT)) throw new Error(`What is ${line}?`);
    if (name === 'text') return [[EVENT.text, rest.join(' ')]];
    if (name === 'act') return [[EVENT.act, Number(rest[0]), rest[1].codePointAt(0)]];
    return [[EVENT[name], ...rest.map(Number)]];
  }
  const events = [];
  const characters = [...line];
  for (let i = 0; i < characters.length; i++) {
    const c = characters[i];
    const next = characters[i + 1];
    if (c === '\\' && next !== undefined) {
      if (next in SPECIAL) events.push([EVENT.key, SPECIAL[next], 1]);
      else if (next in PLAIN) events.push([EVENT.key, PLAIN[next]]);
      else throw new Error(`What is \\${next} in ${line}?`);
      i++;
    } else if (c === '^' && next !== undefined) {
      events.push([EVENT.key, next === '^' ? 94 : next.charCodeAt(0) & 31]);
      i++;
    } else events.push([EVENT.key, c.codePointAt(0)]);
  }
  return events;
}

/** A line as host-script.c reads it. */
export const lineForNative = (line) =>
  eventsOf(line)
    .map(([type, ...rest]) => [type, ...rest].join(' '))
    .join('\t');

/** 1 March 2024, noon. */
export const START = 1709294400;

export class ScriptHost {
  constructor(lines, { seed = 1, onAsk = () => {} } = {}) {
    this.lines = [...lines];
    this.onAsk = onAsk;
    this.queue = [];
    this.asks = [];
    this.seed = seed;
    this.over = new Promise((done) => (this.finish = done));
  }

  poll() {
    const event = this.queue.shift() ?? null;
    if (event?.[0] !== EVENT.text) return event;
    this.words = event[1];
    return [EVENT.text];
  }

  text() {
    return this.words;
  }

  wait(milliseconds, done) {
    if (milliseconds < 0) {
      const line = this.nextLine();
      if (line === undefined) {
        this.finish({ over: true }); // the game never gets an answer
        return;
      }
      this.queue.push(...eventsOf(line));
    }
    this.soon(done);
  }

  sleep(_milliseconds, done) {
    this.soon(done);
  }

  /** The game goes on, and what goes wrong in it ends it. */
  soon(done) {
    setImmediate(() => {
      try {
        done();
      } catch (error) {
        this.abort(error?.stack ?? error);
      }
    });
  }

  /** The same for each game with this seed (xorshift32, as in host-script.c). */
  random() {
    this.seed ^= this.seed << 13;
    this.seed ^= this.seed >>> 17;
    this.seed ^= this.seed << 5;
    this.seed >>>= 0;
    return this.seed;
  }

  time() {
    return START;
  }

  screen(cells, columns, lines, x, y) {
    this.shown = { cells, columns, lines, x, y };
  }

  map(cells, columns, lines) {
    this.level = { cells, columns, lines };
  }

  ask(json) {
    this.asks.push(json);
    this.asked = JSON.parse(json);
    this.onAsk(this.asked, json, this);
  }

  nextLine() {
    return this.lines.shift();
  }

  /** When the engine breaks down it says that it exits, too, and then throws. */
  exit(code) {
    setImmediate(() => this.finish({ exit: code }));
  }

  abort(what) {
    this.finish({ abort: String(what) });
  }

  screenText() {
    return this.shown ? rows(this.shown) : '';
  }

  mapText() {
    return this.level ? rows(this.level) : '';
  }
}

export function rows({ cells, columns, lines }) {
  const text = [];
  for (let y = 0; y < lines; y++) {
    let row = '';
    for (let x = 0; x < columns; x++) row += String.fromCodePoint(cells[(y * columns + x) * 3] || 32);
    text.push(row.trimEnd());
  }
  return text.join('\n');
}

/**
 * Plays until the host has no more answers or the game ends: a character that
 * is in `home`, or a new one with this name. Returns how it ended and the files.
 */
export async function play(files, host, { name = 'Ann', home = {}, log } = {}) {
  const module = await createEngine(files, { host, home, log });
  const resume = 'nlarn.sav' in home;
  Promise.resolve(module.callMain([resume ? '--resume' : name])).catch((error) =>
    host.abort(error?.stack ?? error),
  );
  const end = await host.over;
  return { end, asks: host.asks, module, host };
}

/** A file the game left, or null. */
export const fileOf = (module, name) =>
  module.FS.analyzePath(`/user/${name}`).exists ? Buffer.from(module.FS.readFile(`/user/${name}`)) : null;
