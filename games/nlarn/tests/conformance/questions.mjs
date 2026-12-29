// SPDX-License-Identifier: GPL-3.0-or-later
//
// node questions.mjs <source>: looks in the game's source for places where it
// waits for the player that port/ask.c would not know. A new version of the game
// can add some; then ask.c has to learn them.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node questions.mjs <source>');
  process.exit(2);
}
const read = (file) =>
  readFileSync(path.join(root, file), 'utf8')
    .replace(/\/\*[^]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ''))
    .replace(/\/\/.*$/gm, '');
const problems = [];

// Which functions of display.c take keys or clicks.
const TAKES = /\b(?:wgetch|display_getch|display_scroll_getch)\(/g;
const KNOWN = {
  // with one of the port's in front of each
  display_inventory: 1,
  display_get_count: 1,
  display_get_direction: 1,
  display_get_new_position: 1,
  display_show_message: 1,
  display_config_autopickup: 1,
  display_menu_at: 1,
  // what those and the others are made of
  display_list_select: 1, // spells, monsters
  display_read_text_key: 2, // words, the search in the messages
  display_window_drag: 1, // a click on a window's frame
  display_getch: 2,
  display_scroll_getch: 2,
};
const found = {};
const display = read('src/display.c');
for (const [, name, body] of display.matchAll(/^[a-z][\w *]*?\b(\w+)\([^;{}]*\)\s*\n?\{\n([^]*?)^\}/gm)) {
  const times = [...body.matchAll(TAKES)].length;
  if (times) found[name] = times;
}
for (const name of new Set([...Object.keys(found), ...Object.keys(KNOWN)]))
  if (found[name] !== KNOWN[name])
    problems.push(`display.c: ${name}() takes keys ${found[name] ?? 0} times, known are ${KNOWN[name] ?? 0}`);

// Everywhere else only the main loop does: a command, and the direction after / or g.
for (const file of readdirSync(path.join(root, 'src')).filter(
  (name) => name.endsWith('.c') && name !== 'display.c',
)) {
  const times = [...read(`src/${file}`).matchAll(TAKES)].length;
  if (times !== (file === 'nlarn.c' ? 2 : 0)) problems.push(`${file} takes keys itself, ${times} times`);
}

// Every way to ask that display.h offers has one of the port's in front of it.
const wrapped = new Set(
  /NLARN_WRAPPED=\(([^)]*)\)/
    .exec(readFileSync(new URL('../../scripts/sources.sh', import.meta.url), 'utf8'))[1]
    .trim()
    .split(/\s+/),
);
const QUIET = new Set(
  'display_init display_shutdown display_draw display_paint_screen display_paint_glyph display_animate_glyph display_nap display_getch display_inv_callbacks_clean display_popup display_get_mouse_position display_flash_monsters display_set_pending_target display_window_move display_window_destroy display_windows_hide display_windows_show display_windows_destroy_all display_available display_toggle_fullscreen display_change_font'.split(
    ' ',
  ),
);
const offered = [...read('inc/display.h').matchAll(/^[a-z][\w ]*[ *](display_\w+)\(/gm)].map(
  ([, name]) => name,
);
for (const name of offered)
  if (!wrapped.has(name) && !QUIET.has(name)) problems.push(`display.h: what is ${name}()?`);

console.log(
  problems.length
    ? `FAILED questions:\n  ${problems.join('\n  ')}`
    : `ok every question is known to the port (${offered.length} functions of display.h)`,
);
process.exit(problems.length ? 1 : 0);
