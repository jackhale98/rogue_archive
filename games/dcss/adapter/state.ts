// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * What the shell needs to know about the game, followed from the same
 * WebTiles messages the client renders (read only; nothing is sent back):
 * the player's status for the phone status band, and what the game is waiting
 * for (moving on the map, a menu, a --more-- prompt, targeting...) so the touch
 * controls can offer the right actions.
 */
import type { DcssContext } from './input.ts';
import { parseActions, parseKeyHelp, type KeyHint } from './keyhelp.ts';
import { plainText } from './messages.ts';
import { readPrompt, type Prompt } from './prompts.ts';

/** upstream enums.js mouse_mode (input_mode messages). */
export const InputMode = {
  NORMAL: 0,
  COMMAND: 1,
  TARGET: 2,
  TARGET_DIR: 3,
  TARGET_PATH: 4,
  MORE: 5,
  MACRO: 6,
  PROMPT: 7,
  YESNO: 8,
} as const;

/** upstream enums.js ui (ui_state messages). */
export const UiState = { NORMAL: 0, CRT: 1, VIEW_MAP: 2 } as const;

export interface StatusLight {
  light: string;
  text: string;
  col?: number;
  /** `light` is a formatted string ("<red>E<yellow>i…"), as Xom's blessings are. */
  use_html?: boolean;
}

/** The "player" message fields the shell shows. The game sends only changes. */
export interface PlayerState {
  name: string;
  species: string;
  title: string;
  god: string;
  hp: number;
  hp_max: number;
  mp: number;
  mp_max: number;
  xl: number;
  place: string;
  depth: number;
  turn: number;
  time: number;
  gold: number;
  status: StatusLight[];
  /** The quivered action, as a formatted string ("Throw: 3 darts"). */
  quiver_desc: string;
}

/** upstream object-class-type.h: the kinds of things carried the dock asks about. */
const ItemKind = { WANDS: 3, SCROLLS: 5, POTIONS: 7 } as const;

/** Which of the things that save a life the character carries. */
export interface Carried {
  potions: boolean;
  scrolls: boolean;
  wands: boolean;
}

/** upstream menu.h MenuFlag (enums.js menu_flag). */
export const MenuFlag = {
  NOSELECT: 0x0001,
  MULTISELECT: 0x0004,
  SELECT_QTY: 0x0008,
  /** What is marked takes effect at once: nothing to accept. */
  QUIET_SELECT: 0x4000,
  ARROWS_SELECT: 0x40000,
} as const;

/** One line of a menu (menu.cc webtiles_write_item). */
export interface MenuItem {
  /** A formatted string, laid out in columns for a fixed-width font. */
  text: string;
  hotkeys?: number[];
  /** 0 title, 1 heading, 2 something to choose. */
  level?: number;
  colour?: number;
  q?: number;
}

/** An open menu (the "menu" message, kept up to date): what it says of itself. */
export interface MenuInfo {
  /** New for each menu opened. */
  id: number;
  tag: string;
  flags: number;
  title: string;
  items: MenuItem[];
  /** Its key help line, as DCSS writes it (a formatted string). */
  more: string;
  /** The keys the key help offers. */
  keys: KeyHint[];
  /** The line Enter would take, or -1. */
  hovered: number;
  /** A yes/no menu that offers "Always" (prompt.cc yesno() with ask_always). */
  always: boolean;
  /** A yes/no menu that has refused Escape: "[Y]es or [N]o only, please." */
  insists: boolean;
  /** It shows one category at a time, and Left and Right change it (invent.cc MF_PAGED_INVENTORY). */
  categories: boolean;
}

/** A text field (init_input: cio.cc line_reader), or a popup that is one (message.cc msgwin_get_line). */
export interface TextInput {
  id: number;
  tag: string;
  prompt: string;
  prefill: string;
  maxlen: number;
  popup: boolean;
}

/** What the engine says of itself each time it waits (port/rogue-archive-state.cc). */
export interface EngineState {
  /** It waits for a command: the turn is over, and the game can be saved. */
  command: boolean;
  /** Things underfoot that can be picked up, and the name of a single one. */
  items?: number;
  item?: string;
  /** What is underfoot, by DCSS's name for it ("exit_dungeon"). */
  feature?: string;
  /** Spells memorised; whether another can be; whether there is any ability to use. */
  spells?: number;
  memorise?: boolean;
  abilities?: boolean;
  /** False while no skill is being trained (DCSS insists on one). */
  training?: boolean;
  /** Kinds of things in the pack: the pages its menus turn through. */
  pages?: number;
  skills?: SkillMenuState;
}

/** The open skill menu, as skill-menu.cc holds it. */
export interface SkillMenuState {
  title: string;
  help: string;
  /** What the third column shows ("Train", "Cost", "Target"). */
  column?: string;
  /** Spending a potion of experience, or a miscast's... (SKMF_EXPERIENCE). */
  experience: boolean;
  /** A skill chosen now is described, or given a target. */
  describing: boolean;
  targeting: boolean;
  /** Its three buttons' texts ("[=] set a skill target"), empty when off. */
  describe: string;
  target: string;
  clear: string;
  training: boolean;
  switches: { id: string; key: number; choices: string[]; current: string }[];
  skills: SkillRow[];
}

export interface SkillRow {
  name: string;
  /** Its letter; 0 when it cannot be chosen (mastered). */
  key: number;
  level: string;
  value: string;
  aptitude: string;
  /** 0 not trained, 1 trained, 2 focused. */
  train: number;
  trainable: boolean;
  mastered: boolean;
  /** 1 raised by something temporary, -1 lowered. */
  change: number;
}

/** What the player stands on, when it is something to use with `<` or `>`. */
export type Underfoot = 'down' | 'up' | 'branch' | 'portal' | 'exit' | 'altar' | 'shop';

/**
 * What the client host reads from the WebTiles client's own map knowledge
 * (client-host/host.js, the way upstream's monster_list.js reads it).
 */
export interface MapContext {
  /** Hostile monsters in view, counted as upstream's monster list counts them. */
  hostiles: number;
  /** Hostile monsters next to the player. */
  adjacent: number;
  /** Highest threat among them (0 trivial … 3 nasty), -1 for none. */
  maxThreat: number;
  underfoot: Underfoot | null;
}

export const NO_MAP_CONTEXT: MapContext = { hostiles: 0, adjacent: 0, maxThreat: -1, underfoot: null };

/**
 * Inside a portal vault (a Sewer, an Ossuary, a Ziggurat...), the only
 * portal is the way out. The game names one-level portal branches with an
 * article (tileweb.cc); a ziggurat is "Zig".
 */
export function inPortalVault(place: string | undefined): boolean {
  return !!place && (/^an? /.test(place) || place === 'Zig');
}

/** What is underfoot, telling a portal vault's exit (often drawn as its entrance) from a portal. */
export function underfootHere(map: MapContext, place: string | undefined): Underfoot | null {
  return map.underfoot === 'portal' && inPortalVault(place) ? 'exit' : map.underfoot;
}

/** "Increase (S)trength, (I)ntelligence, or (D)exterity?" (player-stats.cc attribute_increase). */
const STAT_PROMPT = /Increase \(S\)trength, \(I\)ntelligence, or \(D\)exterity\?/i;
/** A prompt asking for a word to be typed (prompt.cc confirm_prompt): "… (Confirm with "quit".)". */
const CONFIRM_WORD = /\(Confirm with "([^"]+)"\.\)\s*$/;
/** Casting or listing spells with none memorised (MSG_NO_SPELLS). */
const NO_SPELLS = "You don't know any spells.";
/** "Casting: Magic Dart (safe)", asked again with "Confirm with . or Enter" (spl-cast.cc). */
const CASTING = /^Casting: (.+?)(?: \([^()]*\))?$/;
const CONFIRM_CAST = /^Confirm with \. or Enter/;
/** Left and Right change what a menu shows. */
const CATEGORIES = /Left\/Right(?:\/Tab)? to switch category/;

export interface WebTilesMessage {
  msg: string;
  [field: string]: unknown;
}

/** Splits the game's output (JSON text lines, often "multi" batches) into messages. */
export function parseLines(lines: readonly string[]): WebTilesMessage[] {
  const out: WebTilesMessage[] = [];
  const add = (message: unknown) => {
    if (!message || typeof message !== 'object') return;
    const record = message as { msg?: unknown; msgs?: unknown };
    if (Array.isArray(record.msgs)) record.msgs.forEach(add);
    else if (typeof record.msg === 'string') out.push(record as WebTilesMessage);
  };
  for (const line of lines) {
    try {
      add(JSON.parse(line));
    } catch {
      // The client reports malformed messages itself.
    }
  }
  return out;
}

const KEY_NAMES: Record<number, string> = { 9: 'Tab', 13: 'Enter', 27: 'Escape', 32: ' ' };

/** The extra keys of a character creation popup ("+ - Recommended", "* - Random"...). */
export function newgameKeys(message: Record<string, unknown>): { label: string; key: string }[] {
  const sub = message['sub-items'] as
    { buttons?: { label?: unknown; labels?: unknown[]; hotkey?: unknown }[] } | undefined;
  const keys: { label: string; key: string }[] = [];
  for (const button of sub?.buttons ?? []) {
    const raw = typeof button.label === 'string' ? button.label : (button.labels ?? []).map(String).join(' ');
    const hotkey = typeof button.hotkey === 'number' ? button.hotkey : Number(button.hotkey);
    if (!Number.isFinite(hotkey) || hotkey <= 0) continue;
    const key = KEY_NAMES[hotkey] ?? String.fromCodePoint(hotkey);
    // "+ - Recommended character" → "Recommended character".
    const label = plainText(raw)
      .replace(/^\s*\S+\s+-\s+/, '')
      .trim();
    if (label) keys.push({ label, key });
  }
  return keys;
}

export class GameTracker {
  player: Partial<PlayerState> = {};
  inputMode: number = InputMode.NORMAL;
  uiState: number = UiState.NORMAL;
  layer = '';
  /** Open popups (ui-push), by type, innermost last. */
  popups: string[] = [];
  /** What each says of itself (ui-push), with its later changes (ui-state). */
  #popupData: Record<string, unknown>[] = [];
  /**
   * Character creation's extra keys (the popup's "sub-items": Recommended,
   * Random, list aptitudes...), as buttons: label and key.
   */
  startKeys: { label: string; key: string }[] = [];
  /** Open menus (menu / close_menu), innermost last. */
  menuStack: MenuInfo[] = [];
  /** The text field the game asked for (init_input / close_input). */
  input: TextInput | null = null;
  /** What the engine says of itself, from the last time it waited. */
  engine: EngineState | null = null;
  /** The engine waits for the player's next key (and has had every one sent to it). */
  waiting = false;
  /** What it printed since the last key: a one-key prompt writes its keys there. */
  #printed: string[] = [];
  /** The prompt those lines make, kept while it waits for a better answer. */
  prompt: Prompt | null = null;
  /** Counts menus and fields, so that a sheet knows a new one. */
  #opened = 0;
  /** The last answer was Escape. */
  #escaped = false;
  /** Counts the player's answers, so that a question's sheet knows a new one. */
  asked = 0;
  more = false;
  /** Whether a character exists (the game has drawn the map at least once). */
  inGame = false;
  /**
   * The game is over: DCSS has written the morgue file (end.cc end_game sends
   * "dump"); the inventory and the "Goodbye" screen follow.
   */
  gameOver = false;
  /**
   * The word a text prompt asks to be typed to confirm ("(Confirm with
   * "quit".)", prompt.cc confirm_prompt), while it waits.
   */
  confirmWord: string | null = null;
  /** The stat increase question was asked and the game is still in that prompt. */
  #statAsked = false;
  /** The kind of thing in each slot of the pack that holds something, and each slot's last kind. */
  readonly #pack = new Map<string, number>();
  readonly #kinds = new Map<string, number>();
  /**
   * Whether the character has spells. DCSS only tells inside its menus: true
   * once the spell menu has opened, false once it said "You don't know any
   * spells."; null until then.
   */
  #caster: boolean | null = null;

  /** The same, counted by the engine itself where it says so. */
  get caster(): boolean | null {
    return this.engine?.spells === undefined ? this.#caster : this.engine.spells > 0;
  }

  /** A text field is open. */
  get textInput(): boolean {
    return this.input !== null;
  }

  /** The innermost popup's own data ("actions", "prompt", "is_altar"...). */
  get popup(): Record<string, unknown> | null {
    return this.#popupData[this.#popupData.length - 1] ?? null;
  }

  /** The keys a description offers: "(w)ield, (d)rop, or (=)adjust." */
  get popupActions(): KeyHint[] {
    return parseActions(this.popup?.actions);
  }

  /** The open skill menu, once the engine has said what is in it. */
  get skills(): SkillMenuState | null {
    return this.menu?.tag === 'skills' ? (this.engine?.skills ?? null) : null;
  }

  /** The spell `z` asks about again ("Casting: Magic Dart ... Confirm"), while it does. */
  get casting(): string | null {
    if (this.inputMode !== InputMode.PROMPT && !this.#keyWait) return null;
    const lines = this.#printed;
    if (!lines.some((line) => CONFIRM_CAST.test(line))) return null;
    const line = lines.find((text) => CASTING.test(text));
    return line ? CASTING.exec(line)![1]!.trim() : null;
  }

  /** A key is read outside every mode the game announces (getchm, getch_ck). */
  get #keyWait(): boolean {
    return this.waiting && this.inGame && this.inputMode === InputMode.NORMAL && !this.engine?.command;
  }

  /** Tags of the open menus, innermost last. */
  get menus(): string[] {
    return this.menuStack.map((menu) => menu.tag);
  }

  /** The innermost open menu. */
  get menu(): MenuInfo | null {
    return this.menuStack[this.menuStack.length - 1] ?? null;
  }

  /** The stat increase prompt is waiting for S, I or D (the question is a message). */
  get statPrompt(): boolean {
    return this.inputMode === InputMode.PROMPT && this.#statAsked;
  }

  /** Carrying the Orb of Zot: its status light (status.cc STATUS_ORB, light magenta). */
  get orb(): boolean {
    return (this.player.status ?? []).some((status) => status.light === 'Orb' && status.col === 13);
  }

  /** Zot is approaching: "Zot (n)" in any colour but white (status.cc _describe_zot). */
  get zotLow(): boolean {
    return (this.player.status ?? []).some(
      (status) => /^Zot\b/.test(status.light ?? '') && status.col !== undefined && status.col !== 15,
    );
  }

  /** What is in the pack, once the game has said (null before). */
  get carried(): Carried | null {
    if (this.#kinds.size === 0) return null;
    const kinds = new Set(this.#pack.values());
    return {
      potions: kinds.has(ItemKind.POTIONS),
      scrolls: kinds.has(ItemKind.SCROLLS),
      wands: kinds.has(ItemKind.WANDS),
    };
  }

  /** The pack's slots that changed (tileweb.cc _send_item: always the quantity, the kind when it changes). */
  #carry(inv: unknown): void {
    if (typeof inv !== 'object' || inv === null) return;
    for (const [slot, item] of Object.entries(
      inv as Record<string, { base_type?: number; quantity?: number }>,
    )) {
      const kind = item?.base_type ?? this.#kinds.get(slot);
      if (kind !== undefined) this.#kinds.set(slot, kind);
      if (item?.quantity === 0) this.#pack.delete(slot);
      else if (kind !== undefined && (item?.quantity || this.#pack.has(slot))) this.#pack.set(slot, kind);
    }
  }

  reset(): void {
    this.player = {};
    this.#pack.clear();
    this.#kinds.clear();
    this.inputMode = InputMode.NORMAL;
    this.uiState = UiState.NORMAL;
    this.layer = '';
    this.popups = [];
    this.#popupData = [];
    this.startKeys = [];
    this.menuStack = [];
    this.input = null;
    this.engine = null;
    this.waiting = false;
    this.#printed = [];
    this.prompt = null;
    this.more = false;
    this.inGame = false;
    this.gameOver = false;
    this.confirmWord = null;
    this.#statAsked = false;
    this.#caster = null;
  }

  /** The player answered: what the game prints from here on is new. */
  sent(escape = false): void {
    this.waiting = false;
    this.#escaped = escape;
    this.asked++;
    this.#printed = [];
  }

  /** The engine waits, and says what of itself the page cannot see otherwise. */
  engineWaits(state: EngineState): void {
    this.engine = state;
    this.waiting = true;
    const prompt = readPrompt(this.#printed);
    // (An answer it does not take, "Huh?", leaves the same choices.)
    if (prompt) this.prompt = prompt;
    else if (state.command || this.context() !== 'prompt') this.prompt = null;
    // Some have no way out (Nemelex's triple draw, a stat to raise): Escape leaves them open.
    if (this.prompt && this.#escaped && !state.command && this.context() === 'prompt')
      this.prompt = { ...this.prompt, insists: true };
  }

  /** Applies one message; returns true if anything the shell shows may have changed. */
  apply(message: WebTilesMessage): boolean {
    switch (message.msg) {
      case 'player':
        this.#carry(message.inv);
        Object.assign(this.player, message);
        return true;
      case 'input_mode': {
        const mode = Number(message.mode);
        // The question is asked before the game enters its prompt; it is
        // answered once the game leaves it.
        if (this.inputMode === InputMode.PROMPT && mode !== InputMode.PROMPT) this.#statAsked = false;
        this.inputMode = mode;
        if (mode === InputMode.COMMAND) this.prompt = null;
        return true;
      }
      case 'ui_state':
        this.uiState = Number(message.state);
        return true;
      case 'layer':
        this.layer = String(message.layer);
        return true;
      case 'map':
        if (!this.inGame) {
          this.inGame = true;
          return true;
        }
        return false;
      case 'ui-push':
        this.popups.push(String(message.type ?? 'popup'));
        this.#popupData.push({ ...message });
        if (message.type === 'newgame-choice') this.startKeys = newgameKeys(message);
        return true;
      case 'ui-state': {
        const popup = this.popup;
        if (!popup) return false;
        Object.assign(popup, message);
        return true;
      }
      case 'ui-pop':
        this.popups.pop();
        this.#popupData.pop();
        this.confirmWord = null;
        return true;
      case 'dump':
        this.gameOver = true;
        return true;
      case 'menu': {
        const menu = describeMenu({
          id: ++this.#opened,
          tag: String(message.tag ?? 'menu'),
          flags: Number(message.flags ?? 0),
          title: titleOf(message) ?? '',
          items: itemsOf(message),
          more: typeof message.more === 'string' ? message.more : '',
          hovered: Number(message.last_hovered ?? -1),
        });
        // "replace" swaps the innermost menu (upstream menu.js open_menu).
        if (message.replace) this.menuStack.pop();
        this.menuStack.push(menu);
        if (menu.tag === 'spell') this.#caster = true;
        return true;
      }
      // Changes to the innermost one: its title, key help (a mode switched), items.
      case 'update_menu':
      case 'update_menu_items':
      case 'menu_scroll': {
        const top = this.menuStack[this.menuStack.length - 1];
        if (!top) return false;
        const items = [...top.items];
        if (typeof message.total_items === 'number')
          items.length = Math.min(items.length, message.total_items);
        if (Array.isArray(message.items)) {
          const start = Number(message.chunk_start ?? 0);
          itemsOf(message).forEach((item, i) => (items[start + i] = item));
        }
        this.menuStack[this.menuStack.length - 1] = describeMenu({
          ...top,
          items,
          title: titleOf(message) ?? top.title,
          more: typeof message.more === 'string' ? message.more : top.more,
          hovered: Number(message.last_hovered ?? top.hovered),
        });
        return true;
      }
      case 'close_menu':
        this.menuStack.pop();
        return true;
      case 'close_all_menus':
        this.menuStack = [];
        return true;
      case 'init_input':
        this.input = {
          id: ++this.#opened,
          tag: String(message.tag ?? ''),
          prompt: plainText(String(message.prompt ?? '')).trim(),
          prefill: String(message.prefill ?? '').trim(),
          maxlen: Number(message.maxlen ?? 0),
          popup: false,
        };
        return true;
      case 'close_input':
        this.input = null;
        this.confirmWord = null;
        return true;
      case 'msgs': {
        let changed = false;
        const messages = Array.isArray(message.messages) ? (message.messages as { text?: unknown }[]) : [];
        for (const entry of messages) {
          if (typeof entry?.text !== 'string') continue;
          const text = plainText(entry.text);
          this.#printed.push(...text.split('\n'));
          if (STAT_PROMPT.test(text)) this.#statAsked = changed = true;
          const confirm = CONFIRM_WORD.exec(text);
          if (confirm) {
            this.confirmWord = confirm[1]!;
            changed = true;
          }
          if (text.includes(NO_SPELLS)) {
            this.#caster = false;
            changed = true;
          }
        }
        if ('more' in message) {
          this.more = !!message.more;
          changed = true;
        }
        return changed;
      }
      default:
        return false;
    }
  }

  /** The last line printed that asks something: a text field's question ("Search for what?"). */
  get question(): string {
    return (
      [...this.#printed]
        .reverse()
        .find((line) => line.trim())
        ?.trim() ?? ''
    );
  }

  context(): DcssContext {
    const top = this.popups[this.popups.length - 1];
    // The end of a game: the inventory (a menu), then "Goodbye" (a popup).
    if (this.gameOver && (top || this.menu)) return 'game-over';
    if (top === 'newgame-choice' || top === 'game-menu' || top === 'seed-selection') return 'start';
    // "Do you want to play this combination? [Y/n/q]" (a recommended or random character).
    if (top === 'newgame-random-combo') return 'yesno';
    if (top === 'msgwin-get-line') return 'text';
    if (top) return 'popup';
    // The skill menu, which upstream does not draw here (port/rogue-archive-state.cc).
    if (this.menu?.tag === 'skills') return this.textInput ? 'text' : 'skills';
    // Yes/no questions are small menus tagged "prompt" (prompt.cc yesno()).
    if (this.menu?.tag === 'prompt') return 'yesno';
    // A shop or an acquirement asks in its own key help line ("Purchase items for 120 gold? (y/N)").
    if (this.menu) return this.inputMode === InputMode.YESNO ? 'yesno' : 'menu';
    if (this.textInput) return 'text';
    switch (this.inputMode) {
      case InputMode.MORE:
        return 'more';
      case InputMode.YESNO:
        return 'yesno';
      case InputMode.PROMPT:
        return 'prompt';
      // directn.cc: a path when firing or casting at a target, none when
      // looking (or for spot-targeted effects); target-compass.cc: a direction.
      case InputMode.TARGET_PATH:
        return 'aim';
      case InputMode.TARGET:
        return 'look';
      case InputMode.TARGET_DIR:
        return 'direction';
      default:
        break;
    }
    if (this.more) return 'more';
    if (this.uiState === UiState.VIEW_MAP) return 'level-map';
    if (this.layer === 'crt' || this.uiState === UiState.CRT) return this.inGame ? 'popup' : 'start';
    if (!this.inGame) return 'loading';
    if (this.inputMode === InputMode.COMMAND) return 'map';
    return this.#keyWait ? 'prompt' : 'busy';
  }
}

function titleOf(message: WebTilesMessage): string | null {
  const title = message.title as { text?: unknown } | undefined;
  return typeof title?.text === 'string' ? title.text : null;
}

function itemsOf(message: WebTilesMessage): MenuItem[] {
  if (!Array.isArray(message.items)) return [];
  return (message.items as Partial<MenuItem>[]).map((item) => ({ ...item, text: String(item?.text ?? '') }));
}

type RawMenu = Pick<MenuInfo, 'id' | 'tag' | 'flags' | 'title' | 'items' | 'more' | 'hovered'>;

function describeMenu(menu: RawMenu): MenuInfo {
  return {
    id: menu.id,
    tag: menu.tag,
    flags: menu.flags,
    title: menu.title,
    items: menu.items,
    more: menu.more,
    hovered: menu.hovered,
    keys: parseKeyHelp(menu.more),
    // Its first hotkey is the item's key (menu.cc webtiles_write_item).
    always: menu.items.some((item) => item.hotkeys?.[0] === 'A'.charCodeAt(0)),
    insists: /\bonly, please\./.test(plainText(menu.more)),
    categories: CATEGORIES.test(plainText(menu.title)),
  };
}
