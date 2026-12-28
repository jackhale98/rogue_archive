// SPDX-License-Identifier: CC-BY-SA-3.0
// Upstream drift check: the port reuses upstream's web build and observes the
// game through a few functions it wraps at link time. If upstream changes any
// of the pieces below, this names what to re-review before the fingerprints
// are updated (run with --print to see the new ones).
// Usage: node --experimental-strip-types upstream-drift.ts <upstream-checkout> [--print]
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2]!;
const print = process.argv.includes('--print');

/** The text from the first line matching `start` to the first line after it matching `end` (inclusive). */
function between(file: string, start: RegExp, end: RegExp): string | null {
  const lines = readFileSync(join(root, file), 'utf8').split('\n');
  const from = lines.findIndex((line) => start.test(line));
  if (from < 0) return null;
  for (let i = from + 1; i < lines.length; i++)
    if (end.test(lines[i]!)) return lines.slice(from, i + 1).join('\n');
  return null;
}

/** Every line matching `pattern`, in order. */
function lines(file: string, pattern: RegExp): string | null {
  const found = readFileSync(join(root, file), 'utf8')
    .split('\n')
    .filter((line) => pattern.test(line));
  return found.length ? found.join('\n') : null;
}

interface Watched {
  name: string;
  text: () => string | null;
  why: string;
  sha256: string;
}

const WATCHED: Watched[] = [
  {
    name: 'Makefile: the emscripten block',
    text: () => between('Makefile', /^# Emscripten$/, /^endif$/),
    why: "compile and link flags the port keeps (scripts/build.sh's link additions override some -s settings; LZ4 must stay for the data package)",
    sha256: 'd17a267692d063e4087402cc9ca5f0bff6575f3d0c320dffd56ba3acf8243a1c',
  },
  {
    name: 'build-scripts/build-emscripten.sh: the make command',
    text: () => lines('build-scripts/build-emscripten.sh', /^make /),
    why: 'scripts/build.sh MAKE_VARS repeats these variables',
    sha256: '514ff890eddbb36c7c716c3526fee8ecc7f1b482b7a685031434d97cc5c4b1c2',
  },
  {
    name: 'build-scripts/prepare-web.sh',
    text: () => readFileSync(join(root, 'build-scripts/prepare-web.sh'), 'utf8'),
    why: 'scripts/build.sh assembles the data package the same way (directories, obsolete mods, MA)',
    sha256: 'de0e8f7fabd55a44ceaf35b82d55aa8b4f0457521d1b02c91d59708ea5d49356',
  },
  {
    name: 'main.cpp: mount_idbfs',
    text: () => between('src/main.cpp', /EM_ASYNC_JS\( void, mount_idbfs/, /^\} \);$/),
    why: 'the user directory the adapter syncs, exports and imports (adapter/index.ts HOME), window.setFsNeedsSync',
    sha256: '45be43446a50ed96f3e40155a3a8a0426c969d4999c98d710cad705a65af1dfb',
  },
  {
    name: 'window.game_unsaved',
    text: () => [lines('src/do_turn.cpp', /game_unsaved/), lines('src/game.cpp', /game_unsaved/)].join('\n'),
    why: 'adapter/index.ts exitPrompt offers Save and leave while it is true',
    sha256: '7dd205efbd3c5b12927193f9ae3e749e8a549c844160afed1ab13b429050d138',
  },
  {
    name: 'game::quicksave',
    text: () => between('src/game.cpp', /^void game::quicksave\(\)/, /^\}/),
    why: 'port/rogue-archive-web.cpp save_now calls it, and game::save where it does nothing (no moves since the last save)',
    sha256: 'ea348e6bdfb23c2b27b153c3e92b9852b4db5fe3c66edc40bfdf2602241469c0',
  },
  {
    name: 'debug_error_prompt and realDebugmsg',
    text: () =>
      [
        between('src/debug.cpp', /^ {4}for\( bool stop = false; !stop; \) \{/, /^ {4}\}/),
        lines('src/debug.h', /^void realDebugmsg\(|^void replay_buffered_debugmsg_prompts/),
      ].join('\n'),
    why: "the error report's keys (adapter/input.ts ra:continue, ra:ignore-report) and the wrappers that say it is up",
    sha256: '52c6ced02aa229afcaa3f07696098566e21d461a49b263d3a19ef65a29e339f1',
  },
  {
    name: 'input_context: handle_input and category',
    text: () =>
      [
        lines('src/input_context.h', /const std::string &handle_input\(/),
        lines('src/input_context.h', /std::string category; \/\/ The input category/),
      ].join('\n'),
    why: 'wrapped at link time (scripts/build.sh WRAPPED, port/rogue-archive-web.cpp); the category is read for the context',
    sha256: '63a2a19e10efaba53878371d2395d24efd48ba4d4cf754a58680380e41940704',
  },
  {
    name: 'input_manager::get_input_event',
    text: () => lines('src/input.h', /input_event get_input_event\(/),
    why: 'wrapped at link time (raw waits)',
    sha256: '3aecb44f4e638a03f06f67c86d7f5dd2f3de5bd19d88dadb00d1802d9ea479da',
  },
  {
    name: 'cata_cursesport: WINDOW and curses_drawwindow',
    text: () => between('src/cursesport.h', /^struct WINDOW \{/, /^void curses_drawwindow/),
    why: 'wrapped at link time; the window cells are copied into the screen text',
    sha256: '3234084a151696ffee4b757d90f469e839ddd98b3ce3f921ef875387cc9f7e70',
  },
  {
    name: 'do_turn and main_menu::opening_screen',
    text: () =>
      [
        lines('src/do_turn.h', /^bool do_turn\(\);/),
        lines('src/main_menu.h', /bool opening_screen\(\);/),
        between('src/main_menu.cpp', /^enum class main_menu_opts/, /^};$/),
        lines(
          'src/main_menu.h',
          /^\s*(?:input_context ctxt;|int (?:sel1|sel2|sub_opt_off) =|std::vector<std::string> v(?:Menu|NewGameSub|SettingsSub)Items;|std::vector<std::string> vNewGameHints;)/,
        ),
        lines('src/main_menu.cpp', /world_tab\( sel2 > 0|load_character_tab\( world_generator/),
      ].join('\n'),
    why: 'wrapped at link time (in a game / at the main menu); rogue-archive-ui.cpp write_title reads the main menu and sets its cursor',
    sha256: '1be863c75fea7c74c819a59e544a95ff5f5c0c129bf0f511d2e0a512cfa62024',
  },
  {
    name: 'the aiming panel',
    text: () =>
      [
        lines('src/cursesdef.h', /^window newwin\(/),
        between('src/ranged.cpp', /^void target_ui::init_window_and_input\(\)/, /^\s*ctxt = input_context/),
      ].join('\n'),
    why: 'newwin is wrapped at link time: where the page shows the map without the sidebar the panel (55 or 34 columns wide) keeps to the sidebar’s columns; adapter/view.ts aimingText reads it',
    sha256: '6e39b7300669211fcb45c3ed767fafe393a92efd15570079f57aa7f9a7be0651',
  },
  {
    name: 'the note while time passes',
    text: () =>
      [
        between(
          'src/do_turn.cpp',
          /^ {4}bool wait_redraw = false;/,
          /first_redraw_since_waiting_started = true;/,
        ),
        between(
          'src/popup.cpp',
          /^std::string query_popup::wait_text\( const std::string &text, const/,
          /^\}$/,
        ),
        lines('src/popup.cpp', /^class query_popup_impl/),
        lines('src/popup.h', /^ {8}std::string text;/),
        between('src/popup.h', /^class static_popup/, /^\};$/),
        between('src/cata_imgui.h', /^class window$/, /^ {8}std::string id;/),
        lines('src/third-party/imgui/imgui.h', /^ {4}IMGUI_API bool {10}Begin\(/),
      ].join('\n'),
    why: 'port/rogue-archive-ui.cpp ra_wait takes its text apart (the turning bar, the line "to interrupt") and knows its window by its id; ImGui::Begin is wrapped at link time to draw it off a phone\'s screen',
    sha256: '8b8944aab7cc10961e7cd266980232552003a260173b2c7dc7d06de103a740d2',
  },
  {
    name: 'where a screen is',
    text: () =>
      [
        lines('src/sdltiles.h', /^window_dimensions get_window_dimensions\(/),
        between('src/sdltiles.h', /^struct window_dimensions \{/, /^\};$/),
        between('src/sdltiles.cpp', /^static window_dimensions get_window_dimensions\(/, /^\}$/),
        between('src/ui_manager.cpp', /^void ui_adaptor::position\(/, /^\}$/),
      ].join('\n'),
    why: 'get_window_dimensions( pos, size ) is wrapped at link time: upstream takes its null window for an overmap window not made yet, and screens without a size are not redrawn after a resize',
    sha256: 'da300c3d50b8de464c121168a7160bd95ff493b084565840baaa552ed3440379',
  },
  {
    name: 'input_context::keys_bound_to',
    text: () =>
      between('src/input_context.cpp', /^std::vector<input_event> input_context::keys_bound_to\(/, /^\}$/),
    why: 'port/rogue-archive-ui.cpp event_for picks the key it sends for an action from these (all of them, not only the printable ones)',
    sha256: 'c92b777acc893778442a16c44958d96e66e4140e585ff64088e1bbf66aa42985',
  },
  {
    name: 'options: load, and the renderers on offer',
    text: () =>
      [
        lines('src/options.h', /^\s*void load\(\);/),
        lines('src/sdltiles.cpp', /get_options\(\)\.load\(\);/),
        between(
          'src/cata_tiles.cpp',
          /^std::vector<options_manager::id_and_option> cata_tiles::build_renderer_list\(\)/,
          /^}$/,
        ),
        between(
          'src/sdltiles.cpp',
          /bool software_renderer = get_option<std::string>\( "RENDERER" \)/,
          /^#else$/,
        ),
      ].join('\n'),
    why: 'options_manager::load is wrapped at link time to make RENDERER default to opengles2 once (PORTING.md, "Memory"): before the renderer starts, and among the renderers the option offers',
    sha256: 'dbcfc92c69baeb3a7c2f33349574f388cbbe7eadfb9b929e90fd460dc5e4c4f7',
  },
  {
    name: 'Dear ImGui: ImDrawList::AddText and NewFrame',
    text: () =>
      [
        lines('src/third-party/imgui/imgui.h', /IMGUI_API void {2}AddText\((const ImVec2|ImFont)/),
        lines('src/third-party/imgui/imgui.h', /IMGUI_API void {10}NewFrame\(\);/),
      ].join('\n'),
    why: 'wrapped at link time (the text of ImGui windows); the mangled names in scripts/build.sh follow these signatures',
    sha256: '2e23eaa1f678836de8c05f9806bf0234b7f1ff671776e194f52239eeee9fe933',
  },
  {
    name: 'the wait for input and the save in the background',
    text: () =>
      [
        between(
          'src/sdltiles.cpp',
          /^input_event input_manager::get_input_event\( const keyboard_mode/,
          /^\}$/,
        ),
        between('src/sdltiles.cpp', /case SDL_WINDOWEVENT_FOCUS_LOST:/, /break;/),
        between(
          'src/input_context.cpp',
          /^const std::string &input_context::handle_input\( const int timeout \)/,
          /^\}$/,
        ),
      ].join('\n'),
    why: "port/rogue-archive-web.cpp ends a wait with a text event for the page's answer, and saves under the conditions of upstream's Android build; port/library-page.js replaces the sleep",
    sha256: '209a0144888947f64e6a0c734649003b9ed367c93f1cdc5fc78dedd2477c7a51',
  },
  {
    name: 'inventory_ui: inventory_input',
    text: () => between('src/inventory_ui.cpp', /^struct inventory_input \{/, /^\};$/),
    why: 'port/rogue-archive-ui.cpp repeats this struct (it is private to the file)',
    sha256: 'b0d1ec4a9f9aa7f18e04bf847fa86ee0bf796e05464c36e3cc8910d8cfd1a780',
  },
  {
    name: 'menus, questions and texts: the functions that show them',
    text: () =>
      [
        lines('src/uilist.h', /^ {8}\S.* query\(/),
        between('src/uilist.h', /^struct uilist_entry \{/, /^\};$/),
        lines('src/popup.h', /^ {8}\S.* query_once\(/),
        lines('src/string_input_popup.h', /^ {8}\S.* query(_string)?\(/),
        lines('src/input_popup.h', /^ {8}\S+ query\(/),
        lines('src/inventory_ui.h', /inventory_input get_input\(/),
        between('src/game.h', /inventory_item_menu\(/, /\);/),
        between('src/output.h', /draw_item_info\( const std::function/, /\);/),
        between('src/output.h', /scrollable_text\( const std::function/, /\);/),
      ].join('\n'),
    why: "wrapped at link time (scripts/build.sh WRAPPED) to know what is on the screen; port/rogue-archive-ui.cpp then reads these classes' members",
    sha256: '8612ece4469b0252068673273d63c6e22f2c282452fc56a9b48e1ee66339e1fc',
  },
  {
    name: 'sidebar widths',
    text: () =>
      between(
        'src/panels.cpp',
        /^int panel_manager::get_width_right\(\) const/,
        /^int panel_manager::get_width_left/,
      ),
    why: "adapter/view.ts shows a phone the columns beside the sidebar (ra_state's sidebar)",
    sha256: 'ac5809cf3b37a9a42a7c3dcececd8d3dbbd3fccca587d70c9a45fdb7bceabe53',
  },
  {
    name: 'keybindings.json',
    text: () => readFileSync(join(root, 'data/raw/keybindings.json'), 'utf8'),
    why: 'adapter/input.ts commands and their keys; UI-INVENTORY.md',
    sha256: '5b55b23960b42f52249398254a7557303a0987ce6a7f5a23f0f39ef1e00be3b3',
  },
];

const problems: string[] = [];
for (const watched of WATCHED) {
  const text = watched.text();
  if (!text) {
    problems.push(`${watched.name}: not found — ${watched.why}`);
    continue;
  }
  const sha256 = createHash('sha256').update(text).digest('hex');
  if (print) console.log(`${watched.name}: ${sha256}`);
  else if (sha256 !== watched.sha256) problems.push(`${watched.name} changed — re-review: ${watched.why}`);
}

if (print) process.exit(0);
if (problems.length > 0) {
  console.error(`Cataclysm: DDA upstream drift: ${problems.length} change(s)`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(`Cataclysm: DDA upstream drift: ${WATCHED.length} watched pieces unchanged`);
