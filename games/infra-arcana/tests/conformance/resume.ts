// SPDX-License-Identifier: AGPL-3.0-or-later
// A level in progress, with the files the site ships and the adapter's own
// code (adapter/engine.ts): a seeded game is played with random commands, and
// after every turn the pages that changed are kept, as the worker does. At
// several points a new engine takes them over; it and the first engine are
// then given the same input, and must show the same, picture by picture.
//
// Usage: node --experimental-strip-types resume.ts   (after build.sh)
import { gzipSync } from 'node:zlib';
import { PAGE_SIZE, Shadow, restore, type EngineModule, type EngineState } from '../../adapter/engine.ts';
import {
  cmdEvent,
  keyEvent,
  pickEvent,
  EVENT,
  SDLK,
  type EngineEvent,
  type GameCmd,
} from '../../adapter/input.ts';
import { createEngine, loadFiles } from './engine.mjs';

interface Shown {
  ops: Uint8Array;
  info: Int32Array;
  ask: string | null;
}

/** An engine that waits, and what it shows. */
class Player {
  module!: EngineModule;
  shown: Shown | null = null;
  ask = '';
  clock = 0;
  #pending: ((event: EngineEvent | null) => void) | null = null;
  #waiting: (() => void) | null = null;

  static async create(files: unknown): Promise<Player> {
    const player = new Player();
    player.module = (await createEngine(files, { host: player.#host() })) as EngineModule;
    return player;
  }

  #host() {
    return {
      present: (ops: Uint8Array, info: Int32Array, ask: string | null) => {
        this.shown = { ops, info, ask };
        if (ask) this.ask = ask;
      },
      wait: (_ms: number, done: (event: EngineEvent | null) => void) => {
        this.#pending = done;
        this.#waiting?.();
      },
      sleep: (ms: number, done: () => void) => {
        this.clock += ms;
        // Not at once: the stack would grow with a long run of animations.
        setImmediate(done);
      },
      flush: () => {},
      ticks: () => this.clock,
      seed: () => 20261229,
      exit: () => {},
      abort: (what: unknown) => {
        throw new Error(`aborted: ${String(what)}`);
      },
    };
  }

  async waits(): Promise<void> {
    while (!this.#pending) await new Promise<void>((resolve) => (this.#waiting = resolve));
  }

  async send(event: EngineEvent): Promise<void> {
    await this.waits();
    const done = this.#pending!;
    this.#pending = null;
    done(event);
    await this.waits();
  }
}

function random(seed: number): (below: number) => number {
  let state = seed >>> 0;
  return (below) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

const MOVES: GameCmd[] = ['up', 'down', 'left', 'right', 'up_left', 'up_right', 'down_left', 'down_right'];
const RUNS: GameCmd[] = ['auto_move_up', 'auto_move_down', 'auto_move_left', 'auto_move_right'];
const OTHER: GameCmd[] = [
  'wait_long',
  'auto_interact',
  'get',
  'throw_item',
  'fire',
  'inventory',
  'look',
  'kick',
];

/** Something a player might do on the screen the game shows. */
function nextInput(ask: string, pick: (below: number) => number): EngineEvent {
  const { screen, query, items } = JSON.parse(ask) as {
    screen?: string;
    query?: string;
    items?: unknown[];
  };
  if (query === 'yes-no') return keyEvent(pick(2) ? 'y' : 'n');
  if (query === 'more' || query === 'key') return keyEvent(SDLK.SPACE);
  if (query === 'dir' || (screen === 'marker' && pick(3))) return cmdEvent(MOVES[pick(MOVES.length)]!);
  if (screen === 'marker') return keyEvent(pick(2) ? SDLK.RETURN : SDLK.ESCAPE);
  if (screen === 'main') return keyEvent('n');
  if (screen === 'map') {
    const kind = pick(10);
    const from = kind < 5 ? MOVES : kind < 8 ? RUNS : OTHER;
    return cmdEvent(from[pick(from.length)]!);
  }
  if (items?.length && pick(3)) return pickEvent(pick(items.length));
  return keyEvent(pick(2) ? SDLK.RETURN : SDLK.ESCAPE);
}

const same = (a: Shown, b: Shown): boolean =>
  Buffer.compare(a.ops, b.ops) === 0 &&
  // Not the number of the wait: a redraw counts one more frame, not one more wait.
  a.info.join() === b.info.join();

/** Without the message history: a new page gets all of it, the old one what is new. */
const said = (ask: string): string => ask.replace(/"history":\{"first":\d+,"lines":\[(?:\[.*?\],?)*\]\}/, '');

const files = await loadFiles();
const first = await Player.create(files);
first.module.callMain([]);
await first.waits();

const pick = random(7);
const shadow = new Shadow();
const kept = new Map<number, Uint8Array>();
let state!: EngineState;
const sizes: number[] = [];
const times: number[] = [];
const keep = () => {
  const started = performance.now();
  const change = shadow.capture(first.module);
  times.push(performance.now() - started);
  state = change.state;
  sizes.push(change.pages.length);
  for (const [index, bytes] of change.pages) kept.set(index, bytes);
};

const checks = [40, 200, 500, 900, 1400];
const FOLLOW = 250;
const failures: string[] = [];
let turns = 0;
const screens = new Set<string>();
for (const check of checks) {
  while (turns < check) {
    await first.send(nextInput(first.ask, pick));
    keep();
    turns++;
  }
  // Once with more memory than a new engine has.
  if (check === checks[2]) {
    first.module.growMemory(first.module.HEAPU8.length + 16 * 1024 * 1024);
    keep();
  }
  const started = performance.now();
  const second = await Player.create(files);
  second.module.callMain(['--resume']);
  await second.waits();
  restore(second.module, state, kept);
  second.clock = first.clock;
  await second.send([EVENT.redraw, 0, 0]);
  const took = performance.now() - started;
  await first.send([EVENT.redraw, 0, 0]);
  if (!same(first.shown!, second.shown!) || said(first.ask) !== said(second.ask))
    failures.push(`after ${turns} inputs: the first picture differs`);
  for (let i = 0; i < FOLLOW && !failures.length; i++) {
    const event = nextInput(first.ask, pick);
    screens.add((JSON.parse(first.ask) as { screen: string }).screen);
    await first.send(event);
    await second.send(event);
    if (!same(first.shown!, second.shown!) || said(first.ask) !== said(second.ask))
      failures.push(`after ${turns} inputs: input ${i + 1} (${event.join()}) gives another picture`);
  }
  keep();
  turns += FOLLOW;
  const whole = Buffer.concat([...kept.values()]);
  const zipped = gzipSync(whole, { level: 6 }).length;
  console.log(
    `taken up after ${turns - FOLLOW} inputs in ${took.toFixed(0)} ms (${kept.size} pages, ` +
      `${(whole.length / 1e6).toFixed(1)} MB, ${Math.round(zipped / 1000)} KB as gzip); the same for ${FOLLOW} more`,
  );
  if (failures.length) break;
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const usual = sizes.slice(1);
console.log(
  `A turn changes ${middle(usual)} pages of ${PAGE_SIZE / 1024} KB (most: ${Math.max(...usual)}), found in ` +
    `${middle(times).toFixed(1)} ms. Screens met: ${[...screens].sort().join(', ')}.`,
);
process.exit(0);
