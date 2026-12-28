// SPDX-License-Identifier: GPL-2.0-or-later
// Source-driven command check: every command the touch dock, the thumb pad
// and the command palette send must be bound, in HyperRogue's source, to the
// action it claims, and so must the keys the sheets send (adapter/sheets.ts).
// Reads the pinned upstream checkout.
// Usage: node --experimental-strip-types key-coverage.ts <upstream-checkout>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HYPER_COMMANDS } from '../../adapter/input.ts';

const root = process.argv[2]!;
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const control = read('control.cpp');

/** For each command: a pattern its binding must match, in control.cpp unless a file is named. */
const EXPECTED: Record<string, RegExp | [file: string, pattern: RegExp]> = {
  // keys_vi = {'l','n','j','b','h','y','k','u'} (directions 0..7), used by handle_movement.
  'move-e': /keys_vi = \{\{'l',/,
  'move-se': /keys_vi = \{\{'l', 'n',/,
  'move-s': /keys_vi = \{\{'l', 'n', 'j',/,
  'move-sw': /keys_vi = \{\{'l', 'n', 'j', 'b',/,
  'move-w': /keys_vi = \{\{'l', 'n', 'j', 'b', 'h',/,
  'move-nw': /keys_vi = \{\{'l', 'n', 'j', 'b', 'h', 'y',/,
  'move-n': /keys_vi = \{\{'l', 'n', 'j', 'b', 'h', 'y', 'k',/,
  'move-ne': /keys_vi = \{\{'l', 'n', 'j', 'b', 'h', 'y', 'k', 'u'\}\}/,
  wait: /sym == '\.' \|\| sym == 's'\) movepcto\(-1, 1\)/,
  drop: /sym == 'g'[^\n]*\n\s*movepcto\(MD_DROP/,
  target: /sym == 't'[^\n]*\n[\s\S]{0,400}targetRangedOrb\(target, roKeyboard\)/,
  'fire-mode': /sym == 'f'[^\n]*\) bow::switch_fire_mode\(\)/,
  context: /uni == 'o' && DEFAULTNOR\(sym\)\) get_o_key\(\)\.second\(\)/,
  inventory: /uni == 'i' && DEFAULTNOR\(sym\) && inv::on[^\n]*\n\s*pushScreen\(inv::show\)/,
  mark: /uni == 'm' && canmove[^\n]*\n\s*mine::performMarkCommand\(mouseover\)/,
  // Tap modes: upstream's touch modes, which ra_set_touch_mode sets (a click
  // in "ranged" mode forces a ranged orb, as Shift+click; in "info" mode it
  // shows help, as right-click), and Mark, which presses m on the tapped cell.
  'aim-mode':
    /enum class tmode \{ move, info, drag, fire, ranged \}[\s\S]*touchmode == tmode::ranged\) \{[^\n]*\n[^\n]*\n\s*targetRangedOrb\(mouseover, roMouseForce\)/,
  'inspect-mode': /enum class tmode \{ move, info[\s\S]*touchmode == tmode::info\)\s*\n\s*gotoHelp\(help\)/,
  'mark-mode': /uni == 'm' && canmove[^\n]*\n\s*mine::performMarkCommand\(mouseover\)/,
  recenter: /\(sym == SDLK_F3 \|\| sym == ' '\) && DEFAULTNOR\(sym\)/,
  'rotate-left': /sym == SDLK_PAGEUP\) full_rotate_view/,
  'rotate-right': /sym == SDLK_PAGEDOWN\) full_rotate_view/,
  mission: /sym == SDLK_ESCAPE[^\n]*\n[\s\S]{0,200}showMissionScreen/,
  menu: /sym == 'v'[^\n]*DEFAULTNOR\(sym\)\)/,
  help: /sym == SDLK_F1\) gotoHelp\(help\)/,
  'new-game': /sym == SDLK_F5\)[\s\S]{0,300}restart_game\(\)/,
  // The quest screen's F9 (after Esc on the map, or once caught).
  'load-checkpoint': [
    'quit.cpp',
    /sym == SDLK_F9\) \{\s*if\(casual && savecount\) \{\s*stop_game\(\);\s*load_last_save\(\)/,
  ],
  // The guided tour (tour.cpp handleKeyTour, called for every key: hooks_handleKey).
  'tour-next': ['tour.cpp', /sym == SDLK_PAGEDOWN[^\n]*return next_slide\(\)/],
  'tour-previous': ['tour.cpp', /sym == SDLK_BACKSPACE \|\| sym == SDLK_PAGEUP[\s\S]{0,400}currentslide--/],
  'tour-command': ['tour.cpp', /NUMBERKEY == '5'\) \{\s*presentation\(pmKey\)/],
  'tour-sphere': ['tour.cpp', /case '1':\s*set_geometry\(gSphere\)/],
  'tour-teleport': ['tour.cpp', /NUMBERKEY == '4'\) \{\s*popScreenAll\(\);[\s\S]{0,500}canmove = true/],
  'tour-plane': ['tour.cpp', /case '2':\s*set_geometry\(gEuclid\)/],
};

/** Keys for the game's own screens: what the dock sends while they are drawn, and what the sheets send. */
const SCREENS: { what: string; file: string; pattern: RegExp }[] = [
  {
    what: 'yes and no (y, n) answer a question',
    file: 'dialogs.cpp',
    pattern: /addItem\(XLAT\("YES"\), 'y'\)[\s\S]{0,200}addItem\(XLAT\("NO"\), 'n'\)/,
  },
  {
    what: 'yes and no (y, n) answer a warning on the map',
    file: 'pcmove.cpp',
    pattern: /addItem\(XLAT\("YES"\), 'y'\)[\s\S]{0,300}addItem\(XLAT\("NO"\), 'n'\)/,
  },
  {
    what: 'pages turn with 1 and 2',
    file: 'dialogs.cpp',
    pattern: /uni == '1'\) nlpage = max\(nlpage-1, 1\)[\s\S]{0,60}uni == '2'\) nlpage\+\+/,
  },
  {
    what: 'the scores sort (s), choose a column (t), zoom (z) and scroll',
    file: 'scores.cpp',
    pattern:
      /uni == 't'[^\n]*pushScreen\(showPickScores\)[\s\S]*DKEY == SDLK_UP[^\n]*\n\s*scorefrom -= 5[\s\S]*uni == 'z'[^\n]*scale = 3 - scale[\s\S]*uni == 's'[\s\S]{0,120}scorerev/,
  },
  {
    what: 'a number moves a step with the arrow keys, and ends with Enter or Escape',
    file: 'dialogs.cpp',
    pattern:
      /DKEY == SDLK_RIGHT\)[\s\S]{0,300}shiftmul \* ne\.step\)[\s\S]*DKEY == SDLK_LEFT\)[\s\S]*doexiton\(sym, uni\)\) ne\.popfinal\(\)/,
  },
  {
    what: "a land's or an item's code opens its help in the world overview",
    file: 'menus.cpp',
    pattern: /int udiv = uni \/ 1000;\s*if\(udiv == 1 && umod < landtypes\)[\s\S]{0,120}gotoHelpFor\(l\)/,
  },
  {
    what: "a land's code plays it in pure tactics mode; 0 leaves the mode",
    file: 'yendor.cpp',
    pattern:
      /land_for\.count\(uni\)\) \{\s*eLand ll = landlist\[land_for\.at\(uni\)\][\s\S]{0,400}uni == '0'/,
  },
  {
    what: "an orb's key uses it in Orb Strategy mode; 2 switches to explaining",
    file: 'inventory.cpp',
    pattern: /if\(orbmap\.count\(uni\)\) \{[\s\S]*uni == '2'\) view_help_only = !view_help_only/,
  },
];

/** The shortcut each command must show (the original key). */
const SHORTCUT: Record<string, string> = {
  'move-e': 'l',
  'move-se': 'n',
  'move-s': 'j',
  'move-sw': 'b',
  'move-w': 'h',
  'move-nw': 'y',
  'move-n': 'k',
  'move-ne': 'u',
  wait: '.',
  drop: 'g',
  target: 't',
  'fire-mode': 'f',
  context: 'o',
  inventory: 'i',
  mark: 'm',
  'aim-mode': 'Shift+click',
  'inspect-mode': 'Right-click',
  'mark-mode': 'm',
  recenter: 'Space',
  'rotate-left': 'PgUp',
  'rotate-right': 'PgDn',
  mission: 'Esc',
  menu: 'v',
  help: 'F1',
  'new-game': 'F5',
  'load-checkpoint': 'F9',
  'tour-next': 'PgDn',
  'tour-previous': 'Backspace',
  'tour-command': '5',
  'tour-sphere': '1',
  'tour-plane': '2',
  'tour-teleport': '4',
};

const problems: string[] = [];
let checked = 0;
for (const command of HYPER_COMMANDS) {
  if (command.category === 'Keys') continue;
  const expected = EXPECTED[command.id];
  if (!expected) {
    problems.push(`${command.id}: no expected binding recorded in key-coverage.ts`);
    continue;
  }
  const [file, pattern] = Array.isArray(expected) ? expected : ['control.cpp', expected];
  if (!pattern.test(file === 'control.cpp' ? control : read(file)))
    problems.push(`${command.id}: ${file} no longer matches ${pattern}`);
  if (command.shortcut !== SHORTCUT[command.id])
    problems.push(`${command.id}: shows ${command.shortcut}, upstream's key is ${SHORTCUT[command.id]}`);
  checked++;
}

for (const { what, file, pattern } of SCREENS)
  if (!pattern.test(read(file))) problems.push(`${file} no longer shows that ${what}`);

if (problems.length > 0) {
  console.error(`HyperRogue key coverage: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(
  `HyperRogue key coverage: ${checked} commands bound as claimed, ${SCREENS.length} of its screens' keys too`,
);
