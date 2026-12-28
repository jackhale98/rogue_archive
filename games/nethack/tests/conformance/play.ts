// SPDX-License-Identifier: NGPL
// Plays the built WebAssembly module (dist/nethack.mjs) under Node with the
// port's own window port (adapter/windowport.ts): character creation with
// NetHack's own menus, the map and tty's status lines, moving, the
// inventory, saving with S, and continuing the saved game in a new run at the
// same place. Then what the port adds: quitting character creation starts no
// game, a game whose page was closed is recovered from its checkpoint where it
// was, and every command NetHack offers has a button (adapter/input.ts).
// Usage: node --experimental-strip-types play.ts <dist-dir> [older-dist-dir]
//
// With an older build as well, that one plays the games and saves them, and
// <dist-dir> continues and recovers them: whether an update opens players' saves.
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { NETHACK_COMMANDS } from '../../adapter/input.ts';
import { WindowPort, type NhFrame, type NhInput, type NhModule } from '../../adapter/windowport.ts';

interface Module extends NhModule {
  FS: {
    mkdir(path: string): void;
    readdir(path: string): string[];
    readFile(path: string): Uint8Array;
    writeFile(path: string, data: Uint8Array): void;
    analyzePath(path: string): { exists: boolean };
  };
  ENV: Record<string, string>;
  ccall(name: string, ret: string | null, types: string[], args: unknown[], opts?: object): unknown;
}

const dist = process.argv[2]!;
type Factory = (options: object) => Promise<Module>;
const load = async (dir: string) =>
  ((await import(pathToFileURL(join(dir, 'nethack.mjs')).href)) as { default: Factory }).default;
const factory = await load(dist);
const older = process.argv[3] ? await load(process.argv[3]) : factory;

const rows = (frame: NhFrame) =>
  Array.from({ length: 24 }, (_, y) => {
    let text = '';
    for (let x = 0; x < 80; x++) text += String.fromCharCode(frame.cells[(y * 80 + x) * 2]!);
    return text.trimEnd();
  });

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures++;
}

/**
 * One run of NetHack as `name`: `answer` is asked for a key each time the
 * game waits, given the current screen; it returns a key, or null to stop
 * answering (the run is then left waiting).
 */
async function run(
  name: string,
  files: Record<string, Uint8Array>,
  answer: (frame: NhFrame, screen: string[]) => number | number[] | null,
  build = factory,
) {
  let last: NhFrame | null = null;
  const queue: number[] = [];
  let resolveStop: () => void = () => undefined;
  const stopped = new Promise<void>((resolve) => (resolveStop = resolve));
  const port = new WindowPort({
    nextInput: () =>
      new Promise<NhInput>((resolve) => {
        if (queue.length === 0) {
          const keys = last ? answer(last, rows(last)) : null;
          if (keys !== null) queue.push(...(typeof keys === 'number' ? [keys] : keys));
        }
        const key = queue.shift();
        if (key === undefined) resolveStop();
        // A negative "key" is a click on the hero's cell with that mouse button.
        else if (key < 0)
          resolve({ click: { x: last!.state[6]! - 1, y: last!.state[7]! + 1, button: -key } });
        else resolve({ key });
      }),
    frame: (frame) => (last = { ...frame, cells: frame.cells.slice(), state: frame.state.slice() }),
    message: () => undefined,
    delay: () => Promise.resolve(),
  });
  // The environment is read as the module starts (as adapter/worker.ts sets it).
  const mod = await build({
    noInitialRun: true,
    preRun: [
      (m: Module) => {
        m.ENV.HOME = '/home/nethack';
        m.ENV.NETHACKOPTIONS = '!perm_invent,color';
      },
    ],
    print: () => undefined,
    printErr: () => undefined,
  });
  port.attach(mod);
  (globalThis as Record<string, unknown>).nhWindowCall = (n: string, ...args: unknown[]) =>
    port.call(n, ...args);
  mod.FS.mkdir('/save');
  // The port's configuration file (adapter/worker.ts): the touch layer's mouse buttons.
  mod.FS.mkdir('/home/nethack');
  mod.FS.writeFile(
    '/home/nethack/.nethackrc',
    new TextEncoder().encode('BIND=mouse1:mouseaction\nBIND=mouse2:therecmdmenu\n'),
  );
  // As adapter/worker.ts: level files are named after the character, and recovered.
  const sysconf = new TextDecoder().decode(mod.FS.readFile('/sysconf'));
  mod.FS.writeFile('/sysconf', new TextEncoder().encode(sysconf.replace(/^MAXPLAYERS=.*$/m, '')));
  for (const [path, bytes] of Object.entries(files)) mod.FS.writeFile(path, bytes);
  mod.ccall('shim_graphics_set_callback', null, ['string'], ['nhWindowCall']);
  const args = ['nethack', '-u', name];
  const argv = mod._malloc(4 * (args.length + 1));
  args.forEach((arg, i) => {
    const ptr = mod._malloc(arg.length + 1);
    mod.stringToUTF8(arg, ptr, arg.length + 1);
    mod.setValue(argv + 4 * i, ptr, '*');
  });
  mod.setValue(argv + 4 * args.length, 0, '*');
  const ended = (async () => {
    try {
      await mod.ccall('main', 'number', ['number', 'number'], [args.length, argv], { async: true });
    } catch (error) {
      if ((error as { name?: string }).name !== 'ExitStatus') throw error;
    }
  })();
  await Promise.race([ended, stopped]);
  return { mod, last: () => last, ended };
}

/** Answers character creation as a Valkyrie (dwarf), and the start-up screens. */
function creation(frame: NhFrame, screen: string[]): number | null {
  const title = frame.menu?.title ?? '';
  if (frame.context === 'yn' && /Shall I pick/.test(frame.prompt)) return 'n'.charCodeAt(0);
  if (frame.context === 'menu' && /Pick a role/.test(title)) return 'v'.charCodeAt(0);
  if (frame.context === 'menu' && /Pick a race/.test(title)) return 'd'.charCodeAt(0);
  if (frame.context === 'menu' && /Is this ok/.test(title)) return 'y'.charCodeAt(0);
  if (frame.context === 'menu' && /tutorial/.test(title)) return 'n'.charCodeAt(0);
  if (
    frame.context === 'text' ||
    frame.context === 'more' ||
    (frame.context === 'menu' && frame.menu?.how === 0)
  )
    return 32;
  void screen;
  return null;
}

// 1. A new game, as far as the map.
let step = 0;
let before = { x: 0, y: 0, moves: 0 };
const first = await run(
  'Tester',
  {},
  (frame, screen) => {
    if (step === 0) {
      const key = creation(frame, screen);
      if (key !== null) return key;
      if (frame.context !== 'map') return 27;
      step = 1;
      check(
        screen.slice(1, 22).some((line) => line.includes('@')),
        'the map shows the hero (@)',
      );
      check(
        screen[22]!.startsWith('Tester the Stripling') && /St:\d/.test(screen[22]!),
        'status line 1 (name, St:...)',
      );
      check(
        /^Dlvl:1 .*HP:\d+\(\d+\) Pw:\d+\(\d+\) AC:-?\d+ Xp:1/.test(screen[23]!),
        'status line 2 (Dlvl, HP, Pw, AC, Xp)',
      );
      check(frame.state[0] === 1 && frame.state[5] === 1, 'state: in the game, depth 1');
      check(frame.state[10] === 2, 'state: the hero starts on the up staircase');
      // Search one turn (m: even with a monster next to the hero, as NetHack 5.0 asks).
      return [109, 115];
    }
    if (step === 1) {
      // A message during the turn ("You hear ...") comes first.
      if (frame.context !== 'map') return 32;
      step = 2;
      check((frame.state[8] ?? 0) > 1, 'a turn passes (search)');
      return 'i'.charCodeAt(0);
    }
    if (step === 2) {
      step = 3;
      check(
        frame.context === 'menu' &&
          !!frame.menu?.items.some((item) => /spear|long sword|dagger/.test(item.text)),
        'the inventory menu lists the weapons',
      );
      return 27;
    }
    // NetHack's own menu of what can be done here (#herecmdmenu, the tap on the hero).
    if (step === 3 && frame.context === 'map') {
      step = 31;
      return [...'#herecmdmenu'].map((c) => c.charCodeAt(0)).concat(13);
    }
    if (step === 31) {
      step = 32;
      check(
        frame.context === 'menu' && !!frame.menu?.items.some((item) => /up the stair/i.test(item.text)),
        `#herecmdmenu offers going up the stairs (${frame.menu?.items.map((item) => item.text).join(', ')})`,
      );
      return 27;
    }
    // The configuration file is read: mouse2 (the long press) is #therecmdmenu, not upstream's clicklook.
    if (step === 32 && frame.context === 'map') {
      step = 33;
      return -2;
    }
    if (step === 33) {
      step = 34;
      check(
        frame.context === 'menu' && /What do you want to do/.test(frame.menu?.title ?? ''),
        `~/.nethackrc is read: mouse button 2 on the hero opens its menu (${frame.context} ${frame.menu?.title ?? frame.prompt})`,
      );
      return 27;
    }
    if (step === 34 && frame.context === 'map') {
      step = 4;
      before = { x: frame.state[6]!, y: frame.state[7]!, moves: frame.state[8]! };
      return 'S'.charCodeAt(0);
    }
    if (step === 4) {
      step = 5;
      check(frame.context === 'yn' && /Really save\?/.test(frame.prompt), 'S asks "Really save?"');
      return 'y'.charCodeAt(0);
    }
    // Closing messages.
    return frame.context === 'map' ? null : 32;
  },
  older,
);
await first.ended;
const saved = first.mod.FS.analyzePath('/save/0Tester').exists;
check(saved, 'saving writes save/0Tester');

// 2. The same character again: the saved game continues where it was.
if (saved) {
  const file = first.mod.FS.readFile('/save/0Tester');
  let restored = null as { x: number; y: number; moves: number } | null;
  await run('Tester', { '/save/0Tester': file }, (frame) => {
    if (frame.context === 'map' && frame.state[0] === 1) {
      restored = { x: frame.state[6]!, y: frame.state[7]!, moves: frame.state[8]! };
      return null;
    }
    return frame.context === 'yn' ? 'y'.charCodeAt(0) : 32;
  });
  check(
    !!restored && restored!.x === before.x && restored!.y === before.y && restored!.moves === before.moves,
    `the saved game continues at the same place and turn (${JSON.stringify(before)} → ${JSON.stringify(restored)})`,
  );
}

// 3. Quitting character creation leaves the game (patches/0001), with no character made.
const quit = await run('Quitter', {}, (frame) =>
  frame.context === 'yn' && /Shall I pick/.test(frame.prompt) ? 'q'.charCodeAt(0) : null,
);
check(
  (await Promise.race([quit.ended.then(() => true), new Promise((r) => setTimeout(r, 2000, false))])) ===
    true &&
    quit.last()?.state[0] !== 1 &&
    !quit.mod.FS.readdir('/').some((file) => /Quitter/.test(file)),
  'quitting character creation ends the program without starting a game',
);

// 4. A game stopped without saving: its checkpoint, written while it waited
// for a command, is recovered by the next run (NetHack's own SELF_RECOVER).
let stoppedAt = { x: 0, y: 0, moves: 0 };
let played = false;
const stopped = await run(
  'Closer',
  {},
  (frame, screen) => {
    const key = creation(frame, screen);
    if (key !== null) return key;
    if (frame.context !== 'map') return 27;
    if (!played) {
      played = true;
      return [109, 115];
    }
    stoppedAt = { x: frame.state[6]!, y: frame.state[7]!, moves: frame.state[8]! };
    return null;
  },
  older,
);
check(stopped.mod._ra_checkpoint() === 1, 'the game writes its checkpoint while it waits for a command');
const left: Record<string, Uint8Array> = {};
for (const file of stopped.mod.FS.readdir('/').filter((name) => /^0Closer\.\d+$/.test(name)))
  left[`/${file}`] = stopped.mod.FS.readFile(`/${file}`).slice();
let asked = '';
let recovered = null as typeof stoppedAt | null;
let commands: NhFrame['commands'] = null;
await run('Closer', left, (frame) => {
  if (frame.context === 'yn') {
    asked = frame.prompt;
    return 'r'.charCodeAt(0);
  }
  if (frame.context === 'extcmd') {
    commands = frame.commands;
    return null;
  }
  if (frame.context !== 'map' || frame.state[0] !== 1) return 32;
  recovered = { x: frame.state[6]!, y: frame.state[7]!, moves: frame.state[8]! };
  return '#'.charCodeAt(0);
});
check(/^Old game in progress.*Recover \[r\]/.test(asked), 'the next run offers to recover it');
check(
  JSON.stringify(recovered) === JSON.stringify(stoppedAt),
  `the recovered game continues where it was (${JSON.stringify(stoppedAt)} → ${JSON.stringify(recovered)})`,
);

// 5. Every command NetHack offers (extcmdlist) can be found in the command list.
const PALETTE_KEYS = new Set(
  NETHACK_COMMANDS.map(({ keys }) =>
    keys.length === 1 && keys[0]! < 32 && keys[0] !== 27
      ? `^${String.fromCharCode(keys[0]! + 64)}`
      : String.fromCharCode(...keys).replace('\r', ''),
  ),
);
/**
 * Left out on purpose: `|` moves in the permanent inventory window, which is
 * off here; #toggle works only from a key binding that names its option; `#`
 * and `?` are the list itself.
 */
const WITHOUT_BUTTON = new Set(['perminv', 'toggle', '#', '?']);
const missing = (commands ?? ([] as NonNullable<NhFrame['commands']>)).filter(
  ({ name, key }) => !WITHOUT_BUTTON.has(name) && !PALETTE_KEYS.has(key) && !PALETTE_KEYS.has(`#${name}`),
);
check(
  (commands as NhFrame['commands'])?.length !== undefined && missing.length === 0,
  `every command NetHack offers is in the command list${missing.length ? ` (missing: ${missing.map((c) => `${c.name} ${c.key}`).join(', ')})` : ''}`,
);

if (failures) {
  console.error(`NetHack play check: ${failures} failure(s)`);
  process.exit(1);
}
console.log('NetHack play check: passed');
process.exit(0);
