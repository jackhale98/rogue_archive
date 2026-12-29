// SPDX-License-Identifier: AGPL-3.0-or-later
// Source-driven key check. From upstream's game_commands.cpp and .hpp:
//
// - every command of the game (enum class GameCmd) is one of the site's
//   commands, so that the dock or the command list can send it, and the
//   numbers the site sends are the game's;
// - every key the standard mode binds is known here with the command it runs,
//   and no key is that the game does not have;
// - the keyboard sends each of these keys (adapter/input.ts keyToEvent);
// - in the vi mode, where letters move, the site's buttons still work, because
//   they send commands and not keys.
//
// Usage: IA_SRC=<upstream checkout> node --experimental-strip-types key-coverage.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMMANDS, EVENT, GAME_CMDS, MOD, SDLK, keyToEvent } from '../../adapter/input.ts';

const root = process.env.IA_SRC;
if (!root) throw new Error('IA_SRC is not set');
const source = readFileSync(join(root, 'src/game_commands.cpp'), 'utf8');
const header = readFileSync(join(root, 'include/game_commands.hpp'), 'utf8');
const release = (text: string) => text.replace(/#ifndef NDEBUG[\s\S]*?#endif/g, '').replace(/\/\/.*/g, '');

const problems: string[] = [];

// The enum, in order.
const enumBody = /enum class GameCmd\s*\{([\s\S]*?)\};/.exec(release(header))?.[1];
const names = (enumBody ?? '')
  .split(',')
  .map((name) => name.trim())
  .filter(Boolean);
if (names.length < 40) throw new Error('could not read GameCmd from game_commands.hpp');
if (names.join() !== GAME_CMDS.join())
  problems.push(`GAME_CMDS differs from GameCmd:\n  ${names.join()}\n  ${GAME_CMDS.join()}`);

for (const name of names) {
  if (name === 'undefined' || name === 'none') continue;
  if (!COMMANDS.some((command) => command.cmd === name)) problems.push(`no button for GameCmd::${name}`);
}

/** "SDLK_KP_6", "'w'" → the key code. */
function keyCode(name: string): number {
  if (name.startsWith("'")) return name.charCodeAt(1);
  const code = (SDLK as Record<string, number>)[name.slice('SDLK_'.length)];
  if (code === undefined) throw new Error(`unknown key ${name}`);
  return code;
}

const label = (code: number, mod: string) =>
  `${mod ? `${mod} ` : ''}${Object.entries(SDLK).find(([, value]) => value === code)?.[0] ?? String.fromCharCode(code)}`;

/** One of upstream's switches: "key/modifier" → command. */
function bindings(name: string): Map<string, string> {
  const start = source.indexOf(`static GameCmd ${name}(`);
  const body = release(source.slice(start, source.indexOf('\n}', start)));
  const bound = new Map<string, string>();
  const switchBody = body.slice(body.indexOf('switch (input.key)'));
  let keys: string[] = [];
  let modifier = '';
  const token =
    /case ('(?:.)'|SDLK_\w+):|(is_shift_held|is_ctrl_held)|(\belse \{)|return GameCmd::(\w+);|(\bbreak;)/g;
  let fresh = true;
  for (const [, key, held, other, command, end] of switchBody.matchAll(token)) {
    if (key) {
      if (!fresh) keys = [];
      keys.push(key);
      modifier = '';
      fresh = true;
    } else if (held) {
      modifier = held === 'is_shift_held' ? 'shift' : 'ctrl';
    } else if (other) {
      modifier = '';
    } else if (command) {
      for (const each of keys) bound.set(`${keyCode(each)}/${modifier}`, command);
      fresh = false;
    } else if (end) {
      fresh = false;
      keys = [];
    }
  }
  return bound;
}

const standard = bindings('to_cmd_default');
if (standard.size < 50) throw new Error(`read only ${standard.size} keys from to_cmd_default`);

// The site's keys against the game's, both ways.
const claimed = new Map<string, string>();
for (const command of COMMANDS) {
  if (!command.cmd) continue;
  if (command.keys.length === 0) problems.push(`${command.id} has no key`);
  for (const spec of command.keys)
    claimed.set(`${spec.key}/${spec.shift ? 'shift' : spec.ctrl ? 'ctrl' : ''}`, command.cmd);
}
for (const [key, command] of standard) {
  const [code, mod] = key.split('/') as [string, string];
  if (claimed.get(key) !== command)
    problems.push(
      `${label(Number(code), mod)} is ${command} in the game, ${claimed.get(key) ?? 'nothing'} here`,
    );
}
for (const [key, command] of claimed) {
  const [code, mod] = key.split('/') as [string, string];
  if (!standard.has(key)) problems.push(`${label(Number(code), mod)} (${command}) is not a key of the game`);
}

// A keyboard gives each of them.
const DOM: Record<string, string> = {
  RIGHT: 'ArrowRight',
  LEFT: 'ArrowLeft',
  UP: 'ArrowUp',
  DOWN: 'ArrowDown',
  TAB: 'Tab',
  ESCAPE: 'Escape',
  F1: 'F1',
};
let typed = 0;
for (const key of standard.keys()) {
  const [code, mod] = key.split('/') as [string, string];
  const name = Object.entries(SDLK).find(([, value]) => value === Number(code))?.[0];
  const pad = /^KP_(\d)$/.exec(name ?? '')?.[1];
  const domKey = pad ?? (name ? DOM[name] : undefined) ?? String.fromCharCode(Number(code));
  const event = keyToEvent({
    type: 'key',
    key: domKey,
    code: pad ? `Numpad${pad}` : '',
    modifiers: { shift: mod === 'shift', ctrl: mod === 'ctrl', alt: false, meta: false },
  });
  const mods = mod === 'shift' ? MOD.shift : mod === 'ctrl' ? MOD.ctrl : 0;
  if (!event || event[0] !== EVENT.key || event[1] !== Number(code) || event[2] !== mods)
    problems.push(`the keyboard does not send ${label(Number(code), mod)}`);
  typed++;
}

// The vi mode's own keys, which the hint next to a button does not show.
const vi = bindings('to_cmd_vi');
if (vi.size !== 16) problems.push(`the vi mode has ${vi.size} keys of its own, expected 16`);

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(
  `Every one of the game's ${names.length - 2} commands can be reached, and the keyboard sends all ${typed} keys.`,
);
