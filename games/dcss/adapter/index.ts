// SPDX-License-Identifier: GPL-2.0-or-later
/**
 * Rogue Archive adapter for Dungeon Crawl Stone Soup.
 *
 * DCSS runs in a Web Worker in headless WebTiles mode (see worker.ts and
 * port/rogue-archive-platform.cc). Upstream's own WebTiles client, shipped
 * with the same DCSS version, renders it in an iframe (client-host/), so the
 * game looks and behaves as it does on the official servers. This adapter
 * connects the two, follows the game's messages for the shell (status band,
 * message log, context-aware touch controls), and turns touch commands into
 * DCSS's own keys.
 */
import {
  GAME_API_VERSION,
  SHEET_SETTING,
  wantsSheets,
  type GameAdapter,
  type GameHost,
  type GameInput,
  type GameModule,
  type GameSettingDescriptor,
  type GameSheet,
  type GameSheetAnswer,
  type InitializeOptions,
  type Presentation,
  type RuntimeFile,
  type SaveFile,
} from '@rogue-archive/game-api';
import { DcssHud } from './hud.ts';
import { DcssLauncher } from './launcher.ts';
import {
  DCSS_COMMANDS,
  DCSS_TOUCH_LAYOUT,
  controlsFor,
  findCommand,
  KEY,
  TYPE,
  keyInput,
  keySpec,
  latchedMove,
  type ControlState,
  type DcssContext,
  type KeyInput,
} from './input.ts';
import { parseKeyHelp, parseTextKeys } from './keyhelp.ts';
import { MessageLog, type GameMessage } from './messages.ts';
import { isAnswer, type FromWorker, type SavedCharacter, type ToWorker } from './protocol.ts';
import { NO_NOTES, replyFor, sheetFor, type SheetNotes } from './sheets.ts';
import {
  GameTracker,
  NO_MAP_CONTEXT,
  parseLines,
  underfootHere,
  type EngineState,
  type MapContext,
} from './state.ts';

export const GAME_ID = 'dcss';
const FLUSH_TIMEOUT_MS = 8000;
const BUSY_DELAY_MS = 350;
/** The socket path is only a name: the platform layer never opens a real socket. */
const SOCKET = '/tmp/rogue-archive-webtiles.sock';

/** What the client host page (client-host/host.js) offers once loaded. */
interface ClientApi {
  receive(lines: string[]): void;
  key(input: KeyInput): void;
  restart(): void;
  setClasses(classes: string[]): void;
  /** Phones: show or hide the minimap popup; returns whether it is open. */
  toggleMinimap(): boolean;
  relayout(): void;
}

interface ClientBridge {
  send(text: string): void;
  ready(api: ClientApi): void;
  /** What the client host reads from the client's map (monsters in view, underfoot). */
  mapContext(context: MapContext): void;
  /** Phones: the map's remembered zoom (1 = upstream's own size). */
  zoom: number;
  /** Phones: a pinch ended at this zoom. */
  zoomChanged(zoom: number): void;
}

export interface DcssDebugState {
  context: DcssContext | null;
  inGame: boolean;
  player: Record<string, unknown>;
  popups: string[];
  menus: string[];
  inputMode: number;
  /** Monsters in view and what is underfoot, as the client host reported them. */
  map: MapContext;
  /** The latched modifier for the next direction. */
  latch: 'run' | 'attack' | null;
  /** The native dialog on show. */
  sheet: GameSheet | null;
  /** Waiting for a command: the point at which the game in progress can be saved. */
  atCommand: boolean;
  /** What the engine last said of itself (port/rogue-archive-state.cc). */
  engine: EngineState | null;
  /** The client's document (same origin), for tests. */
  document(): Document | null;
  /** Visible text of the client (map excluded), for tests. */
  text(): string;
}

function findFile(files: RuntimeFile[], path: string): RuntimeFile {
  const file = files.find((candidate) => candidate.path === path);
  if (!file) throw new Error(`Runtime manifest is missing ${path}`);
  return file;
}

class DcssAdapter implements GameAdapter {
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
  readonly commands = DCSS_COMMANDS;
  readonly touchLayout = DCSS_TOUCH_LAYOUT;
  readonly settings: readonly GameSettingDescriptor[] = [
    SHEET_SETTING,
    {
      key: 'displayMode',
      label: 'Map display',
      description: 'Tiles, or the classic text characters (glyphs).',
      options: [
        { value: 'tiles', label: 'Tiles' },
        { value: 'glyphs', label: 'Text (glyphs)' },
        { value: 'hybrid', label: 'Hybrid' },
      ],
      default: 'tiles',
      appliesOn: 'next-launch',
    },
  ];
  /** DCSS saves (.cs) load in desktop DCSS of the same version, and back. */
  readonly nativeSaveExtensions = ['.cs'] as const;
  readonly resumeHint =
    'Your game is kept when you leave or close the page: pick your character on the start menu to go on. S saves it and ends the session, as on a desktop.';

  #host: GameHost | null = null;
  #worker: Worker | null = null;
  #frame: HTMLIFrameElement | null = null;
  #client: ClientApi | null = null;
  #mount: HTMLElement | null = null;
  #settings: Record<string, unknown> = {};
  #requestId = 0;
  #pending = new Map<number, (message: FromWorker) => void>();
  #started = false;
  /** Game output that arrived before the client finished loading. */
  #backlog: string[] = [];
  #keyBacklog: KeyInput[] = [];
  #tracker = new GameTracker();
  #log = new MessageLog();
  #layoutSignature = '';
  #busyTimer: ReturnType<typeof setTimeout> | undefined;
  #presentation: Presentation | null = null;
  #hud: DcssHud | null = null;
  #launcher: DcssLauncher | null = null;
  #characters: SavedCharacter[] = [];
  /** A game process is running (the launcher is hidden). */
  #playing = false;
  /** The character being started (shown while DCSS prepares). */
  #launchName = '';
  #version = '';
  #drawer = false;
  /** A latched modifier for the next direction. */
  #latch: 'run' | 'attack' | null = null;
  /** The skill menu, lists and questions as native dialogs. */
  #sheet: GameSheet | null = null;
  #sheetSignature = '';
  /** What the dialog for the open menu keeps itself (sheets.ts). */
  #notes: SheetNotes = NO_NOTES;
  /** Leaving: prompts are answered here, nothing is shown. */
  #leaving = false;
  /** Monsters in view and what is underfoot, read by the client host. */
  #map: MapContext = NO_MAP_CONTEXT;
  #cleanup: (() => void)[] = [];
  readonly debug: DcssDebugState;

  constructor() {
    const tracker = this.#tracker;
    this.debug = {
      map: NO_MAP_CONTEXT,
      latch: null,
      context: null,
      sheet: null,
      get atCommand() {
        return tracker.waiting && !!tracker.engine?.command;
      },
      get engine() {
        return tracker.engine;
      },
      get inGame() {
        return tracker.inGame;
      },
      get player() {
        return { ...tracker.player };
      },
      get popups() {
        return [...tracker.popups];
      },
      get menus() {
        return [...tracker.menus];
      },
      get inputMode() {
        return tracker.inputMode;
      },
      document: () => this.#frame?.contentDocument ?? null,
      text: () => this.#frame?.contentDocument?.body.innerText ?? '',
    };
    Object.defineProperties(this.debug, {
      map: { get: () => ({ ...this.#map }), enumerable: true },
      latch: { get: () => this.#latch, enumerable: true },
    });
  }

  async initialize(host: GameHost, options: InitializeOptions): Promise<void> {
    this.#host = host;
    this.#settings = options.settings;
    this.#mount = options.mount;
    const { runtime, runtimeBaseUrl, signal } = options;
    this.#version = runtime.upstream.tag;

    if (typeof WebAssembly !== 'object' || typeof DecompressionStream !== 'function') {
      throw Object.assign(new Error('This browser does not support WebAssembly.'), { kind: 'unsupported' });
    }
    const url = (file: RuntimeFile) => new URL(file.path, runtimeBaseUrl).href;
    const verified = (path: string) => {
      const file = findFile(runtime.files, path);
      return { url: url(file), file };
    };

    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'dcss' });
    this.#worker = worker;
    const ready = new Promise<void>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<FromWorker>) => {
        const message = event.data;
        if (message.type === 'ready') {
          this.#characters = message.characters;
          resolve();
        } else if (message.type === 'error' && !this.#started) {
          reject(
            Object.assign(new Error(message.error.message), {
              kind: message.error.kind,
              action: message.error.action,
            }),
          );
        }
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
    this.#post({
      type: 'init',
      glue: verified('crawl.mjs'),
      wasm: verified('crawl.wasm.gzip'),
      data: verified('crawl-data.data.gzip'),
    });

    // Upstream's client, in a frame of its own (its scripts and styles stay
    // out of the shell's page). It is same-origin: the bridge is a property.
    const frame = document.createElement('iframe');
    frame.className = 'dcss-client';
    frame.title = 'Dungeon Crawl Stone Soup';
    frame.setAttribute('allow', 'fullscreen');
    frame.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;border:0;display:block;background:#000';
    const clientReady = new Promise<void>((resolve) => {
      const bridge: ClientBridge = {
        send: (text) => this.#send(text),
        ready: (api) => {
          this.#client = api;
          resolve();
        },
        mapContext: (context) => {
          this.#map = context;
          this.#publishContext();
        },
        zoom: Number(this.#settings.mapZoom) || 1,
        zoomChanged: (zoom) => {
          this.#settings = { ...this.#settings, mapZoom: zoom };
          this.#host?.emit({ type: 'setting-changed', key: 'mapZoom', value: zoom });
        },
      };
      (frame as HTMLIFrameElement & { raBridge?: ClientBridge }).raBridge = bridge;
    });
    frame.src = new URL('client/index.html', runtimeBaseUrl).href;
    options.mount.append(frame);
    this.#frame = frame;

    await Promise.all([ready, clientReady]);
    if (signal.aborted) return;
    this.#attachFrameEvents(frame);
    this.#applyPresentation();
    host.emit({ type: 'status', status: { stage: 'ready' } });
  }

  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    this.#showLauncher();
  }

  /** The start screen: continue a saved character or create one (like a WebTiles lobby). */
  #showLauncher(exitReason?: string): void {
    const mount = this.#mount;
    if (!mount) return;
    this.#playing = false;
    this.#launcher ??= new DcssLauncher(mount, this.#version, String(this.#settings.lastName ?? ''), {
      start: (name) => this.#launch(name),
    });
    this.#launcher.show(this.#characters, exitReason);
    this.#publishContext(true);
  }

  #launch(name: string): void {
    this.#leaving = false;
    this.#notes = NO_NOTES;
    this.#launcher?.showPreparing(name);
    this.#launchName = name;
    this.#playing = true;
    this.#settings = { ...this.#settings, lastName: name };
    this.#host?.emit({ type: 'setting-changed', key: 'lastName', value: name });
    const display = String(this.#settings.displayMode ?? 'tiles');
    const args = [
      '-headless',
      '-webtiles-socket',
      SOCKET,
      '-await-connection',
      // A WebTiles server always names the player: that save loads, or a new
      // character with this name is created.
      '-name',
      name,
      '-extra-opt-last',
      `tile_display_mode=${['tiles', 'glyphs', 'hybrid'].includes(display) ? display : 'tiles'}`,
    ];
    this.#post({ type: 'start', args });
    this.#publishContext(true);
    this.#focusClient();
  }

  /** A control message for the game, as upstream's client would send it. */
  #send(text: string): void {
    if (isAnswer(text)) this.#tracker.sent(/"keycode":\s*27\b/.test(text));
    this.#post({ type: 'send', text });
  }

  /** The player's answer in a native dialog, as the keys (or the typed line) DCSS reads. */
  #answerSheet(sheetId: string, answer: GameSheetAnswer): void {
    const sheet = this.#sheet;
    if (!sheet || sheet.id !== sheetId) return;
    const reply = replyFor(sheet, answer, this.#notes);
    if (!reply) return;
    if ('mode' in reply) {
      this.#notes = { ...this.#notes, mode: reply.mode };
      this.#publishSheet();
      return;
    }
    this.#notes = {
      mode: null,
      counts: ('counts' in reply ? reply.counts : undefined) ?? this.#notes.counts,
    };
    if ('line' in reply) {
      // As textinput.js does it: clear the field, then the line with its Enter.
      for (const keycode of [21, 11]) this.#send(JSON.stringify({ msg: 'key', keycode }));
      this.#send(JSON.stringify({ msg: 'text_input', text: `${reply.line}\r` }));
      return;
    }
    if (reply.cursor !== undefined)
      this.#send(JSON.stringify({ msg: 'menu_hover', hover: reply.cursor, mouse: false }));
    for (const keycode of reply.keys) this.#send(JSON.stringify({ msg: 'key', keycode }));
  }

  sendInput(input: GameInput): void {
    if (!this.#playing) return;
    if (input.type === 'sheet') {
      this.#answerSheet(input.sheetId, input.answer);
      return;
    }
    if (input.type === 'key') {
      this.#press(input);
      return;
    }
    if (input.type === 'text') {
      for (const char of input.text) {
        this.#press(keyInput({ key: char === '\n' ? 'Enter' : char }));
      }
      return;
    }
    if (input.type !== 'command') return;
    // Latches for the next direction: Run (Shift) and Attack (Ctrl), one at a time.
    if (input.commandId === 'run' || input.commandId === 'attack') {
      const latch = input.commandId;
      this.#latch = this.#latch === latch ? null : latch;
      this.#publishContext(true);
      return;
    }
    if (input.commandId.startsWith(KEY)) {
      const spec = keySpec(input.commandId);
      if (spec) this.#press(keyInput(spec));
      return;
    }
    if (input.commandId.startsWith(TYPE)) {
      for (const key of input.commandId.slice(TYPE.length)) this.#press(keyInput({ key }));
      this.#press(keyInput({ key: 'Enter' }));
      return;
    }
    const command = findCommand(input.commandId);
    if (!command) return;
    let spec = command.keys;
    if (this.#latch && command.id.startsWith('move-')) {
      spec = latchedMove(command.id, this.#latch) ?? spec;
      this.#latch = null;
      this.#publishContext(true);
    }
    this.#press(keyInput(spec));
  }

  #press(input: KeyInput): void {
    if (!this.#client) {
      this.#keyBacklog.push(input);
      return;
    }
    // The client's own field for a typed answer is under the dialog, without the focus.
    if (this.#sheet && this.#tracker.input && input.key === 'Escape') {
      this.#send('{"msg":"key","keycode":27}');
      return;
    }
    this.#client.key(input);
  }

  /**
   * To a point where DCSS waits for a command, and can save: menus, questions
   * and descriptions are left with Escape, --more-- continued.
   */
  async #toCommand(): Promise<boolean> {
    this.#leaving = true;
    this.#publishSheet();
    for (let i = 0; i < 20 && this.#playing && !this.debug.atCommand; i++) {
      if (this.#tracker.waiting) this.#send('{"msg":"key","keycode":27}');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return this.debug.atCommand;
  }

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
    this.#applyPresentation();
    if (this.#tracker.waiting) this.#publishSheet();
  }

  /** The status band grows with the lights it shows: the client starts below it. */
  #updateHud(): void {
    const hud = this.#hud;
    if (!hud) return;
    const before = Math.round(hud.height);
    hud.update(this.#tracker.player);
    if (Math.round(hud.height) !== before) this.#applyPresentation();
  }

  /** Phone layout: the status band on top, the client in the space the controls leave. */
  #applyPresentation(): void {
    const frame = this.#frame;
    const mount = this.#mount;
    if (!frame || !mount) return;
    const presentation = this.#presentation;
    const compact = !!presentation?.compact;
    if (!compact) {
      this.#hud?.destroy();
      this.#hud = null;
      this.#drawer = false;
      frame.style.inset = '0';
      frame.style.width = frame.style.height = '100%';
    } else {
      if (!this.#hud) {
        this.#hud = new DcssHud(
          mount,
          () => this.#setDrawer(!this.#drawer),
          () => this.#hud?.setMapOpen(this.#client?.toggleMinimap() ?? false),
        );
      }
      const rect = mount.getBoundingClientRect();
      const portrait = rect.height > rect.width;
      this.#hud.setReserve(presentation.topRightReserve ?? 0, portrait);
      this.#hud.update(this.#tracker.player);
      this.#hud.setExpanded(this.#drawer);
      const insets = presentation.insets;
      const top = Math.round(this.#hud.height);
      const left = Math.round(insets.left);
      const right = Math.round(insets.right);
      const bottom = Math.round(insets.bottom);
      // An iframe is a replaced element: with width/height "auto" it would take
      // its default 300x150 size, not the space between the insets.
      frame.style.inset = `${top}px auto auto ${left}px`;
      frame.style.width = `calc(100% - ${left + right}px)`;
      frame.style.height = `calc(100% - ${top + bottom}px)`;
    }
    this.#setClasses();
  }

  /** What the client's styles follow: phone layout, the stats drawer, a native dialog over its own. */
  #setClasses(): void {
    const compact = !!this.#presentation?.compact;
    this.#client?.setClasses(
      [compact ? 'compact' : '', compact && this.#drawer ? 'drawer' : '', this.#sheet ? 'sheet' : ''].filter(
        Boolean,
      ),
    );
  }

  /** Dialogs for lists and questions are on (the setting, or a phone's default). */
  #sheets(): boolean {
    return wantsSheets(
      this.#settings[SHEET_SETTING.key] ?? SHEET_SETTING.default,
      this.#presentation?.compact ?? false,
    );
  }

  /** Shows, updates or closes the native dialog for what the game waits for. */
  #publishSheet(): void {
    const sheet =
      this.#playing && !this.#leaving ? sheetFor(this.#tracker, this.#sheets(), this.#notes) : null;
    const signature = sheet ? JSON.stringify(sheet) : '';
    if (signature === this.#sheetSignature) return;
    const covered = !!this.#sheet !== !!sheet;
    this.#sheetSignature = signature;
    this.#sheet = sheet;
    this.debug.sheet = sheet;
    if (covered) this.#setClasses();
    this.#host?.emit({ type: 'sheet', sheet });
  }

  /** Phones: the stats panel opens over the map; the client re-fits around it. */
  #setDrawer(open: boolean): void {
    this.#drawer = open;
    this.#applyPresentation();
    this.#client?.relayout();
  }

  applySetting(key: string, value: string | number): void {
    this.#settings = { ...this.#settings, [key]: value };
    if (key === SHEET_SETTING.key && this.#tracker.waiting) this.#publishSheet();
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
    if (this.#started) {
      try {
        // The game in progress is kept as it is now.
        if (this.#playing && this.#tracker.inGame && !this.#tracker.gameOver) await this.#toCommand();
        await this.persist();
      } catch (error) {
        this.#host?.logger.warn('Could not persist before shutdown', error);
      }
    }
    worker.terminate();
    this.#worker = null;
    for (const cleanup of this.#cleanup.splice(0)) cleanup();
    clearTimeout(this.#busyTimer);
    this.#hud?.destroy();
    this.#hud = null;
    this.#launcher?.destroy();
    this.#launcher = null;
    this.#frame?.remove();
    this.#frame = null;
    this.#client = null;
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

  #onWorkerMessage(message: FromWorker): void {
    const host = this.#host;
    switch (message.type) {
      case 'messages':
        this.#observe(message.lines);
        if (this.#client) {
          if (this.#backlog.length) this.#client.receive(this.#backlog.splice(0));
          this.#client.receive(message.lines);
          for (const key of this.#keyBacklog.splice(0)) this.#client.key(key);
        } else {
          this.#backlog.push(...message.lines);
        }
        break;
      case 'waiting':
        this.#tracker.engineWaits(message.state);
        if (this.#tracker.context() === 'map') this.#notes = NO_NOTES;
        this.#publishContext();
        this.#publishSheet();
        break;
      case 'game-over':
        this.#tracker.apply({ msg: 'dump' });
        this.#publishContext();
        break;
      case 'status':
        host?.emit({ type: 'status', status: message.status });
        break;
      case 'error':
        if (this.#started) host?.emit({ type: 'error', error: message.error });
        break;
      case 'exit':
        // The game process ended; the worker has a fresh one ready.
        this.#tracker.reset();
        this.#map = NO_MAP_CONTEXT;
        this.#latch = null;
        this.#playing = false;
        this.#publishSheet();
        this.#client?.restart();
        this.#characters = message.characters;
        this.#showLauncher(message.reason);
        host?.logger.info(
          `Game process ended (${message.reason}${message.message ? `: ${message.message}` : ''})`,
        );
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
      case 'ready':
        break;
      case 'characters':
        this.#characters = message.characters;
        if (this.#launcher?.visible) this.#launcher.show(this.#characters);
        break;
    }
  }

  /** Follows the game's output for the shell: context, status, message log. */
  #observe(lines: string[]): void {
    let changed = false;
    for (const message of parseLines(lines)) {
      if (this.#tracker.apply(message)) changed = true;
      if (message.msg === 'msgs') {
        const update = this.#log.apply(
          message as { messages?: GameMessage[]; rollback?: number; old_msgs?: number },
        );
        if (update) {
          this.#host?.emit({ type: 'message-log', reset: update.reset, entries: update.entries });
          changed = true;
        }
      }
    }
    if (!changed) return;
    this.#updateHud();
    this.#publishContext();
  }

  /**
   * Publishes the controls for what the game is waiting for. Brief "busy"
   * moments (the game working between inputs) are debounced so the dock does
   * not flicker during runs, travel and animations.
   */
  #publishContext(force = false): void {
    const context = this.#playing ? this.#tracker.context() : 'launcher';
    clearTimeout(this.#busyTimer);
    if (context === 'busy' && !force) {
      this.#busyTimer = setTimeout(() => {
        this.#emitContext('busy');
        // (The game has gone on: nothing it asked is still open.)
        this.#publishSheet();
      }, BUSY_DELAY_MS);
      return;
    }
    this.#emitContext(context, force);
  }

  #emitContext(context: DcssContext, force = false): void {
    this.debug.context = context;
    // Cover the client with a progress screen until DCSS shows something.
    if (this.#playing) {
      if (context === 'loading') this.#launcher?.showPreparing(this.#launchName);
      else if (this.#launcher?.preparing) this.#launcher.hide();
    }
    const layout = controlsFor(context, this.#controlState());
    const signature = JSON.stringify([context, layout]);
    if (signature === this.#layoutSignature && !force) return;
    this.#layoutSignature = signature;
    this.#host?.emit({ type: 'touch-layout', layout, context });
    this.#host?.emit({
      type: 'input-context',
      context: {
        textEntry: context === 'text' || context === 'start' || context === 'prompt',
        mode: context,
      },
    });
  }

  #controlState(): ControlState {
    const tracker = this.#tracker;
    const player = tracker.player;
    return {
      hp: player.hp ?? 0,
      hpMax: player.hp_max ?? 0,
      run: this.#latch === 'run',
      attack: this.#latch === 'attack',
      map: { ...this.#map, underfoot: underfootHere(this.#map, player.place) },
      quiver: player.quiver_desc,
      escape: tracker.orb || tracker.zotLow,
      caster: tracker.caster,
      ...(tracker.carried ? { carried: tracker.carried } : {}),
      ...(tracker.engine?.command ? { here: tracker.engine } : {}),
      pages: tracker.engine?.pages,
      popup: this.#popupState(),
      prompt: tracker.prompt,
      casting: tracker.casting,
      menu: tracker.menu,
      statPrompt: tracker.statPrompt,
      startKeys: tracker.startKeys,
      confirmWord: tracker.confirmWord,
    };
  }

  /** What the innermost popup offers: its "actions", or the keys its page names. */
  #popupState(): ControlState['popup'] {
    const tracker = this.#tracker;
    const popup = tracker.popup;
    const type = tracker.popups[tracker.popups.length - 1];
    if (!popup || !type) return null;
    return {
      type,
      keys: [...tracker.popupActions, ...parseKeyHelp(popup.more), ...parseTextKeys(popup.text)],
      altar: popup.is_altar === true,
      asks: type === 'describe-god' && typeof popup.prompt === 'string' && popup.prompt !== '',
    };
  }

  #focusClient(): void {
    this.#frame?.contentWindow?.focus();
  }

  #attachFrameEvents(frame: HTMLIFrameElement): void {
    // The client fits itself to its window: resize it with the frame.
    const observer = new ResizeObserver(() => this.#client?.relayout());
    observer.observe(frame);
    this.#cleanup.push(() => observer.disconnect());
  }
}

export function createAdapter(): GameAdapter & { readonly debug: DcssDebugState } {
  return new DcssAdapter();
}

const module: GameModule = { createAdapter };
export default module;
