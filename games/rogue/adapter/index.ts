// SPDX-License-Identifier: BSD-3-Clause
/**
 * Rogue Archive adapter for Rogue 5.4.4.
 *
 * Rogue runs in a Web Worker on a small curses (port/curses-web.c) that sends
 * its 80x24 screen on each refresh. The screen is drawn with the shared
 * terminal renderer (@rogue-archive/term-view): whole on desktop; on phones
 * the map is zoomed and follows the hero, and the status line becomes a band.
 *
 * At every wait the port also describes what Rogue is asking or showing
 * (port/rogue-archive.c, screens.ts). From that come the dock and, on phones
 * (or when chosen), native dialogs for the pack, item questions, options,
 * names, discoveries, help and the ends of the game.
 *
 * Rogue never asks who you are: as on a terminal, the name and savefile are
 * its options, and continuing a game restarts it with the savefile. A start
 * screen (@rogue-archive/start-screen) does that, and comes back each time a
 * game ends (saved, died or quit).
 */
import {
  GAME_API_VERSION,
  SHEET_SETTING,
  SHELL_COMMAND,
  waitUntil,
  wantsSheets,
  type GameAdapter,
  type GameExitPrompt,
  type GameHost,
  type GameInput,
  type GameModule,
  type GameSettingDescriptor,
  type InitializeOptions,
  type LogEntry,
  type Presentation,
  type RuntimeFile,
  type SaveFile,
} from '@rogue-archive/game-api';
import { StartScreen, relativeTime } from '@rogue-archive/start-screen';
import {
  TermRenderer,
  attachGestures,
  fittedView,
  followView,
  rowText,
  fitCell,
  type Grid,
  type Rect,
  type View,
} from '@rogue-archive/term-view';
import {
  CHOOSE,
  USE,
  ROGUE_COMMANDS,
  ROGUE_TOUCH_LAYOUT,
  controlsFor,
  findCommand,
  keyToRogue,
  continueFirst,
  directedKeys,
  isDirectionKey,
  runKeys,
  type RogueContext,
  type RunMode,
} from './input.ts';
import type { FromWorker, SavedGame, ToWorker } from './protocol.ts';
import {
  answerSheet,
  contextOf,
  itemUses,
  onlyOnPage,
  sheetFor,
  type PackItem,
  type RogueScreen,
  type SheetResult,
  type SheetView,
} from './screens.ts';
import { loadTiles, type TileSet, type TileStyle } from './tiles.ts';
import {
  MESSAGE_ROW,
  STATUS_ROW,
  heroCell,
  listBox,
  mapOverlay,
  mapLeads,
  mapRect,
  mapSymbols,
  parseState,
  statusParts,
  writtenBox,
  type MapLeads,
  type RogueState,
} from './state.ts';

export const GAME_ID = 'rogue';
const FLUSH_TIMEOUT_MS = 8000;
const BUSY_DELAY_MS = 350;
/** How long after its last key an item action still answers the item prompt. */
const USE_ANSWER_MS = 5000;
const DEFAULT_MAP_CELL_CSS = 20;
/** Rogue's questions on the message line ("Which direction?", "Which object do you want to eat? (* for list):"). */
const QUESTION = /[?:]$|\(\* for \w+\)$/;
/** Rogue is monochrome: normal text, and standout (reverse video). */
const PALETTE = ['#e6e1d3', '#e6e1d3'];
const STANDOUT = 1;

export interface RogueDebugState {
  context: RogueContext | null;
  inGame: boolean;
  /** The map is drawn with tiles now. */
  tiled: boolean;
  /** The tile style drawn when tiled ('tiles' or 'one-bit'), else null. */
  tileStyle: TileStyle | null;
  state: RogueState | null;
  /** What Rogue is asking or showing, and its data (the pack on the map). */
  screen: RogueScreen | null;
  /** Monsters next to the hero and an aquator in sight, as the map dock reads them. */
  leads: MapLeads | null;
  /** The latched run toggle ('run' or 'run-ctrl'), if any. */
  run: RunMode | false;
  /** The inventory line picked for its actions. */
  picked: { letter: string; text: string; uses: readonly string[] } | null;
  saves: string[];
  screenText(): string;
  rowText(y: number): string;
  views(): string[];
  cellToClient(x: number, y: number): { x: number; y: number } | null;
}

/** The Display setting's value. */
function displayOf(value: unknown): 'text' | TileStyle {
  return value === 'tiles' || value === 'one-bit' ? value : 'text';
}

/** What to throw at a monster down the line: what the bow in hand shoots, else made to be thrown. */
function bestMissile(pack: readonly PackItem[]): PackItem | null {
  const missiles = pack.filter((item) => item.missile && !item.used);
  return missiles.find((item) => item.shot) ?? missiles.find((item) => !item.needsBow) ?? null;
}

function findFile(files: RuntimeFile[], path: string): RuntimeFile {
  const file = files.find((candidate) => candidate.path === path);
  if (!file) throw new Error(`Runtime manifest is missing ${path}`);
  return file;
}

class RogueAdapter implements GameAdapter {
  readonly apiVersion = GAME_API_VERSION;
  readonly gameId = GAME_ID;
  readonly capabilities = {
    keyboard: true,
    pointer: true,
    touch: true,
    save: true,
    saveExport: true,
    offline: true,
    audio: false,
  };
  readonly commands = ROGUE_COMMANDS;
  readonly touchLayout = ROGUE_TOUCH_LAYOUT;
  readonly settings: readonly GameSettingDescriptor[] = [
    SHEET_SETTING,
    {
      key: 'display',
      label: 'Display',
      description:
        "Text is Rogue's own screen. Tiles draws the map with pictures from the public-domain RLTiles (as Dungeon Crawl Stone Soup's tiles); 1-Bit uses Kenney's one-colour 1-Bit Pack. Messages and lists stay text.",
      options: [
        { value: 'text', label: 'Text (original)' },
        { value: 'tiles', label: 'Tiles (RLTiles)' },
        { value: 'one-bit', label: '1-Bit' },
      ],
      default: 'text',
      appliesOn: 'immediately',
    },
    {
      key: 'more',
      label: '--More-- prompts',
      description:
        'Rogue stops with --More-- when a second message comes in the same turn (in a fight, after almost every blow) and waits for Space. Continue automatically skips the wait; every message stays in the status band and the message log.',
      options: [
        { value: 'auto', label: 'Continue automatically' },
        { value: 'wait', label: 'Wait for a key (original)' },
      ],
      default: 'auto',
      appliesOn: 'immediately',
    },
  ];
  readonly resumeHint =
    'Your game is kept when you leave or the page closes: continue it from the start screen. S saves and stops playing, as in the original.';

  #host: GameHost | null = null;
  #worker: Worker | null = null;
  #renderer: TermRenderer | null = null;
  #mount: HTMLElement | null = null;
  #start: StartScreen | null = null;
  #grid: Grid | null = null;
  #state: RogueState | null = null;
  #context: RogueContext | null = null;
  /** What Rogue waits for now, and the last map prompt (the pack, effects). */
  #screen: RogueScreen | null = null;
  #situation: Extract<RogueScreen, { kind: 'map' }> | null = null;
  /** The Menus setting, whether Rogue's lists and questions are dialogs now, and the one on show. */
  #menus: unknown = SHEET_SETTING.default;
  #sheets = false;
  #sheetId: string | null = null;
  #sheetSignature = '';
  #view: SheetView | null = null;
  #playing = false;
  #name = '';
  #defaultName = '';
  #display: 'text' | TileStyle = 'text';
  /** Each tile style, once loaded (or loading). */
  readonly #tiles = new Map<TileStyle, TileSet>();
  readonly #tilesLoading = new Map<TileStyle, Promise<void>>();
  #runtimeFiles: readonly RuntimeFile[] = [];
  #runtimeBaseUrl = '';
  /** Whether the map is drawn with tiles for the current screen (worked out in #layout). */
  #tiledNow = false;
  #saves: SavedGame[] = [];
  #layoutSignature = '';
  #busyTimer: ReturnType<typeof setTimeout> | undefined;
  #presentation: Presentation | null = null;
  #band: HTMLDivElement | null = null;
  #mapCellCss = DEFAULT_MAP_CELL_CSS;
  #pan = { x: 0, y: 0 };
  #lastHero: { x: number; y: number } | null = null;
  /** A latched run toggle: the next direction runs (Shift) or runs carefully (Ctrl). */
  #run: RunMode | false = false;
  /** A dock or palette command was just sent from the map: if it asks for an item, show the list at once. */
  #autoList = false;
  #started = false;
  #requestId = 0;
  #pending = new Map<number, (message: FromWorker) => void>();
  #logId = 0;
  #lastMessage = '';
  /** --More--: continue automatically (the message is logged first), or wait as the original. */
  #autoMore = true;
  /** The inventory line tapped in a plain list: the dock offers its actions. */
  #picked: { letter: string; text: string; uses: readonly string[] } | null = null;
  /**
   * An item action from the inventory: the letter that answers the command's
   * "which object?" prompt when it comes (Throw asks for the direction
   * first), or the hand a ring is taken off. Kept until then, for a few
   * seconds after the last key, or until the player does anything but answer
   * a direction.
   */
  #useLetter: { code: number; at: number; for: 'item' | 'hand' } | null = null;
  #cleanup: (() => void)[] = [];
  readonly debug: RogueDebugState;

  constructor() {
    const row = (y: number) => (this.#grid ? rowText(this.#grid, y) : '');
    this.debug = {
      context: null,
      inGame: false,
      tiled: false,
      tileStyle: null,
      state: null,
      screen: null,
      leads: null,
      run: false,
      picked: null,
      saves: [],
      rowText: row,
      screenText: () =>
        this.#grid ? Array.from({ length: this.#grid.rows }, (_, y) => row(y)).join('\n') : '',
      views: () => this.#renderer?.views.map((view) => view.name) ?? [],
      cellToClient: (x, y) => this.#renderer?.cellToClient(x, y) ?? null,
    };
  }

  async initialize(host: GameHost, options: InitializeOptions): Promise<void> {
    this.#host = host;
    this.#mount = options.mount;
    const { runtime, runtimeBaseUrl, signal } = options;
    const verified = (path: string) => {
      const file = findFile(runtime.files, path);
      return { url: new URL(file.path, runtimeBaseUrl).href, file };
    };
    const stored = Number(options.settings.mapCellCss);
    if (Number.isFinite(stored) && stored > 0) this.#mapCellCss = stored;
    this.#defaultName = String(options.settings.lastName ?? '');
    this.#display = displayOf(options.settings.display);
    this.#autoMore = options.settings.more !== 'wait';
    this.#menus = options.settings[SHEET_SETTING.key];
    this.#runtimeFiles = runtime.files;
    this.#runtimeBaseUrl = runtimeBaseUrl;

    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'rogue' });
    this.#worker = worker;
    const ready = new Promise<void>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<FromWorker>) => {
        const message = event.data;
        if (message.type === 'ready') resolve();
        else if (message.type === 'error' && !this.#started)
          reject(
            Object.assign(new Error(message.error.message), {
              kind: message.error.kind,
              action: message.error.action,
            }),
          );
        this.#onWorkerMessage(message);
      };
      worker.onerror = (event) => {
        event.preventDefault();
        reject(
          Object.assign(new Error(event.message || 'The game worker failed to start.'), { kind: 'crash' }),
        );
      };
    });
    signal.addEventListener('abort', () => void this.shutdown(), { once: true });
    this.#post({ type: 'init', glue: verified('rogue.mjs'), wasm: verified('rogue.wasm') });
    await ready;
    if (signal.aborted) return;
    this.#chooseSheets();

    const renderer = new TermRenderer(options.mount, {
      inverse: (color) => color === STANDOUT,
      tile: (code, x, y, view) => this.#tileFor(code, x, y, view),
    });
    renderer.canvas.classList.add('rogue-canvas');
    renderer.canvas.setAttribute('role', 'img');
    renderer.canvas.setAttribute('aria-label', 'Rogue game screen');
    renderer.setPalette(PALETTE);
    renderer.onResize = () => this.#layout();
    this.#renderer = renderer;
    this.#cleanup.push(
      attachGestures(renderer.canvas, {
        tap: (x, y) => this.#tap(x, y),
        longPress: (x, y) => this.#longPress(x, y),
        pan: (dx, dy) => this.#panBy(dx, dy),
        pinch: (scale) => this.#zoomBy(scale),
      }),
    );
    if (this.#display !== 'text') await this.#loadTiles(this.#display);
    host.emit({ type: 'status', status: { stage: 'ready' } });
  }

  /** Downloads a tile style once (when it is first chosen). */
  #loadTiles(style: TileStyle): Promise<void> {
    let loading = this.#tilesLoading.get(style);
    if (!loading) {
      loading = loadTiles(style, this.#runtimeFiles, this.#runtimeBaseUrl)
        .then((tiles) => {
          this.#tiles.set(style, tiles);
          this.#layout();
        })
        .catch((error: unknown) => {
          this.#tilesLoading.delete(style);
          this.#host?.logger.warn('Could not load the tiles; showing text', error);
        });
      this.#tilesLoading.set(style, loading);
    }
    return loading;
  }

  /** The chosen tile style, if one is chosen and loaded. */
  #tileSet(): TileSet | null {
    return this.#display === 'text' ? null : (this.#tiles.get(this.#display) ?? null);
  }

  /** Whether the map is drawn with tiles now (chosen, loaded, in a game, no page of text over it). */
  #tiled(): boolean {
    return Boolean(this.#tileSet() && this.#grid && this.#state?.inGame && !this.#page());
  }

  /** Whether the screen is a page of text (a list, help, the options, the end) rather than the map. */
  #page(): boolean {
    const kind = this.#screen?.kind;
    if (kind === 'end' || kind === 'won') return true;
    return Boolean(this.#state?.overlay) && kind !== 'overlay';
  }

  #tileFor(code: number, _x: number, y: number, view: string): readonly CanvasImageSource[] | null {
    if (view !== 'map' || y < MESSAGE_ROW + 1 || y >= STATUS_ROW || !this.#tiledNow) return null;
    return this.#tileSet()?.images(code) ?? null;
  }

  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    this.#showStart();
  }

  /** The start screen: continue a saved game or start a new character. */
  #showStart(notice?: string, scores?: string): void {
    const mount = this.#mount;
    if (!mount) return;
    this.#playing = false;
    this.#start ??= new StartScreen(mount, {
      title: 'Rogue',
      subtitle: 'Exploring the Dungeons of Doom · 5.4.4',
      hint: 'Your game is kept when you leave. A saved game is used up when you continue it, and death is final, as in the original.',
      defaultName: this.#defaultName,
      onNew: (name) => this.#launch(name, false),
      onContinue: (name) => this.#launch(name, true),
    });
    this.#start.show(this.#entries(), notice, scores);
    this.#publishContext(true);
  }

  #entries() {
    return this.#saves.map((save) => ({ name: save.name, detail: `saved ${relativeTime(save.modifiedAt)}` }));
  }

  #launch(name: string, restore: boolean): void {
    this.#start?.hide();
    this.#playing = true;
    this.#name = name;
    this.#lastMessage = '';
    this.#run = false;
    this.debug.run = false;
    this.#autoList = false;
    this.#screen = this.debug.screen = null;
    this.#situation = null;
    this.#host?.emit({ type: 'setting-changed', key: 'lastName', value: name });
    this.#post({ type: 'start', name, restore });
    this.#renderer?.canvas.focus({ preventScroll: true });
  }

  sendInput(input: GameInput): void {
    if (!this.#playing) return;
    // A pending item answer survives only the direction question's answer.
    if (this.#useLetter) {
      if (this.#context === 'direction') this.#useLetter.at = Date.now();
      else this.#useLetter = null;
    }
    if (input.type === 'sheet') {
      const screen = this.#screen;
      if (!screen || input.sheetId !== this.#sheetId) return;
      this.#answer(answerSheet(screen, this.#view, input.answer));
      return;
    }
    if (input.type === 'key') {
      const keys = keyToRogue(input);
      if (!keys) return;
      // A letter in the pack's dialog picks that item (Rogue is not reading letters there).
      if (this.#sheetId && this.#screen?.kind === 'inventory' && !input.modifiers.ctrl && keys[0]! > 32) {
        const letter = String.fromCharCode(keys[0]!);
        const { pack, serial } = this.#screen;
        if (this.#view?.serial === serial && this.#view.picked) {
          const item = pack.find((candidate) => candidate.key === this.#view?.picked);
          const command = item && itemUses(item).find((id) => findCommand(id)?.shortcut === letter);
          if (command) this.#answer(answerSheet(this.#screen, this.#view, { type: 'action', id: command }));
        } else if (pack.some((item) => item.key === letter))
          this.#answer(answerSheet(this.#screen, this.#view, { type: 'item', id: letter }));
        return;
      }
      const directionKey = isDirectionKey(input);
      if (!directionKey && keys[0] !== 32) this.#unlatchRun();
      this.#send(continueFirst(this.#context, keys, { directionKey }));
      return;
    }
    if (input.type === 'text') {
      this.#send(
        [...input.text].map((char) => (char === '\n' ? 13 : char.charCodeAt(0))).filter((code) => code < 128),
      );
      return;
    }
    if (input.type !== 'command') return;
    if (input.commandId.startsWith(CHOOSE)) {
      this.#choose(input.commandId.charCodeAt(CHOOSE.length));
      return;
    }
    // An item's action from the inventory Rogue drew: close the list (Rogue's
    // lists take only Space), give the command, and answer its item prompt.
    if (input.commandId.startsWith(USE)) {
      const [command, letter] = input.commandId.slice(USE.length).split(':');
      const item = this.#pack().find((candidate) => candidate.key === letter);
      if (command && item) this.#answer({ keys: [32], use: { command, item } });
      return;
    }
    if (input.commandId === 'run' || input.commandId === 'run-ctrl') {
      this.#setRun(this.#run === input.commandId ? false : input.commandId);
      return;
    }
    // "Fight ↖B": `f` and the direction in one gesture (or `t`, for a throw).
    const directed = directedKeys(input.commandId);
    if (directed) {
      this.#unlatchRun();
      if (directed.item) this.#useLetter = { code: directed.item.charCodeAt(0), at: Date.now(), for: 'item' };
      else this.#autoList = this.#context === 'map';
      this.#send(directed.keys);
      return;
    }
    const command = findCommand(input.commandId);
    if (!command) return;
    // Run: the next direction as a capital letter (Shift) or a control code
    // (Ctrl), on the map or after --More--.
    if (
      this.#run &&
      command.id.startsWith('move-') &&
      (this.#context === 'map' || this.#context === 'more')
    ) {
      const run = runKeys(this.#run, String.fromCharCode(command.keys[0]!));
      this.#setRun(false);
      this.#send(continueFirst(this.#context, run, { commandId: command.id }));
      return;
    }
    if (command.category !== 'Keys' && !command.id.startsWith('move-')) {
      this.#unlatchRun();
      this.#autoList = this.#context === 'map';
    }
    this.#send(continueFirst(this.#context, command.keys, { commandId: command.id }));
  }

  /** The pack as Rogue last described it. */
  #pack(): readonly PackItem[] {
    const screen = this.#screen;
    return (screen && 'pack' in screen ? screen.pack : this.#situation?.pack) ?? [];
  }

  /** What a dialog's answer means: keys for Rogue (and an item command to go with them), or another view of it. */
  #answer(result: SheetResult): void {
    if (!result) return;
    if ('view' in result) {
      this.#view = result.view;
      this.#publishSheet();
      return;
    }
    this.#view = null;
    if (!result.use) {
      this.#send(result.keys);
      return;
    }
    const { command, item } = result.use;
    const keys = findCommand(command)?.keys;
    if (!keys) return;
    this.#unlatchRun();
    this.#picked = null;
    if (command === 'remove-ring')
      this.#useLetter = { code: item.used === 'left' ? 108 : 114, at: Date.now(), for: 'hand' };
    else if (command !== 'take-off')
      this.#useLetter = { code: item.key.charCodeAt(0), at: Date.now(), for: 'item' };
    this.#send([...result.keys, ...keys]);
  }

  /** Whether Rogue's own lists and questions are shown as dialogs (the Menus setting, the screen's size). */
  #chooseSheets(): void {
    const wanted = wantsSheets(this.#menus, this.#presentation?.compact ?? false);
    if (wanted === this.#sheets) return;
    this.#sheets = wanted;
    this.#post({ type: 'sheets', on: wanted });
    // A list only the dialog shows is closed: Rogue has not drawn it.
    if (!wanted && this.#sheetId && this.#screen && onlyOnPage(this.#screen.kind)) this.#send([27]);
    this.#publishSheet();
  }

  /** Shows, updates or closes the dialog for what Rogue is waiting for. */
  #publishSheet(): void {
    const screen = this.#screen;
    const grid = this.#grid;
    const waiting = this.#playing && this.#state?.waiting;
    const sheet =
      this.#sheets && waiting && screen && grid ? sheetFor(screen, this.#view, mapSymbols(grid)) : null;
    const signature = JSON.stringify(sheet);
    if (signature === this.#sheetSignature) return;
    this.#sheetSignature = signature;
    this.#sheetId = sheet?.id ?? null;
    this.#host?.emit({ type: 'sheet', sheet });
  }

  #setRun(run: RunMode | false): void {
    this.#run = run;
    this.debug.run = run;
    this.#publishContext(true);
  }

  /** Any action other than a move lets go of a latched run. */
  #unlatchRun(): void {
    if (this.#run) this.#setRun(false);
  }

  #send(keys: number[]): void {
    if (keys.length) this.#post({ type: 'keys', keys });
  }

  exitPrompt(): GameExitPrompt | null {
    // Nothing to keep at the start screen or once the game has ended.
    if (!this.#playing || !this.#state?.inGame || this.#context === 'enter') return null;
    return {
      message: 'Your game is kept: continue it from the start screen.',
      options: [{ id: 'save', label: 'Save and leave', primary: true }],
      // persist() writes the game in progress, and exports include it.
      saved: true,
    };
  }

  /**
   * Save and leave: Rogue's own save (`S`, then `y`), which ends the game at
   * the start screen. If Rogue won't take a command now (it insists on an
   * answer), the copy persist() keeps of the last command does as well.
   */
  async exitWith(optionId: string): Promise<void> {
    if (optionId !== 'save') return;
    // Back to the map first: close --More--, lists and questions.
    for (let i = 0; i < 12 && this.#context !== 'map'; i++) {
      if (this.#context !== 'busy')
        this.#send([this.#context === 'more' || this.#context === 'menu' ? 32 : 27]);
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (!this.#playing) return;
    }
    if (this.#context !== 'map') return;
    this.#send(['S'.charCodeAt(0)]);
    await waitUntil(() => this.#context === 'yesno', 5000, "Rogue's save question");
    this.#send(['y'.charCodeAt(0)]);
    await waitUntil(() => !this.#playing, 15_000, 'Saving');
  }

  /** Rogue writes the game in progress (as it was at the last command), and everything goes to storage. */
  async persist(): Promise<void> {
    if (!this.#worker) return;
    const reply = await this.#request<'flushed'>((id) => ({ type: 'flush', id }), FLUSH_TIMEOUT_MS);
    if (reply.error) throw new Error(reply.error);
  }

  setVisible(visible: boolean): void {
    if (!visible)
      void this.persist().catch((error: unknown) => this.#host?.logger.warn('persist failed', error));
  }

  setPresentation(presentation: Presentation): void {
    this.#presentation = presentation;
    this.#chooseSheets();
    this.#layout();
  }

  applySetting(key: string, value: unknown): void {
    if (key === 'more') {
      this.#autoMore = value !== 'wait';
      if (this.#autoMore && this.#context === 'more') this.#send([32]);
      return;
    }
    if (key === SHEET_SETTING.key) {
      this.#menus = value;
      this.#chooseSheets();
      return;
    }
    if (key !== 'display') return;
    this.#display = displayOf(value);
    if (this.#display !== 'text') void this.#loadTiles(this.#display);
    this.#layout();
  }

  async exportSaves(): Promise<SaveFile[]> {
    const reply = await this.#request<'exported'>((id) => ({ type: 'export', id }), FLUSH_TIMEOUT_MS * 2);
    if (reply.error) throw new Error(reply.error);
    return reply.files;
  }

  /** An imported file whose name is taken gets a new one (worker.ts). */
  replacesOnImport(): boolean {
    return false;
  }

  async importSaves(files: SaveFile[]): Promise<void> {
    const reply = await this.#request<'imported'>(
      (id) => ({ type: 'import', id, files }),
      FLUSH_TIMEOUT_MS * 2,
    );
    if (reply.error) throw new Error(reply.error);
  }

  #shutdownPromise: Promise<void> | null = null;
  shutdown(): Promise<void> {
    this.#shutdownPromise ??= this.#shutdown();
    return this.#shutdownPromise;
  }

  async #shutdown(): Promise<void> {
    const worker = this.#worker;
    if (!worker) return;
    try {
      await this.persist();
    } catch (error) {
      this.#host?.logger.warn('Could not persist before shutdown', error);
    }
    worker.terminate();
    this.#worker = null;
    for (const cleanup of this.#cleanup.splice(0)) cleanup();
    clearTimeout(this.#busyTimer);
    this.#band?.remove();
    this.#band = null;
    this.#start?.destroy();
    this.#start = null;
    this.#renderer?.destroy();
    this.#renderer = null;
    for (const resolve of this.#pending.values())
      resolve({ type: 'flushed', id: -1, error: 'Game stopped.' });
    this.#pending.clear();
  }

  #post(message: ToWorker): void {
    this.#worker?.postMessage(message);
  }

  #request<T extends 'flushed' | 'exported' | 'imported'>(
    build: (id: number) => ToWorker,
    timeoutMs: number,
  ): Promise<Extract<FromWorker, { type: T }>> {
    const id = ++this.#requestId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error('The game did not respond in time.'));
      }, timeoutMs);
      this.#pending.set(id, (message) => {
        clearTimeout(timer);
        resolve(message as Extract<FromWorker, { type: T }>);
      });
      this.#post(build(id));
    });
  }

  #setSaves(saves: SavedGame[]): void {
    this.#saves = saves;
    this.debug.saves = saves.map((save) => save.name);
    if (this.#start?.visible) this.#start.update(this.#entries());
  }

  #onWorkerMessage(message: FromWorker): void {
    const host = this.#host;
    switch (message.type) {
      case 'ready':
        this.#setSaves(message.saves);
        break;
      case 'screen': {
        const screen = JSON.parse(message.json) as RogueScreen;
        this.#screen = this.debug.screen = screen;
        if (screen.kind === 'map') this.#situation = screen;
        break;
      }
      case 'frame': {
        const grid: Grid = {
          cols: message.cols,
          rows: message.rows,
          cells: message.cells,
          cursor: message.cursor,
        };
        this.#grid = grid;
        this.#state = parseState(message.state);
        this.debug.state = this.#state;
        this.debug.inGame = this.#state.inGame;
        const hero = heroCell(this.#state);
        if (hero?.x !== this.#lastHero?.x || hero?.y !== this.#lastHero?.y) this.#pan = { x: 0, y: 0 };
        this.#lastHero = hero;
        this.#renderer?.setGrid(grid);
        this.#logMessage(grid);
        this.#publishContext();
        this.#publishSheet();
        this.#layout();
        // Each frame is a new screen: at most one Space per --More-- shown.
        if (this.#autoMore && this.#context === 'more' && this.#state.waiting) this.#send([32]);
        break;
      }
      case 'exit': {
        this.#setSaves(message.saves);
        this.#playing = false;
        this.#grid = null;
        this.#state = null;
        this.#screen = this.debug.screen = null;
        this.#situation = null;
        this.#publishSheet();
        this.#renderer?.setGrid({ cols: 80, rows: 24, cells: new Uint8Array(80 * 24 * 2) });
        this.#setBand(null);
        const notice = message.saved
          ? `Game saved. Continue ${this.#name} below when you're ready.`
          : `${this.#name}'s game is over.`;
        this.#showStart(notice, message.saved ? undefined : message.scores);
        break;
      }
      case 'saves':
        this.#setSaves(message.saves);
        break;
      case 'status':
        host?.emit({ type: 'status', status: message.status });
        break;
      case 'error':
        if (this.#started) host?.emit({ type: 'error', error: message.error });
        break;
      case 'log':
        if (message.level === 'error') host?.logger.error(message.text);
        else host?.logger.debug(message.text);
        break;
      case 'flushed':
      case 'exported':
      case 'imported': {
        const resolve = this.#pending.get(message.id);
        if (resolve) {
          this.#pending.delete(message.id);
          resolve(message);
        }
        break;
      }
    }
  }

  /**
   * Rogue keeps no message history (Ctrl+P repeats only the last one): the
   * shell's log collects each new message line as Rogue shows it.
   */
  #logMessage(grid: Grid): void {
    const text = rowText(grid, MESSAGE_ROW)
      .replace(/--More--/g, '')
      .trim();
    // Questions are not news ("Which object do you want to quaff? (* for list):").
    if (QUESTION.test(text)) return;
    if (!text || text === this.#lastMessage || !this.#state?.inGame) {
      if (!text) this.#lastMessage = '';
      return;
    }
    // A line that grew ("You hit the bat.  The bat bites.") replaces the shorter one.
    const grew = this.#lastMessage && text.startsWith(this.#lastMessage);
    const added = grew ? text.slice(this.#lastMessage.length).trim() : text;
    this.#lastMessage = text;
    if (!added) return;
    const entry: LogEntry = { id: ++this.#logId, runs: [{ text: added }] };
    this.#host?.emit({ type: 'message-log', reset: false, entries: [entry] });
  }

  #publishContext(force = false): void {
    if (!this.#playing) {
      this.#emitContext('start');
      return;
    }
    const grid = this.#grid;
    const state = this.#state;
    if (!grid || !state) return;
    const context = contextOf(this.#screen, state.waiting, state.overlay);
    clearTimeout(this.#busyTimer);
    if (context === 'busy' && !force) {
      this.#busyTimer = setTimeout(() => this.#emitContext('busy'), BUSY_DELAY_MS);
      return;
    }
    this.#emitContext(context);
  }

  #emitContext(context: RogueContext): void {
    if (context !== 'menu') this.#picked = this.debug.picked = null;
    // An item action from the inventory answers its "which object?" (or "which hand?").
    const use = this.#useLetter;
    if (use && context === use.for) {
      this.#useLetter = null;
      if (Date.now() - use.at < USE_ANSWER_MS) {
        this.#context = context;
        this.debug.context = context;
        this.#send([use.code]);
        return;
      }
    }
    this.#context = context;
    this.debug.context = context;
    // A touch command that asks for an item ("Eat", "Throw ↖E") shows the
    // list at once (`*`, as the prompt offers); its lines then answer it.
    // (Throw asks for the direction first.) A dialog lists them itself.
    if (context !== 'busy' && context !== 'more' && context !== 'direction' && this.#autoList) {
      this.#autoList = false;
      if (context === 'item' && !this.#sheets) {
        this.#send([42]);
        return;
      }
    }
    const state = this.#state;
    const grid = this.#grid;
    const screen = this.#screen;
    const situation = this.#situation;
    const leads = grid && state && context === 'map' ? mapLeads(grid, state) : null;
    this.debug.leads = leads;
    const layout = controlsFor(
      context,
      {
        hp: state?.hp ?? 0,
        maxHp: state?.maxHp ?? 0,
        run: this.#run,
        onStairs: state?.onStairs,
        amulet: state?.amulet,
        hunger: state?.hunger,
        food: situation?.pack.some((item) => item.type === ':'),
        under: Boolean(state?.under),
        armor: state?.armor,
        floating: situation?.floating,
        adjacent: leads?.adjacent,
        inLine: leads?.inLine,
        monsters: leads?.monsters,
        missile: situation ? bestMissile(situation.pack) : null,
        wand: situation?.pack.some((item) => item.type === '/'),
        potions: situation?.pack.some((item) => item.type === '!'),
        scrolls: situation?.pack.some((item) => item.type === '?'),
        aquator: leads?.aquator,
        picked: context === 'menu' ? this.#picked : null,
        asking: screen?.kind === 'options' ? screen.asking : undefined,
      },
      this.#choices(context),
    );
    const signature = JSON.stringify([context, layout]);
    if (signature === this.#layoutSignature) return;
    this.#layoutSignature = signature;
    this.#host?.emit({ type: 'touch-layout', layout, context });
    this.#host?.emit({
      type: 'input-context',
      context: { textEntry: context === 'text' || context === 'start', mode: context },
    });
  }

  /** Lettered answers for the dock: the items that fit the prompt, the symbols on the map. */
  #choices(context: RogueContext): { key: string; label: string }[] {
    const screen = this.#screen;
    if (context === 'item' && screen?.kind === 'item')
      return screen.pack.filter((item) => item.suits).map((item) => ({ key: item.key, label: item.name }));
    if (context === 'menu' && screen?.kind === 'page' && screen.of === 'item')
      return (screen.pack ?? [])
        .filter((item) => item.suits)
        .map((item) => ({ key: item.key, label: item.name }));
    if (context === 'symbol' && screen?.kind === 'symbol' && this.#grid)
      return mapSymbols(this.#grid)
        .filter((symbol) => /[A-Z]/.test(symbol))
        .map((symbol) => ({ key: symbol, label: '' }));
    return [];
  }

  /** Views for the current presentation and screen. */
  #layout(): void {
    const renderer = this.#renderer;
    const grid = this.#grid;
    if (!renderer || !grid) return;
    this.#tiledNow = this.#tiled();
    this.debug.tiled = this.#tiledNow;
    this.debug.tileStyle = this.#tiledNow && this.#display !== 'text' ? this.#display : null;
    const { width, height } = renderer.size;
    const dpr = renderer.dpr;
    const whole: Rect = { x: 0, y: 0, width: grid.cols, height: grid.rows };
    const presentation = this.#presentation;
    if (!presentation?.compact) {
      this.#setBand(null);
      if (!this.#tiledNow) {
        renderer.setViews([fittedView('screen', whole, { x: 0, y: 0, width, height })]);
        return;
      }
      // Tiles: the message and status lines as text, the map between them in square cells.
      const text = fitCell(whole, width, height);
      const line = (y: number): Rect => ({ x: 0, y, width: grid.cols, height: 1 });
      renderer.setViews([
        fittedView('top', line(MESSAGE_ROW), { x: 0, y: 0, width, height: text.cellHeight }),
        fittedView(
          'map',
          mapRect(grid),
          { x: 0, y: text.cellHeight, width, height: height - 2 * text.cellHeight },
          Infinity,
          {},
          1,
        ),
        fittedView('status', line(STATUS_ROW), {
          x: 0,
          y: height - text.cellHeight,
          width,
          height: text.cellHeight,
        }),
      ]);
      return;
    }
    const state = this.#state;
    const insets = presentation.insets;
    const band = this.#setBand(state?.inGame ? state : null);
    const area: Rect = {
      x: Math.round(insets.left * dpr),
      y: Math.round(band * dpr),
      width: Math.max(1, width - Math.round((insets.left + insets.right) * dpr)),
      height: Math.max(1, height - Math.round((band + insets.bottom) * dpr)),
    };
    const kind = this.#screen?.kind;
    if (!state?.inGame || kind === 'end' || kind === 'won') {
      // The tombstone and the last words: all of what is written, as large as it
      // goes; the dialog over it has the button for "[Press return to continue]".
      const written = writtenBox(grid, this.#sheetId ? /^\s*\[Press return/ : undefined);
      renderer.setViews([fittedView('screen', written ?? whole, area)]);
      return;
    }
    const map = followView(
      'map',
      mapRect(grid),
      area,
      this.#mapCellCss * dpr,
      heroCell(state),
      this.#pan,
      this.#tiledNow ? 1 : undefined,
    );
    const views: View[] = [map];
    // A page of text Rogue drew: a list (perhaps over the map), or help and the options.
    const overlay = !this.#page()
      ? null
      : kind === 'page'
        ? (listBox(grid) ?? mapOverlay(grid) ?? writtenBox(grid))
        : writtenBox(grid);
    if (overlay) {
      const margin = Math.round(8 * dpr);
      map.dim = 0.62;
      const src = {
        x: Math.max(0, overlay.x - 1),
        y: overlay.y,
        width: Math.min(grid.cols, overlay.width + 2),
        height: overlay.height,
      };
      views.push(
        fittedView(
          'sheet',
          src,
          {
            x: area.x + margin,
            y: area.y + margin,
            width: area.width - 2 * margin,
            height: area.height - 2 * margin,
          },
          28 * dpr,
          { modal: true, frame: true },
        ),
      );
    }
    renderer.setViews(views);
  }

  /** Phones: Rogue's status line and message line as a band; returns its height in CSS px. */
  #setBand(state: RogueState | null): number {
    const mount = this.#mount;
    if (!state || !mount) {
      this.#band?.remove();
      this.#band = null;
      return 0;
    }
    if (!this.#band) {
      const band = document.createElement('div');
      band.className = 'rogue-band';
      band.style.cssText =
        'position:absolute;top:0;left:0;right:0;z-index:1;box-sizing:border-box;padding:6px 10px;display:grid;gap:4px;background:var(--surface);border-bottom:1px solid var(--line);color:var(--text);font:13px/1.3 var(--font-body,system-ui,sans-serif);cursor:pointer';
      band.addEventListener('click', () =>
        this.#host?.emit({ type: 'shell-command', command: SHELL_COMMAND.log }),
      );
      mount.append(band);
      this.#band = band;
    }
    // The shell's tools over the top-right corner (none when a phone held
    // sideways has them in a rail): above the band on a narrow screen, else beside it.
    const reserve = this.#presentation?.topRightReserve ?? 0;
    const toolsAbove = reserve > 0 && mount.clientHeight > mount.clientWidth;
    this.#band.style.paddingTop = toolsAbove
      ? 'max(50px, env(safe-area-inset-top))'
      : 'max(6px, env(safe-area-inset-top))';
    this.#band.style.paddingRight = toolsAbove ? '10px' : `${reserve + 10}px`;
    const grid = this.#grid;
    // A question belongs here only while Rogue asks it on the map: it stays on
    // the message line once answered, and a dialog asks its own.
    const line = grid ? rowText(grid, MESSAGE_ROW).trim() : '';
    const asking = this.#context !== 'map' && (!this.#sheetId || this.#context === 'busy');
    const message = QUESTION.test(line) && !asking ? '' : line;
    const statusLine = grid ? rowText(grid, STATUS_ROW).replace(/\s+/g, ' ').trim() : '';
    const hpFraction = state.maxHp > 0 ? Math.max(0, Math.min(1, state.hp / state.maxHp)) : 1;
    const chips = this.#effects(state);
    const signature = JSON.stringify([statusLine, message, hpFraction, chips]);
    if (this.#band.dataset.signature !== signature) {
      this.#band.dataset.signature = signature;
      const top = document.createElement('div');
      top.style.cssText =
        'display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;font-weight:600;font-variant-numeric:tabular-nums;min-width:0';
      const bar = document.createElement('span');
      const color =
        hpFraction > 0.5 ? 'var(--success)' : hpFraction > 0.25 ? 'var(--accent)' : 'var(--danger)';
      bar.style.cssText = `flex:none;width:48px;height:10px;border:1px solid var(--line-strong);background:linear-gradient(90deg,${color} ${hpFraction * 100}%,transparent 0)`;
      const text = document.createElement('span');
      text.style.cssText = 'font-size:12px;min-width:0';
      text.textContent = statusParts(statusLine).join('  ');
      text.style.whiteSpace = 'pre-wrap';
      top.append(bar, text);
      for (const { label, bad } of chips) {
        const chip = document.createElement('span');
        chip.className = 'rogue-chip';
        const tone = bad ? 'var(--danger)' : 'var(--accent)';
        chip.style.cssText = `flex:none;padding:0 6px;border:1px solid ${tone};color:${tone};font-size:12px;line-height:16px`;
        chip.textContent = label;
        top.append(chip);
      }
      const last = document.createElement('div');
      last.style.cssText =
        'font:12px/16px var(--font-mono,ui-monospace,Menlo,Consolas,monospace);color:var(--text-muted);overflow-wrap:anywhere;min-height:32px';
      last.textContent = message;
      this.#band.replaceChildren(top, last);
      const effects = chips.map((chip) => chip.label).join(', ');
      this.#band.setAttribute(
        'aria-label',
        `${statusLine}. ${effects ? `${effects}. ` : ''}${message}. Open the message log`,
      );
    }
    return this.#band.getBoundingClientRect().height;
  }

  /** What is wrong (or odd) with the hero now, from Rogue's own flags. */
  #effects(state: RogueState): { label: string; bad: boolean }[] {
    const now = this.#situation;
    const chips: { label: string; bad: boolean }[] = [];
    const add = (on: boolean | undefined, label: string, bad = true) => {
      if (on) chips.push({ label, bad });
    };
    add(state.hunger === 1, 'Hungry', false);
    add(state.hunger === 2, 'Weak');
    add(state.hunger === 3, 'Fainting');
    add(now?.held, 'Held');
    add(now?.blind, 'Blind');
    add(now?.confused, 'Confused');
    add(state.hallucinating, 'Hallucinating');
    add(now?.floating, 'Floating', false);
    add(now?.hasted, 'Fast', false);
    return chips;
  }

  /** A tap on a lettered line of a sheet chooses it ("a) ...", as Rogue's lists show). */
  #tap(clientX: number, clientY: number): void {
    const renderer = this.#renderer;
    const grid = this.#grid;
    if (!renderer || !grid) return;
    const hit = renderer.hitTest(clientX, clientY);
    if (!hit) return;
    if (hit.kind === 'dismiss') {
      this.#send([this.#context === 'menu' ? 32 : 27]);
      return;
    }
    if (hit.view !== 'sheet' && hit.view !== 'screen') return;
    const line = rowText(grid, hit.y);
    let start = hit.x;
    while (start > 0 && !(line[start - 1] === ' ' && line[start - 2] === ' ')) start--;
    const match = /^\s*([a-z])\)\s+/.exec(line.slice(start));
    if (match) this.#choose(match[1]!.charCodeAt(0));
  }

  /**
   * Chooses a lettered item. Rogue's lists wait only for Space, so a list
   * shown from an item prompt ("Quaff what? (* for list)") is closed first
   * and the letter then answers the prompt.
   */
  #choose(letter: number): void {
    const screen = this.#screen;
    if (this.#context === 'menu' && screen?.kind === 'page') {
      if (screen.of === 'item') {
        this.#send([32, letter]);
        return;
      }
      // In a plain list (the inventory), a line is picked: the dock offers its actions.
      const item = screen.pack?.find((candidate) => candidate.key.charCodeAt(0) === letter);
      if (!item) return;
      this.#picked = { letter: item.key, text: item.name, uses: itemUses(item) };
      this.debug.picked = this.#picked;
      this.#publishContext(true);
      return;
    }
    this.#send([letter]);
  }

  /** Long press on the map: identify the symbol there ("/" then the symbol). */
  #longPress(clientX: number, clientY: number): void {
    const hit = this.#renderer?.hitTest(clientX, clientY);
    const grid = this.#grid;
    if (hit?.kind !== 'cell' || hit.view !== 'map' || !grid || this.#context !== 'map') return;
    const symbol = grid.cells[(hit.y * grid.cols + hit.x) * 2]!;
    if (symbol > 32 && symbol < 127) this.#send(['/'.charCodeAt(0), symbol]);
  }

  #panBy(dx: number, dy: number): void {
    if (!this.#presentation?.compact) return;
    this.#pan = { x: this.#pan.x + dx, y: this.#pan.y + dy };
    this.#layout();
  }

  #zoomBy(scale: number): void {
    if (!this.#presentation?.compact) return;
    this.#mapCellCss = Math.max(12, Math.min(48, this.#mapCellCss * scale));
    this.#host?.emit({ type: 'setting-changed', key: 'mapCellCss', value: Math.round(this.#mapCellCss) });
    this.#layout();
  }
}

export function createAdapter(): GameAdapter & { readonly debug: RogueDebugState } {
  return new RogueAdapter();
}

const module: GameModule = { createAdapter };
export default module;
