// Upstream drift check: the port copies a few values from Brogue's source and
// relies on some of its on-screen strings. When a new upstream version changes
// any of them, this fails with a list of exactly what to re-review, instead of
// the port quietly misbehaving.
// Usage: node --experimental-strip-types upstream-drift.ts <upstream-src-dir>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  COLS,
  MESSAGE_LINES,
  ROWS,
  SAVE_VERSIONS,
  SHEET,
  STAT_BAR_WIDTH,
  TILE_PROCESSING,
} from '../../adapter/constants.ts';
import { COUNTED_EFFECTS, GOOD_EFFECTS, KNOWN_CONFIRMATIONS } from '../../adapter/screens.ts';

const src = process.argv[2]!;
const read = (path: string) => readFileSync(join(src, path), 'utf8');
const here = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const problems: string[] = [];
const check = (ok: boolean, message: string) => {
  if (!ok) problems.push(message);
};

// 1. Screen geometry and nutrition thresholds (adapter/constants.ts, adapter/state.ts).
const rogueH = read('src/brogue/Rogue.h');
const define = (name: string) =>
  new RegExp(`#define\\s+${name}\\s+(.+?)\\s*(//.*)?$`, 'm').exec(rogueH)?.[1]?.trim();
check(define('COLS') === String(COLS), `COLS changed to ${define('COLS')} (constants.ts has ${COLS})`);
check(
  define('MESSAGE_LINES') === String(MESSAGE_LINES),
  `MESSAGE_LINES changed (constants.ts has ${MESSAGE_LINES})`,
);
check(
  define('STAT_BAR_WIDTH') === String(STAT_BAR_WIDTH),
  `STAT_BAR_WIDTH changed (constants.ts has ${STAT_BAR_WIDTH})`,
);
check(
  /\(31 \+ MESSAGE_LINES\)/.test(define('ROWS') ?? '') && ROWS === 34,
  `ROWS changed to ${define('ROWS')}`,
);
for (const [variant, file, name] of [
  ['CE', 'src/brogue/Rogue.h', 'BROGUE'],
  ['RB', 'src/variants/GlobalsRapidBrogue.c', 'RAPID_BROGUE'],
  ['BB', 'src/variants/GlobalsBulletBrogue.c', 'BULLET_BROGUE'],
] as const) {
  const part = (which: string) => new RegExp(`#define ${name}_${which} (\\d+)`).exec(read(file))?.[1];
  const found = `${part('MAJOR')}.${part('MINOR')}`;
  check(
    found === SAVE_VERSIONS[variant],
    `${variant} is ${found}, constants.ts SAVE_VERSIONS has ${SAVE_VERSIONS[variant]}: older saves do not open`,
  );
}
check(define('STOMACH_SIZE') === '2150', 'STOMACH_SIZE changed: review hungerLabel() in adapter/state.ts');
check(
  define('HUNGER_THRESHOLD') === '(STOMACH_SIZE - 1800)',
  'HUNGER_THRESHOLD changed: review hungerLabel()',
);
check(define('WEAK_THRESHOLD') === '150', 'WEAK_THRESHOLD changed: review hungerLabel()');
check(define('FAINT_THRESHOLD') === '50', 'FAINT_THRESHOLD changed: review hungerLabel()');

// 2. Tile sheet geometry and fit rules (copied from src/platform/tiles.c).
const tilesC = read('src/platform/tiles.c');
for (const [name, value] of [
  ['PNG_WIDTH', SHEET.width],
  ['PNG_HEIGHT', SHEET.height],
  ['TILE_WIDTH', SHEET.tileWidth],
  ['TILE_HEIGHT', SHEET.tileHeight],
  ['TILE_ROWS', SHEET.rows],
  ['TILE_COLS', SHEET.cols],
] as const) {
  const found = new RegExp(`#define\\s+${name}\\s+(\\d+)`).exec(tilesC)?.[1];
  check(found === String(value), `tiles.c ${name} is ${found}, constants.ts SHEET has ${value}`);
}
const processing = /TileProcessing\[TILE_ROWS\]\[TILE_COLS\+1\] = \{([\s\S]*?)\};/.exec(tilesC)?.[1];
const upstreamRows = [...(processing ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1]);
check(
  JSON.stringify(upstreamRows) === JSON.stringify(TILE_PROCESSING),
  'tiles.c TileProcessing table changed: update TILE_PROCESSING in constants.ts',
);

// 3. Code copied from sdl2-platform.c into port/rogue-archive-platform.c.
const normalize = (code: string) =>
  code
    .replace(/\/\/.*$/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
const body = (code: string, signature: RegExp) => {
  const start = code.search(signature);
  if (start < 0) return null;
  let depth = 0;
  for (let i = code.indexOf('{', start); i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}' && --depth === 0) return normalize(code.slice(code.indexOf('{', start), i + 1));
  }
  return null;
};
const sdl = read('src/platform/sdl2-platform.c');
const ours = here('../../port/rogue-archive-platform.c');
const sig = /static int fontIndex\(enum displayGlyph glyph\)/;
check(
  body(sdl, sig) !== null && body(sdl, sig) === body(ours, sig),
  'sdl2-platform.c fontIndex() changed: re-copy it into port/rogue-archive-platform.c',
);

// 4. The platform interface we implement.
const platformH = read('src/platform/platform.h');
const consoleStruct = /struct brogueConsole \{([\s\S]*?)\n\};/.exec(platformH)?.[1] ?? '';
const members = [...consoleStruct.matchAll(/\(\*(\w+)\)/g)].map((m) => m[1]);
const expected = [
  'gameLoop',
  'pauseForMilliseconds',
  'nextKeyOrMouseEvent',
  'plotChar',
  'remap',
  'modifierHeld',
  'notifyEvent',
  'takeScreenshot',
  'setGraphicsMode',
];
check(
  JSON.stringify(members) === JSON.stringify(expected),
  `struct brogueConsole members changed: ${members.join(', ')}`,
);
const mainC = read('src/platform/main.c');
check(
  /#elif BROGUE_WEB\s+currentConsole = webConsole;/.test(mainC),
  'main.c no longer selects webConsole under BROGUE_WEB: review the console selection in scripts/build.sh',
);

// The functions the port wraps at link time (build.sh WRAPPED): each __real_f() declared in
// port/*.c must have the signature upstream declares, or the wrapper would call it wrongly.
const headers = ['Rogue.h', 'GlobalsBase.h'].map((file) => read(`src/brogue/${file}`)).join('\n');
const signatures = (code: string, prefix: string) =>
  new Map(
    [
      ...code.matchAll(
        new RegExp(`^\\s*(?!return )([a-z][\\w ]*?[ *]+)${prefix}(\\w+)\\(([^;{]*)\\);`, 'gm'),
      ),
    ].map((m) => [
      m[2]!,
      normalize(`${m[1]!}(${m[3]!})`)
        .replace(/\( /g, '(')
        .replace(/ ?\* ?/g, ' *'),
    ]),
  );
const upstreamSignatures = signatures(headers, '');
const wrapped = signatures(
  ['save', 'screens'].map((f) => here(`../../port/rogue-archive-${f}.c`)).join('\n'),
  '__real_',
);
const buildSh = here('../../scripts/build.sh');
const linked = /WRAPPED=\(([\s\S]*?)\)/.exec(buildSh)?.[1]?.split(/\s+/).filter(Boolean) ?? [];
check(
  JSON.stringify([...wrapped.keys()].sort()) === JSON.stringify([...linked].sort()),
  `build.sh wraps ${linked.join(' ')}, the port declares ${[...wrapped.keys()].join(' ')}`,
);
for (const [name, signature] of wrapped)
  check(
    upstreamSignatures.get(name) === signature,
    `${name}() is wrapped as "${signature}" but upstream declares "${upstreamSignatures.get(name)}"`,
  );

// 5. The message archive read for the message log (port + adapter/messages.ts, worker.ts).
check(
  define('COLOR_ESCAPE') === '25' && define('COLOR_VALUE_INTERCEPT') === '25',
  'Message color escape encoding changed: review adapter/messages.ts',
);
check(define('MAX_MESSAGE_REPEATS') === '100', 'MAX_MESSAGE_REPEATS changed: review adapter/messages.ts');
check(/FOLDABLE\s*=\s*Fl\(2\)/.test(rogueH), 'FOLDABLE flag changed: review FOLDABLE in adapter/worker.ts');
check(
  /typedef struct archivedMessage \{\s*char message\[COLS\*2\];\s*unsigned char count;[^}]*unsigned long turn;[^}]*unsigned long flags;[^}]*\} archivedMessage;/.test(
    rogueH,
  ),
  'struct archivedMessage changed: review reportMessageArchive() in the port and raMessageArchive in the worker',
);
check(
  /extern archivedMessage messageArchive\[MESSAGE_ARCHIVE_ENTRIES\];/.test(read('src/brogue/GlobalsBase.h')),
  'messageArchive is no longer a global: the message log cannot read it',
);

// 6. Texts the controls and dialogs go by. What Brogue waits for comes from its own functions
// (rogue-archive-screens.c); these name answers, prompts and effects (adapter/screens.ts, state.ts, hud.ts).
const allSource = [
  'IO',
  'Items',
  'Movement',
  'Time',
  'Recordings',
  'RogueMain',
  'MainMenu',
  'Wizard',
  'Monsters',
]
  .map((file) => read(`src/brogue/${file}.c`))
  .join('\n');
const strings = [...allSource.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)].map((m) => m[1]!.replace(/\\"/g, '"'));
// Every question asked with a fixed text has its own answers, and none is left that Brogue no longer asks.
for (const [, asked] of allSource.matchAll(/\bconfirm\("([^"]*)"/g))
  check(
    KNOWN_CONFIRMATIONS.some((pattern) => pattern.test(asked!)),
    `New question "${asked}": add its answers to CONFIRMATIONS in adapter/screens.ts`,
  );
for (const pattern of KNOWN_CONFIRMATIONS)
  check(
    strings.some((text) => pattern.test(text)),
    `No question matches ${pattern} any more: review CONFIRMATIONS in adapter/screens.ts`,
  );
for (const prompt of [
  'Save recording as',
  'Save game as',
  'Generate dungeon with seed',
  'Go to turn',
  'inscribe: ',
  'call them',
])
  check(
    strings.some((text) => text.startsWith(prompt)),
    `The prompt "${prompt}..." changed: review typing() in adapter/screens.ts`,
  );
check(allSource.includes('--MORE--'), 'The "--MORE--" text changed: review withoutMore() in adapter/hud.ts');
check(
  /where\? \(<hjklyubn>, mouse, or <tab>\)/.test(allSource) &&
    /"Throw %s %s where\? /.test(allSource) &&
    allSource.includes('"Zapping your %s:"'),
  'The throw or zap prompt changed: review readAim() in adapter/state.ts (the targeting dock label)',
);
const effects =
  /statusEffectCatalog\[[^\]]*\] = \{([\s\S]*?)\n\};/.exec(read('src/brogue/Globals.c'))?.[1] ?? '';
for (const name of [...GOOD_EFFECTS, ...COUNTED_EFFECTS])
  check(effects.includes(`"${name}"`), `Status effect "${name}" is gone: review adapter/screens.ts`);

if (problems.length) {
  console.error('Upstream changed things the port depends on. Review each before updating the pin:');
  for (const problem of problems) console.error(`✗ ${problem}`);
  process.exit(1);
}
console.log(
  '✓ upstream drift: geometry, tile rules, copied code, platform interface and prompt strings unchanged',
);
