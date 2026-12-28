// SPDX-License-Identifier: NGPL
/**
 * NetHack's window interface (doc/window.txt) for upstream's shim window port
 * (win/shim/winshim.c): the shim calls one JavaScript function per window
 * operation and waits (Asyncify) for its answer. This module answers them the
 * way NetHack's own tty port does, on an 80×24 screen: the message line on
 * top, the map below it, two status lines at the bottom; menus and text
 * windows drawn over the map (paged, with tty's keys); prompts on the message
 * line.
 *
 * It has no browser or worker dependencies: the worker (adapter/worker.ts)
 * and the Node conformance harness drive it the same way.
 */

/** The parts of the Emscripten module the window port uses. */
export interface NhModule {
  UTF8ToString(ptr: number, maxBytes?: number): string;
  stringToUTF8(text: string, ptr: number, maxBytes: number): void;
  getValue(ptr: number, type: string): number;
  setValue(ptr: number, value: number, type: string): void;
  _malloc(size: number): number;
  _ra_free(ptr: number): void;
  _ra_gi_char(info: number): number;
  _ra_gi_color(info: number): number;
  _ra_gi_tile(info: number): number;
  _ra_gi_flags(info: number): number;
  _ra_gi_glyph(info: number): number;
  _ra_menu_start(window: number): void;
  _ra_menu_keep(window: number, identifier: number): number;
  _ra_menu_selectable(window: number, index: number): number;
  _ra_menu_select(window: number, out: number, indices: number, counts: number, n: number): number;
  _ra_menu_quan(window: number, index: number): number;
  _ra_letter_quan(letter: number): number;
  _ra_ext_cmd_index(name: number): number;
  _ra_ext_cmd_text(index: number): number;
  _ra_ext_cmd_desc(index: number): number;
  _ra_ext_cmd_key(index: number): number;
  _ra_ext_cmd_offered(index: number): number;
  _ra_set_yn_number(count: number): void;
  _ra_set_force_invmenu(on: number): void;
  _ra_checkpoint(): number;
  _ra_conditions(mask: number, out: number, size: number): void;
  _ra_file_text(name: number): number;
  _ra_set_plname(name: number): void;
  _ra_state(): number;
  _ra_state_fields(): number;
}

export const COLS = 80;
export const ROWS = 24;
/** Screen rows: the message line, the map (21 rows), two status lines. */
export const MAP_TOP = 1;
export const MAP_ROWS = 21;
export const STATUS_TOP = 22;

/** NetHack's window types (include/wintype.h). */
const NHW = { message: 1, status: 2, map: 3, menu: 4, text: 5, perminvent: 6 } as const;

/** Colours: NetHack's 16 (CLR_*); NO_COLOR (8) is drawn as gray. INVERSE is added for reverse video. */
export const NO_COLOR = 8;
export const GRAY = 7;
export const INVERSE = 16;

/** Status fields (include/botl.h `enum statusfields`) and tty's two-line order. */
const BL = {
  flush: -1,
  reset: -2,
  condition: 22,
  gold: 10,
  hp: 18,
  hpmax: 19,
} as const;
/**
 * Each field's format, as src/botl.c's initblstats gives it (the shim never
 * calls status_enablefield, so the window port knows them itself).
 */
const STATUS_FORMATS: readonly string[] = [
  '%s', // title
  ' St:%s',
  ' Dx:%s',
  ' Co:%s',
  ' In:%s',
  ' Wi:%s',
  ' Ch:%s',
  ' %s', // alignment
  ' S:%s', // score
  ' %s', // carrying capacity
  ' %s', // gold
  ' Pw:%s',
  '(%s)', // power max
  ' Xp:%s',
  ' AC:%s',
  ' HD:%s',
  ' T:%s',
  ' %s', // hunger
  ' HP:%s',
  '(%s)', // hit points max
  '%s', // dungeon level
  '/%s', // experience points
  '%s', // condition
  ' %s', // weapon
  ' %s', // armor
  ' %s', // terrain
  ' %s', // version
];
const STATUS_ORDER: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8],
  [20, 10, 18, 19, 11, 12, 14, 13, 21, 15, 16, 17, 9, 22, 23, 24, 25, 26],
];

/** The state field that says getpos is running (port/rogue-archive-glue.c RA_GETPOS). */
const GETPOS_FIELD = 24;

/** menu_item flags (include/wintype.h). */
const MENU_ITEMFLAGS_SELECTED = 0x1;
/** Left out of "select all" ("A - auto-select every item"). */
const MENU_ITEMFLAGS_SKIPINVERT = 0x2;
/** select_menu "how". */
const PICK = { none: 0, one: 1, any: 2 } as const;

const ESC = 27;
const ENTER = 13;
const LF = 10;
const BACKSPACE = 8;
const DEL = 127;
const SPACE = 32;

export type NhContext =
  | 'loading'
  | 'map'
  | 'more'
  | 'yn'
  | 'item'
  | 'direction'
  /** One character that is neither an item, a direction nor a listed answer (a symbol, a digit). */
  | 'key'
  | 'menu'
  | 'text'
  | 'getlin'
  | 'extcmd'
  /** Choosing a map position (getpos: travel, farlook, jump...). */
  | 'position'
  | 'over';

/**
 * The player's answer to the menu, question or text on show, given in one go
 * from a native dialog: a menu line (by its place in the whole menu, however
 * it is paged), a typed line, or one key. Dropped when the game has moved on
 * to another `dialog` by then.
 */
export interface NhAnswer {
  dialog: number;
  item?: number;
  /** How many of the item (a stack); 0 unmarks it. */
  count?: number;
  /** Marks or unmarks the whole menu. */
  mark?: 'all' | 'none';
  line?: string;
  key?: number;
}

export type NhInput =
  { key: number } | { click: { x: number; y: number; button: number } } | { answer: NhAnswer };

export interface MenuItemView {
  /** Its place in the whole menu. */
  index: number;
  /** The key that chooses it (tty's accelerator); 0 for headings. */
  key: number;
  text: string;
  selected: boolean;
  heading: boolean;
  /** Shown as a title (a class of items), not as a line of text. */
  title: boolean;
  /** How many are marked, -1 for all. */
  count: number;
  /** How many there are of it (a stack of the hero's or on the floor), else 1. */
  max: number;
  /** The tile of the item's glyph, or -1. */
  tile: number;
}

/** One of NetHack's extended commands (extcmdlist). */
export interface ExtendedCommand {
  name: string;
  description: string;
  /** Its key as bound now ("^D"), or "#name". */
  key: string;
}

export interface NhFrame {
  /** Two bytes per cell: character, colour (+16: reverse video). */
  cells: Uint8Array;
  /** The same screen without the menu or text window drawn over it. */
  under: Uint8Array;
  /** The tile drawn in each map cell (index into the tile set), 0xffff for none. */
  tiles: Uint16Array;
  cursor: { x: number; y: number; visible: boolean };
  context: NhContext;
  /** The game waits for the player (a key, a click); otherwise a redraw while it works. */
  waiting: boolean;
  /** The prompt being answered (yn_function, getlin, extended command). */
  prompt: string;
  /** The open menu or text window on screen: its page, for the touch controls. */
  menu: { how: number; items: MenuItemView[]; page: number; pages: number; title: string } | null;
  /** Counts the menus, questions and texts: which one an answer (NhAnswer) is for. */
  dialog: number;
  /** The question being asked (yn_function): its answers ("ynq") and the one Enter gives. */
  ask: { query: string; choices: string; default: string } | null;
  /** The line being typed (getlin, an extended command). */
  line: { query: string; text: string } | null;
  /** The whole open menu, not only the page on screen. */
  list: { how: number; title: string; items: MenuItemView[] } | null;
  /** The whole text on show (text windows, files). */
  text: { title: string; lines: string[] } | null;
  /** While an extended command is typed: those there are. */
  commands: ExtendedCommand[] | null;
  /** This --More-- holds something to look at (a map of detected things): never to be skipped. */
  hold: boolean;
  /** Read-only game state (port/rogue-archive-glue.c ra_state). */
  state: Int32Array;
  /** The messages of this turn (since the player last gave a key on the map), without the answered questions. */
  messages: string[];
  /** Where the menu or text window is drawn on the screen, if one is. */
  overlay: { x: number; y: number; width: number; height: number } | null;
}

export interface WindowPortHost {
  /** The next key or click; resolves when the player gives one. */
  nextInput(): Promise<NhInput>;
  /** A new screen (after the game drew and before it waits). */
  frame(frame: NhFrame): void;
  /** A message the game printed (for the shell's log). */
  message(text: string): void;
  /** delay_output(): a short pause for animations. */
  delay(): Promise<void>;
  /** Text the game printed outside its windows (raw_print). */
  raw?(text: string): void;
}

interface Line {
  text: string;
  attr: number;
}

interface MenuItem {
  index: number;
  key: number;
  group: number;
  attr: number;
  color: number;
  text: string;
  selectable: boolean;
  selected: boolean;
  /** Marked by "select all" too. */
  bulk: boolean;
  count: number;
  max: number;
  tile: number;
}

interface TurnMessage {
  text: string;
  /** A question with its answer, as tty leaves it on the message line. */
  echo: boolean;
}

interface Window {
  type: number;
  lines: Line[];
  items: MenuItem[];
  prompt: string;
}

/** tty's encoded glyphs in text ("\GXXXXYYYY"): shown as their symbol. */
function decode(text: string): string {
  return text.replace(/\\G[0-9a-fA-F]{8}/g, '$');
}

/**
 * What a yn_function() prompt asks for: an item ("What do you want to eat?
 * [fg or ?*]", "Cast which spell? [a-c *?]"), a direction ("In what
 * direction?"), one of a few answers (`choices`, or "[ynaq]" written in the
 * question), or any one character ("Adjust letter to what [a-zA-Z]?", "What do
 * you look for?").
 */
export function promptContext(query: string, choices: string): NhContext {
  if (choices) return 'yn';
  if (/direction/i.test(query)) return 'direction';
  if (/\?\*\]|\*\?\]|\[\*\]|\[[^\]]* or [^\]]*\]/.test(query)) return 'item';
  if (/\[yn[a-z#]*\]/.test(query)) return 'yn';
  return 'key';
}

/** The answers written in a question asked without a list of them ("Shall I pick ... for you? [ynaq]"). */
function writtenChoices(query: string): string {
  return /\[(yn[a-z#]*)\]/.exec(query)?.[1] ?? '';
}

/**
 * NetHack's `iflags.window_inited`, which libnh lets the page read and set
 * (libnhmain.c js_globals_init). Window ports set it once their windows are up
 * and clear it as they close (tty_init_nhwindows, tty_exit_nhwindows); the
 * core then writes messages to the message window, and at the end of a game
 * shows the tombstone and the "Goodbye" summary (end.c really_done).
 */
function setWindowsUp(up: boolean): void {
  const globals = (globalThis as { nethackGlobal?: { globals?: { iflags?: { window_inited?: boolean } } } })
    .nethackGlobal?.globals;
  if (globals?.iflags) globals.iflags.window_inited = up;
}

/** Keys tty gives menu items without their own: a-z then A-Z. */
const MENU_LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

export class WindowPort {
  #mod!: NhModule;
  readonly #host: WindowPortHost;
  readonly cells = new Uint8Array(COLS * ROWS * 2);
  readonly under = new Uint8Array(COLS * ROWS * 2);
  readonly tiles = new Uint16Array(COLS * ROWS).fill(0xffff);
  #windows = new Map<number, Window>();
  #nextWindow = 1;
  #messageWindow = 0;
  #mapWindow = 0;
  /** Messages printed since the player last gave a key on the map. */
  #turnMessages: TurnMessage[] = [];
  /** How many of them the message line no longer shows (cleared, or continued past a --More--). */
  #passed = 0;
  #history: string[] = [];
  #status = new Map<number, string>();
  #statusFormat = new Map<number, string>();
  #cursor = { x: 0, y: 0 };
  #context: NhContext = 'loading';
  #prompt = '';
  #menuView: NhFrame['menu'] = null;
  #dialog = 0;
  #ask: NhFrame['ask'] = null;
  #line: NhFrame['line'] = null;
  #list: NhFrame['list'] = null;
  #text: NhFrame['text'] = null;
  #commands: ExtendedCommand[] | null = null;
  #hold = false;
  #forceInvmenu = false;
  /** Map cells (char, colour, tile) as the game drew them; the screen is drawn from these. */
  #map = new Int32Array(COLS * MAP_ROWS * 3);
  #stateFields = 0;
  /** Waiting for the player (#waitKey, #posKey), not redrawing while the game works. */
  #waiting = false;
  /** What the game printed after closing its windows: the scores (topten()). */
  #closing: string[] = [];

  constructor(host: WindowPortHost) {
    this.#host = host;
    this.#clearMap();
  }

  /** The module, once it has loaded (before the game starts calling). */
  attach(mod: NhModule): void {
    this.#mod = mod;
  }

  get context(): NhContext {
    return this.#context;
  }

  get history(): readonly string[] {
    return this.#history;
  }

  /** Waiting for the player's next command (where NetHack itself could save). */
  get atCommand(): boolean {
    return this.#waiting && this.#context === 'map';
  }

  /**
   * Item questions open the menu of suitable items at once (NetHack's option
   * force_invmenu), for the native lists; off again only if this turned it on
   * (it may be the player's own choice in the options).
   */
  setItemMenus(on: boolean): void {
    if (on === this.#forceInvmenu) return;
    this.#forceInvmenu = on;
    this.#mod?._ra_set_force_invmenu(on ? 1 : 0);
  }

  /** What the game printed after its windows closed at the end of a game (its scores), if anything. */
  get closingText(): string {
    // topten() pads its columns for an 80-column terminal: closed up, the lines fit a phone.
    return this.#closing
      .map((line) => line.trim().replace(/\s{3,}/g, '  '))
      .join('\n')
      .replace(/^\n+|\s+$/g, '');
  }

  /** The shim's callback: one call per window operation; resolves with its result. */
  async call(name: string, ...args: unknown[]): Promise<unknown> {
    const a = args as number[];
    // Arguments typed 's' arrive as strings; 'p' as pointers (status formats).
    const s = (value: unknown) =>
      typeof value === 'string'
        ? decode(value)
        : value
          ? decode(this.#mod.UTF8ToString(value as number))
          : '';
    switch (name) {
      case 'shim_init_nhwindows':
        setWindowsUp(true);
        // (The options have been read by now.)
        if (this.#forceInvmenu) this.#mod._ra_set_force_invmenu(1);
        return undefined;
      case 'shim_get_nh_event':
      case 'shim_suspend_nhwindows':
      case 'shim_resume_nhwindows':
      case 'shim_mark_synch':
      case 'shim_update_positionbar':
      case 'shim_number_pad':
      case 'shim_change_color':
      case 'shim_change_background':
      case 'shim_preference_update':
      case 'shim_putmsghistory':
      case 'shim_status_init':
      case 'shim_player_selection':
      case 'shim_update_inventory':
      case 'shim_nhbell':
        return undefined;
      case 'shim_player_selection_or_tty':
        // True: NetHack's own role selection with menus (genl_player_setup).
        return true;
      case 'shim_askname':
        return this.#askname();
      case 'shim_exit_nhwindows':
        if (args[0]) this.#addMessage(s(args[0]));
        setWindowsUp(false);
        this.#context = 'over';
        this.#emit();
        return undefined;
      case 'shim_create_nhwindow':
        return this.#create(a[0]!);
      case 'shim_clear_nhwindow':
        this.#clear(a[0]!);
        return undefined;
      case 'shim_display_nhwindow':
        return this.#display(a[0]!, Boolean(args[1]));
      case 'shim_destroy_nhwindow':
        this.#windows.delete(a[0]!);
        return undefined;
      case 'shim_curs':
        if (a[0] === this.#mapWindow) this.#cursor = { x: a[1]! - 1, y: a[2]! + MAP_TOP };
        return undefined;
      case 'shim_putstr':
        this.#putstr(a[0]!, a[1]!, s(args[2]));
        return undefined;
      case 'shim_display_file':
        return this.#displayFile(s(args[0]), Boolean(args[1]));
      case 'shim_start_menu':
        this.#startMenu(a[0]!);
        return undefined;
      case 'shim_add_menu':
        this.#addMenu(a[0]!, a[1]!, a[2]!, a[3]!, a[4]!, a[5]!, a[6]!, s(args[7]), a[8]!);
        return undefined;
      case 'shim_end_menu': {
        const w = this.#windows.get(a[0]!);
        if (w) w.prompt = s(args[1]);
        return undefined;
      }
      case 'shim_select_menu':
        return this.#selectMenu(a[0]!, a[1]!, a[2]!);
      case 'shim_message_menu':
        // A one-line menu (e.g. a "You can't" message): shown as a message.
        this.#addMessage(s(args[2]));
        return typeof args[0] === 'string' ? args[0].charCodeAt(0) & 0x7f : 0;
      case 'shim_wait_synch':
        this.#emit();
        return undefined;
      case 'shim_cliparound':
        return undefined;
      case 'shim_print_glyph':
        this.#printGlyph(a[1]!, a[2]!, a[3]!, a[4]!);
        return undefined;
      case 'shim_raw_print':
      case 'shim_raw_print_bold': {
        const text = s(args[0]);
        this.#host.raw?.(text);
        if (this.#context === 'over') this.#closing.push(text);
        if (text.trim()) this.#addMessage(text.trim());
        return undefined;
      }
      case 'shim_nhgetch':
        return this.#getKey('map');
      case 'shim_nh_poskey':
        return this.#posKey(a[0]!, a[1]!, a[2]!);
      case 'shim_doprev_message':
        return this.#previousMessages();
      case 'shim_yn_function':
        return this.#yn(s(args[0]), s(args[1]), Number(args[2] ?? 0));
      case 'shim_getlin':
        return this.#getlin(s(args[0]), a[1]!);
      case 'shim_get_ext_cmd':
        return this.#extCmd();
      case 'shim_delay_output':
        this.#emit();
        await this.#host.delay();
        return undefined;
      case 'set_shim_font_name':
        return 0;
      case 'shim_get_color_string':
      case 'shim_getmsghistory':
        // An empty string is the only safe string return (the shim writes
        // strings over the return pointer): it reads as NULL.
        return '';
      case 'shim_status_enablefield':
        if (args[3]) this.#statusFormat.set(a[0]!, s(args[2]) || '%s');
        else this.#statusFormat.delete(a[0]!);
        return undefined;
      case 'shim_status_update':
        this.#statusUpdate(a[0]!, a[1]!);
        return undefined;
      case 'shim_ctrl_nhwindow':
        return 0;
      default:
        return 0;
    }
  }

  // --- Windows -------------------------------------------------------------

  #create(type: number): number {
    const id = this.#nextWindow++;
    this.#windows.set(id, { type, lines: [], items: [], prompt: '' });
    if (type === NHW.message && !this.#messageWindow) this.#messageWindow = id;
    if (type === NHW.map && !this.#mapWindow) this.#mapWindow = id;
    return id;
  }

  #clear(id: number): void {
    const w = this.#windows.get(id);
    if (!w) return;
    if (w.type === NHW.map) this.#clearMap();
    else if (w.type === NHW.message) this.#passed = this.#turnMessages.length;
    else {
      w.lines = [];
      w.items = [];
    }
  }

  #clearMap(): void {
    for (let i = 0; i < COLS * MAP_ROWS; i++) {
      this.#map[i * 3] = SPACE;
      this.#map[i * 3 + 1] = NO_COLOR;
      this.#map[i * 3 + 2] = -1;
    }
  }

  #putstr(id: number, attr: number, text: string): void {
    const w = this.#windows.get(id);
    if (!w) return;
    if (w.type === NHW.message) this.#addMessage(text);
    else w.lines.push({ text, attr });
  }

  #addMessage(text: string): void {
    if (!text) return;
    this.#turnMessages.push({ text, echo: false });
    this.#history.push(text);
    if (this.#history.length > 500) this.#history.shift();
    this.#host.message(text);
  }

  async #display(id: number, blocking: boolean): Promise<void> {
    const w = this.#windows.get(id);
    if (!w) return;
    if (w.type === NHW.message) {
      // tty shows --More-- when the message window is displayed blocking.
      if (blocking && this.#turnMessages.length > this.#passed) await this.#more(false);
      return;
    }
    if (w.type === NHW.map) {
      // A map to look at (detected objects, a revealed level): tty shows
      // --More-- under it, and the game redraws the ordinary map afterwards.
      if (blocking) await this.#more(true);
      else this.#emit();
      return;
    }
    if (w.type === NHW.text || (w.type === NHW.menu && w.lines.length > 0)) {
      await this.#showText(
        w.lines.map((line) => line.text),
        '',
      );
      return;
    }
    this.#emit();
  }

  async #more(hold: boolean): Promise<void> {
    this.#dialog++;
    this.#prompt = '--More--';
    this.#hold = hold;
    await this.#waitKey('more', (key) => key === SPACE || key === ENTER || key === LF || key === ESC);
    this.#prompt = '';
    this.#hold = false;
    this.#passed = this.#turnMessages.length;
  }

  #newTurn(): void {
    this.#turnMessages = [];
    this.#passed = 0;
  }

  async #displayFile(name: string, complain: boolean): Promise<void> {
    const mod = this.#mod;
    const ptr = this.#cString(name);
    const text = mod._ra_file_text(ptr);
    mod._ra_free(ptr);
    if (!text) {
      if (complain) this.#addMessage(`Cannot open "${name}".`);
      return;
    }
    const lines = mod.UTF8ToString(text).replace(/\n$/, '').split('\n');
    mod._ra_free(text);
    await this.#showText(lines, '');
  }

  /** A text window, paged as tty pages it: Space/Enter next page, Esc closes. */
  async #showText(lines: string[], title: string): Promise<void> {
    const height = ROWS - 1;
    const pages = Math.max(1, Math.ceil(lines.length / height));
    this.#dialog++;
    this.#text = { title, lines };
    for (let page = 0; page < pages;) {
      const slice = lines.slice(page * height, (page + 1) * height);
      this.#menuView = {
        how: PICK.none,
        items: slice.map((text, i) => ({
          index: page * height + i,
          key: 0,
          text,
          selected: false,
          heading: false,
          title: false,
          count: -1,
          max: 1,
          tile: -1,
        })),
        page,
        pages,
        title,
      };
      this.#overlay = { lines: slice, footer: pages > 1 ? `--More-- (${page + 1} of ${pages})` : '--End--' };
      const { key, answer } = await this.#wait('text');
      // (A native reader shows all of it: closing it closes it all.)
      if (answer || key === ESC) break;
      if (key === '<'.charCodeAt(0) || key === '^'.charCodeAt(0)) page = Math.max(0, page - 1);
      else page++;
    }
    this.#overlay = null;
    this.#menuView = null;
    this.#text = null;
    this.#emit();
  }

  // --- Menus ---------------------------------------------------------------

  #startMenu(id: number): void {
    const w = this.#windows.get(id);
    if (!w) return;
    w.items = [];
    w.lines = [];
    w.prompt = '';
    this.#mod._ra_menu_start(id);
  }

  #addMenu(
    id: number,
    glyphInfo: number,
    identifier: number,
    key: number,
    group: number,
    attr: number,
    color: number,
    text: string,
    flags: number,
  ): void {
    const w = this.#windows.get(id);
    if (!w) return;
    const index = this.#mod._ra_menu_keep(id, identifier);
    const selectable = index >= 0 && this.#mod._ra_menu_selectable(id, index) === 1;
    const glyph = glyphInfo ? this.#mod._ra_gi_glyph(glyphInfo) : -1;
    w.items.push({
      index,
      key: key & 0xff,
      group: group & 0xff,
      attr,
      color,
      text,
      selectable,
      selected: (flags & MENU_ITEMFLAGS_SELECTED) !== 0,
      bulk: (flags & MENU_ITEMFLAGS_SKIPINVERT) === 0,
      count: -1,
      max: 1,
      tile: glyph >= 0 && glyphInfo ? this.#mod._ra_gi_tile(glyphInfo) : -1,
    });
  }

  /** select_menu(): tty's menu keys; returns how many were chosen, -1 when cancelled. */
  async #selectMenu(id: number, how: number, out: number): Promise<number> {
    const mod = this.#mod;
    mod.setValue(out, 0, '*');
    const w = this.#windows.get(id);
    if (!w) return -1;
    const items = w.items;
    // Keys for selectable items without one, per page, as tty assigns them.
    const height = ROWS - 2;
    const pages = Math.max(1, Math.ceil(items.length / height));
    const keyed = items.map((item) => ({ ...item }));
    for (let p = 0; p < pages; p++) {
      let letter = 0;
      for (const item of keyed.slice(p * height, (p + 1) * height))
        if (item.selectable && !item.key && letter < MENU_LETTERS.length)
          item.key = MENU_LETTERS.charCodeAt(letter++);
    }
    // Stacks: how many there are to choose from (getobj's menus hold letters, the others objects).
    if (how !== PICK.none)
      for (const item of keyed)
        if (item.selectable)
          item.max = /^\d/.test(item.text)
            ? Math.max(
                mod._ra_menu_quan(id, item.index),
                how === PICK.one ? mod._ra_letter_quan(item.key) : 1,
              )
            : 1;
    const view = (item: MenuItem, index: number): MenuItemView => ({
      index,
      key: item.selectable ? item.key : 0,
      text: item.text,
      selected: item.selected,
      heading: !item.selectable,
      title: !item.selectable && item.attr !== 0,
      count: item.count,
      max: item.max,
      tile: item.tile,
    });
    this.#dialog++;
    let page = 0;
    let count = 0;
    let result: number | null = null;
    while (result === null) {
      const shown = keyed.slice(page * height, (page + 1) * height);
      this.#menuView = {
        how,
        items: shown.map((item, i) => view(item, page * height + i)),
        page,
        pages,
        title: w.prompt,
      };
      this.#list = { how, title: w.prompt, items: keyed.map(view) };
      this.#overlay = {
        lines: [
          ...(w.prompt && page === 0 ? [w.prompt] : []),
          ...shown.map((item) =>
            item.selectable
              ? `${String.fromCharCode(item.key || 32)} ${item.selected ? (item.count > 0 ? '#' : '+') : '-'} ${item.text}`
              : item.text,
          ),
        ],
        footer: pages > 1 ? `(${page + 1} of ${pages})` : '(end)',
      };
      const { key, answer } = await this.#wait('menu');
      if (answer?.mark) {
        if (how === PICK.any)
          for (const item of keyed)
            if (item.selectable) {
              item.selected = answer.mark === 'all' && (item.bulk || item.selected);
              item.count = -1;
            }
        continue;
      }
      if (answer?.item !== undefined) {
        const item = keyed[answer.item];
        if (!item?.selectable || how === PICK.none) continue;
        const some = answer.count !== undefined && answer.count < item.max;
        if (how === PICK.one) {
          for (const other of keyed) other.selected = false;
          item.selected = true;
          item.count = some ? answer.count! : -1;
          result = 1;
          break;
        }
        item.selected = answer.count === undefined ? !item.selected : answer.count > 0;
        item.count = item.selected && some ? answer.count! : -1;
        continue;
      }
      if (key === ESC) {
        result = -1;
        break;
      }
      if (how === PICK.none) {
        if (key === '>'.charCodeAt(0) || ((key === SPACE || key === ENTER) && page < pages - 1)) page++;
        else if (key === '<'.charCodeAt(0)) page = Math.max(0, page - 1);
        else result = 0;
        continue;
      }
      if (key >= 48 && key <= 57) {
        count = count * 10 + (key - 48);
        continue;
      }
      if (key === '>'.charCodeAt(0)) {
        page = Math.min(pages - 1, page + 1);
        continue;
      }
      if (key === '<'.charCodeAt(0)) {
        page = Math.max(0, page - 1);
        continue;
      }
      if (key === '^'.charCodeAt(0)) {
        page = 0;
        continue;
      }
      if (key === '|'.charCodeAt(0)) {
        page = pages - 1;
        continue;
      }
      if (key === SPACE && page < pages - 1) {
        page++;
        continue;
      }
      if (key === ENTER || key === LF || key === SPACE) {
        result = keyed.filter((item) => item.selected).length;
        break;
      }
      if (how === PICK.any && (key === '.'.charCodeAt(0) || key === ','.charCodeAt(0))) {
        const scope = key === '.'.charCodeAt(0) ? keyed : shown;
        for (const item of scope) if (item.selectable && item.bulk) item.selected = true;
        continue;
      }
      if (how === PICK.any && (key === '-'.charCodeAt(0) || key === '\\'.charCodeAt(0))) {
        const scope = key === '-'.charCodeAt(0) ? keyed : shown;
        for (const item of scope) item.selected = false;
        continue;
      }
      // An item's key (on this page first), or a group key (all items of the group).
      const own = shown.find((item) => item.selectable && item.key === key);
      const targets = own ? [own] : keyed.filter((item) => item.selectable && item.group === key);
      if (targets.length === 0) {
        count = 0;
        continue;
      }
      if (how === PICK.one) {
        for (const item of keyed) item.selected = false;
        targets[0]!.selected = true;
        targets[0]!.count = count > 0 ? count : -1;
        result = 1;
        break;
      }
      for (const item of targets) {
        item.selected = count > 0 ? true : !item.selected;
        item.count = count > 0 ? count : -1;
      }
      count = 0;
    }
    this.#overlay = null;
    this.#menuView = null;
    this.#list = null;
    if (result === null || result <= 0) {
      this.#emit();
      return result ?? -1;
    }
    const chosen = keyed.filter((item) => item.selected);
    const indices = mod._malloc(chosen.length * 4);
    const counts = mod._malloc(chosen.length * 4);
    chosen.forEach((item, i) => {
      mod.setValue(indices + i * 4, item.index, 'i32');
      mod.setValue(counts + i * 4, item.count, 'i32');
    });
    const n = mod._ra_menu_select(id, out, indices, counts, chosen.length);
    mod._ra_free(indices);
    mod._ra_free(counts);
    this.#emit();
    return n;
  }

  // --- The map -------------------------------------------------------------

  #printGlyph(x: number, y: number, info: number, _background: number): void {
    const col = x - 1;
    if (col < 0 || col >= COLS || y < 0 || y >= MAP_ROWS) return;
    const mod = this.#mod;
    const i = (y * COLS + col) * 3;
    const flags = mod._ra_gi_flags(info);
    let color = mod._ra_gi_color(info);
    if (color < 0 || color > 15) color = NO_COLOR;
    // Pets and detected monsters are highlighted, as tty's hilite_pet does.
    if (flags & (0x10 | 0x08)) color += INVERSE;
    this.#map[i] = mod._ra_gi_char(info) & 0xff;
    this.#map[i + 1] = color;
    this.#map[i + 2] = mod._ra_gi_tile(info);
  }

  // --- Input ---------------------------------------------------------------

  async #getKey(context: NhContext): Promise<number> {
    return this.#waitKey(context, () => true);
  }

  /**
   * Waits for a key, or a native dialog's answer to what is on show (answers
   * to an earlier dialog are dropped); clicks are ignored here.
   */
  async #wait(context: NhContext): Promise<{ key: number; answer?: NhAnswer }> {
    for (;;) {
      this.#context = context;
      this.#waiting = true;
      this.#emit();
      const input = await this.#host.nextInput();
      this.#waiting = false;
      if ('answer' in input) {
        if (input.answer.dialog !== this.#dialog) continue;
        if (input.answer.key !== undefined) return { key: input.answer.key };
        return { key: 0, answer: input.answer };
      }
      if (!('key' in input)) continue;
      if (context === 'map') this.#newTurn();
      return { key: input.key };
    }
  }

  /** Waits for a key accepted by `accept`. */
  async #waitKey(context: NhContext, accept: (key: number) => boolean): Promise<number> {
    for (;;) {
      const { key, answer } = await this.#wait(context);
      if (!answer && accept(key)) return key;
    }
  }

  /** nh_poskey(): a key, or a click on the map (0, with its cell and button). */
  async #posKey(xPtr: number, yPtr: number, modPtr: number): Promise<number> {
    this.#context = 'map';
    this.#waiting = true;
    this.#emit();
    let input = await this.#host.nextInput();
    // (An answer to a dialog that has closed.)
    while ('answer' in input) input = await this.#host.nextInput();
    this.#waiting = false;
    this.#newTurn();
    if ('key' in input) return input.key;
    const { x, y, button } = input.click;
    this.#mod.setValue(xPtr, x + 1, 'i16');
    this.#mod.setValue(yPtr, y - MAP_TOP, 'i16');
    this.#mod.setValue(modPtr, button === 2 ? 2 : 1, 'i32');
    return 0;
  }

  async #previousMessages(): Promise<number> {
    await this.#showText(this.#history.slice(-ROWS * 4), 'Messages');
    return 0;
  }

  /** yn_function(): tty's rules for the answer. */
  async #yn(query: string, choices: string, defaultChar: number): Promise<number> {
    const visible = choices.split('\u001b')[0] ?? '';
    const context = promptContext(query, visible);
    const prompt = visible
      ? `${query} [${visible}]${defaultChar ? ` (${String.fromCharCode(defaultChar)})` : ''}`
      : query;
    this.#dialog++;
    this.#ask = {
      query,
      choices: visible || writtenChoices(query),
      default: defaultChar ? String.fromCharCode(defaultChar) : '',
    };
    let answer: number;
    for (;;) {
      this.#prompt = prompt;
      const given = await this.#wait(context);
      let key = given.key;
      // A count, where the question takes one ("Pick up 12 arrows? [yn#aq]"): `#` or a
      // digit starts it, Enter ends it; the game reads it from yn_number.
      if (
        choices.includes('#') &&
        (given.answer?.line !== undefined || key === 35 || (key >= 48 && key <= 57))
      ) {
        const count = given.answer
          ? Number.parseInt(given.answer.line!, 10)
          : await this.#countFor(prompt, key);
        if (!Number.isFinite(count) || count < 0) continue;
        this.#mod._ra_set_yn_number(count);
        answer = count > 0 ? 35 : 110;
        break;
      }
      if (given.answer) key = given.answer.line ? given.answer.line.charCodeAt(0) : ESC;
      if (!choices) {
        answer = key;
        break;
      }
      if (key === ESC) {
        answer = choices.includes('q') ? 113 : choices.includes('n') ? 110 : defaultChar || ESC;
        break;
      }
      if ((key === ENTER || key === LF || key === SPACE) && defaultChar) {
        answer = defaultChar;
        break;
      }
      const char = String.fromCharCode(key);
      if (choices.includes(char)) {
        answer = key;
        break;
      }
      if (choices.includes(char.toLowerCase())) {
        answer = char.toLowerCase().charCodeAt(0);
        break;
      }
    }
    this.#prompt = '';
    this.#ask = null;
    this.#addPromptAnswer(query, answer);
    return answer > 127 ? ESC : answer;
  }

  /** The digits of a count typed at a question that takes one; NaN when given up. */
  async #countFor(prompt: string, first: number): Promise<number> {
    let digits = first === 35 ? '' : String.fromCharCode(first);
    for (;;) {
      this.#prompt = `${prompt} #${digits}`;
      const { key } = await this.#wait('yn');
      if (key === ESC) return Number.NaN;
      if (key === ENTER || key === LF || key === SPACE) return digits ? Number(digits) : Number.NaN;
      if (key === BACKSPACE || key === DEL) digits = digits.slice(0, -1);
      else if (key >= 48 && key <= 57 && digits.length < 8) digits += String.fromCharCode(key);
    }
  }

  /** tty leaves the question with its answer on the message line. */
  #addPromptAnswer(query: string, answer: number): void {
    this.#passed = this.#turnMessages.length;
    if (answer === ESC || answer < 32) return;
    this.#turnMessages.push({ text: `${query} ${String.fromCharCode(answer)}`, echo: true });
  }

  /** A line of text typed on the message line; Esc gives "\033", as tty's getlin. */
  async #readLine(query: string, context: NhContext): Promise<string | null> {
    let text = '';
    this.#dialog++;
    let result: string | null = null;
    for (;;) {
      this.#prompt = `${query} ${text}`;
      this.#line = { query, text };
      const { key, answer } = await this.#wait(context);
      if (answer?.line !== undefined) {
        result = answer.line.replace(/[^ -~]/g, '').slice(0, 255);
        break;
      }
      if (key === ESC) break;
      if (key === ENTER || key === LF) {
        result = text;
        break;
      }
      if (key === BACKSPACE || key === DEL) text = text.slice(0, -1);
      else if (key >= 32 && key < 127 && text.length < 255) text += String.fromCharCode(key);
    }
    this.#prompt = '';
    this.#line = null;
    return result;
  }

  async #getlin(query: string, buffer: number): Promise<void> {
    const text = await this.#readLine(query, 'getlin');
    this.#mod.stringToUTF8(text === null ? '\u001b' : text, buffer, 256);
  }

  async #extCmd(): Promise<number> {
    this.#commands = this.#extendedCommands();
    const text = (await this.#readLine('#', 'extcmd'))?.trim().replace(/^#/, '');
    const commands = this.#commands;
    this.#commands = null;
    if (!text) return -1;
    // The start of a name is enough when only one begins so (tty completes it as you type).
    const begins = commands.filter((command) => command.name.startsWith(text.toLowerCase()));
    const ptr = this.#cString(text);
    let index = this.#mod._ra_ext_cmd_index(ptr);
    this.#mod._ra_free(ptr);
    if (index < 0 && begins.length === 1) {
      const whole = this.#cString(begins[0]!.name);
      index = this.#mod._ra_ext_cmd_index(whole);
      this.#mod._ra_free(whole);
    }
    if (index < 0) this.#addMessage(`#${text}: unknown extended command.`);
    return index;
  }

  /** NetHack's own list of extended commands (extcmdlist), those a player can use here. */
  #extendedCommands(): ExtendedCommand[] {
    const mod = this.#mod;
    const list: ExtendedCommand[] = [];
    for (let i = 0; ; i++) {
      const name = mod._ra_ext_cmd_text(i);
      if (!name) return list;
      if (!mod._ra_ext_cmd_offered(i)) continue;
      list.push({
        name: mod.UTF8ToString(name),
        description: mod.UTF8ToString(mod._ra_ext_cmd_desc(i)),
        key: mod.UTF8ToString(mod._ra_ext_cmd_key(i)),
      });
    }
  }

  async #askname(): Promise<void> {
    const text = (await this.#readLine('Who are you?', 'getlin')) ?? '';
    const ptr = this.#cString(text.trim().slice(0, 30) || 'Adventurer');
    this.#mod._ra_set_plname(ptr);
    this.#mod._ra_free(ptr);
  }

  // --- Status --------------------------------------------------------------

  #statusUpdate(field: number, ptr: number): void {
    const mod = this.#mod;
    if (field === BL.flush || field === BL.reset) {
      this.#emit();
      return;
    }
    let value = '';
    if (field === BL.condition) {
      const mask = ptr ? mod.getValue(ptr, 'i32') >>> 0 : 0;
      const out = mod._malloc(256);
      mod._ra_conditions(mask, out, 256);
      value = mod.UTF8ToString(out);
      mod._ra_free(out);
    } else if (ptr) value = decode(mod.UTF8ToString(ptr));
    this.#status.set(field, value);
  }

  statusLines(): [string, string] {
    const line = (fields: readonly number[]) =>
      fields
        .map((field) => {
          const format = this.#statusFormat.get(field) ?? STATUS_FORMATS[field];
          const value = this.#status.get(field);
          if (format === undefined || value === undefined || value === '') return '';
          if (field === BL.condition) return value;
          return format.replace(/%[-0-9.]*s/, value);
        })
        .join('');
    return [line(STATUS_ORDER[0]!), line(STATUS_ORDER[1]!)];
  }

  // --- The screen ----------------------------------------------------------

  #overlay: { lines: string[]; footer: string } | null = null;
  #overlayRect: NhFrame['overlay'] = null;

  #put(x: number, y: number, text: string, color = GRAY): void {
    for (let i = 0; i < text.length && x + i < COLS; i++) {
      if (x + i < 0) continue;
      const cell = (y * COLS + x + i) * 2;
      const code = text.charCodeAt(i);
      this.cells[cell] = code < 256 ? code : 63;
      this.cells[cell + 1] = color;
    }
  }

  #compose(): void {
    const { cells, tiles } = this;
    for (let i = 0; i < COLS * ROWS; i++) {
      cells[i * 2] = SPACE;
      cells[i * 2 + 1] = GRAY;
    }
    tiles.fill(0xffff);
    for (let y = 0; y < MAP_ROWS; y++)
      for (let x = 0; x < COLS; x++) {
        const m = (y * COLS + x) * 3;
        const cell = ((y + MAP_TOP) * COLS + x) * 2;
        cells[cell] = this.#map[m]!;
        const color = this.#map[m + 1]!;
        cells[cell + 1] = color % INVERSE === NO_COLOR ? GRAY + (color >= INVERSE ? INVERSE : 0) : color;
        const tile = this.#map[m + 2]!;
        tiles[(y + MAP_TOP) * COLS + x] = tile >= 0 ? tile : 0xffff;
      }
    // The message line: the prompt, or this turn's messages (the latest that fit).
    let top = this.#prompt;
    if (!top) {
      const shown: string[] = [];
      for (let i = this.#turnMessages.length - 1; i >= this.#passed; i--) {
        const next = [this.#turnMessages[i]!.text, ...shown].join('  ');
        if (next.length > COLS && shown.length) break;
        shown.unshift(this.#turnMessages[i]!.text);
      }
      top = shown.join('  ');
    }
    this.#put(0, 0, top.slice(0, COLS));
    const [one, two] = this.statusLines();
    this.#put(0, STATUS_TOP, one.slice(0, COLS));
    this.#put(0, STATUS_TOP + 1, two.slice(0, COLS));
    // A menu or text window over the map, right-aligned as tty draws it
    // (from column 0 when it is wide).
    this.under.set(cells);
    const overlay = this.#overlay;
    this.#overlayRect = null;
    if (overlay) {
      const lines = [...overlay.lines, overlay.footer];
      const width = Math.min(COLS, Math.max(...lines.map((text) => text.length)) + 1);
      const left = width > COLS - 10 ? 0 : COLS - width;
      for (let y = 0; y < Math.min(lines.length, ROWS); y++) {
        for (let x = left; x < COLS; x++) {
          const cell = (y * COLS + x) * 2;
          cells[cell] = SPACE;
          cells[cell + 1] = GRAY;
          tiles[y * COLS + x] = 0xffff;
        }
        this.#put(
          left + 1,
          y,
          lines[y]!.slice(0, COLS - left - 1),
          y === lines.length - 1 ? INVERSE + GRAY : GRAY,
        );
      }
      this.#overlayRect = { x: left, y: 0, width: COLS - left, height: Math.min(lines.length, ROWS) };
    }
  }

  #emit(): void {
    this.#compose();
    const mod = this.#mod;
    if (!this.#stateFields) this.#stateFields = mod._ra_state_fields();
    const ptr = mod._ra_state();
    const state = new Int32Array(this.#stateFields);
    for (let i = 0; i < this.#stateFields; i++) state[i] = mod.getValue(ptr + i * 4, 'i32');
    // Waiting for a key on the map while getpos runs: choosing a position.
    const context = this.#context === 'map' && state[GETPOS_FIELD] ? 'position' : this.#context;
    this.#host.frame({
      cells: this.cells,
      under: this.under,
      tiles: this.tiles,
      cursor: { ...this.#cursor, visible: this.#context === 'map' && !this.#overlay },
      context,
      waiting: this.#waiting,
      prompt: this.#prompt,
      menu: this.#menuView,
      state,
      dialog: this.#dialog,
      ask: this.#ask,
      line: this.#line,
      list: this.#list,
      text: this.#text,
      commands: this.#commands,
      hold: this.#hold,
      messages: this.#turnMessages.filter((message) => !message.echo).map((message) => message.text),
      overlay: this.#overlayRect,
    });
  }

  #cString(text: string): number {
    const bytes = new TextEncoder().encode(text);
    const ptr = this.#mod._malloc(bytes.length + 1);
    this.#mod.stringToUTF8(text, ptr, bytes.length + 1);
    return ptr;
  }
}
