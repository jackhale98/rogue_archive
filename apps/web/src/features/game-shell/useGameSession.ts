import type { CatalogGame } from '@rogue-archive/catalog';
import {
  GAME_API_VERSION,
  LifecycleMachine,
  domKeyToInput,
  type GameAdapter,
  type GameEvent,
  type GameHost,
  type GameSheet,
  type GameSheetAnswer,
  type InputContext,
  type RuntimeStatus,
  type LogEntry,
  type TouchControlLayout,
  SHELL_COMMAND,
} from '@rogue-archive/game-api';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { loadAdapterModule } from '../../app/adapters.ts';
import { gameSettingsScope } from '../../app/settings.tsx';
import { getStore } from '../../app/store.ts';
import { completeOffline } from '../offline/offline-store.ts';
import { forgetRuntime } from '../offline/runtime-cache.ts';
import { toShellError, type ShellError } from './errors.ts';
import { acquireGameLock, trackStopping } from './game-lock.ts';
import { loadRuntime, type LoadedRuntime } from './runtime.ts';
import { markSession } from './session-marker.ts';

export type SessionPhase =
  | 'loading'
  | 'running'
  | 'error'
  | 'exited'
  /** Another tab is playing this game. */
  | 'elsewhere'
  /** Another tab took the game over from this one. */
  | 'moved';

export interface GameSession {
  phase: SessionPhase;
  status: RuntimeStatus;
  /** Game files are coming from the network, not only from this device. */
  downloading: boolean;
  error: ShellError | null;
  inputContext: InputContext;
  adapter: GameAdapter | null;
  runtime: LoadedRuntime | null;
  settings: Record<string, unknown>;
  /** Current touch controls, updated by the adapter as the game's context changes. */
  touchLayout: TouchControlLayout | null;
  touchContext: string;
  /** The game's message history, oldest first (capped). */
  log: LogEntry[];
  /** The game's own screen to show as a dialog, while the engine has it open. */
  sheet: GameSheet | null;
  /** Increments when the game asks the shell to open the log. */
  logRequests: number;
}

/** What the page does with a session. */
export interface SessionControls {
  answerSheet(sheetId: string, answer: GameSheetAnswer): void;
  changeSetting(key: string, value: string | number): void;
}

export interface SessionStart {
  /** Goes up to start again (after an error, or to take the game over). */
  attempt: number;
  /** Take the game from another tab that has it open. */
  takeOver: boolean;
  /** Chosen just now, over the stored settings. */
  settings?: Record<string, string | number>;
  /** False while the player is still being asked something first. */
  enabled: boolean;
}

/** How long a game may take to write its files and stop before the next session goes ahead. */
const STOP_MS = 20_000;
/** A game that crashed may never answer. */
const FAILED_STOP_MS = 3000;

/** When to look whether a game is all on this device: once started, and when a large file may still be being written. */
const COMPLETE_AFTER_MS = [8_000, 60_000];

const MAX_LOG_ENTRIES = 1000;

/** Merges log updates: known ids are replaced in place, new ids appended. */
export function mergeLog(current: LogEntry[], reset: boolean, entries: LogEntry[]): LogEntry[] {
  const next = reset ? [] : current.slice();
  const index = new Map(next.map((entry, i) => [entry.id, i]));
  for (const entry of entries) {
    const at = index.get(entry.id);
    if (at === undefined) {
      index.set(entry.id, next.length);
      next.push(entry);
    } else {
      next[at] = entry;
    }
  }
  return next.length > MAX_LOG_ENTRIES ? next.slice(next.length - MAX_LOG_ENTRIES) : next;
}

const INITIAL: GameSession = {
  phase: 'loading',
  status: { stage: 'idle', detail: 'Preparing' },
  downloading: false,
  error: null,
  inputContext: { textEntry: false },
  adapter: null,
  runtime: null,
  settings: {},
  touchLayout: null,
  touchContext: 'title',
  log: [],
  sheet: null,
  logRequests: 0,
};

/** What a focused button takes itself. The rest is the game's, so a key right after a dialog closed is not lost. */
const BUTTON_KEYS = new Set(['Enter', ' ', 'Tab']);

/** Whether a keystroke belongs to the shell (menus, the on-screen keyboard), not the game. */
function isForShell({ target, key }: KeyboardEvent): boolean {
  if (!(target instanceof HTMLElement)) return false;
  // The on-screen keyboard field forwards its own input; don't send keys twice.
  if (target.closest('[data-shell-keyboard]')) return true;
  return (
    target.matches('input, textarea, select, [contenteditable="true"]') ||
    // Wherever the focus is: Tab can leave a dialog's last button for the page behind it.
    document.querySelector('dialog[open]') !== null ||
    (target.matches('button') && BUTTON_KEYS.has(key))
  );
}

/**
 * Runs one game session: fetch the runtime manifest, load the adapter,
 * initialize, start, route input, persist on hide, and shut down cleanly.
 */
export function useGameSession(
  game: CatalogGame,
  mountRef: RefObject<HTMLDivElement | null>,
  { attempt, takeOver, settings: chosen, enabled }: SessionStart,
): GameSession & SessionControls {
  const [session, setSession] = useState<GameSession>(INITIAL);
  const adapterRef = useRef<GameAdapter | null>(null);
  /** The sheet the engine has open right now (ahead of React's state). */
  const sheetRef = useRef<GameSheet | null>(null);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !game.adapter || !enabled) return;
    const controller = new AbortController();
    const lifecycle = new LifecycleMachine();
    let adapter: GameAdapter | null = null;
    const update = (patch: Partial<GameSession>) => {
      if (!controller.signal.aborted) setSession((current) => ({ ...current, ...patch }));
    };
    const showSheet = (sheet: GameSheet | null) => {
      if (controller.signal.aborted) return;
      sheetRef.current = sheet;
      update({ sheet });
    };
    sheetRef.current = null;
    setSession(INITIAL);

    const fail = (error: unknown) => {
      if (controller.signal.aborted) return;
      console.error(error);
      const wasRunning = lifecycle.state === 'running';
      if (lifecycle.can('fail')) lifecycle.transition('fail');
      showSheet(null);
      const shown = toShellError(error);
      // Otherwise the same damaged file comes back from the cache every time.
      if (shown.kind === 'integrity') void forgetRuntime(game.id);
      update({ phase: 'error', error: { ...shown, wasRunning }, status: { stage: 'error' } });
    };

    const host: GameHost = {
      emit(event: GameEvent) {
        switch (event.type) {
          case 'status':
            if (lifecycle.state !== 'running') update({ status: event.status });
            break;
          case 'error':
            fail(event.error);
            break;
          case 'message-log':
            if (!controller.signal.aborted) {
              setSession((current) => ({
                ...current,
                log: mergeLog(current.log, event.reset, event.entries),
              }));
            }
            break;
          case 'shell-command':
            if (event.command === SHELL_COMMAND.log && !controller.signal.aborted) {
              setSession((current) => ({ ...current, logRequests: current.logRequests + 1 }));
            }
            break;
          case 'touch-layout':
            update({ touchLayout: event.layout, touchContext: event.context });
            break;
          case 'sheet':
            showSheet(event.sheet);
            break;
          case 'input-context':
            update({ inputContext: event.context });
            break;
          case 'setting-changed':
            if (!controller.signal.aborted)
              setSession((current) => ({
                ...current,
                settings: { ...current.settings, [event.key]: event.value },
              }));
            void getStore().then((store) =>
              store?.setSetting(gameSettingsScope(game.id), event.key, event.value),
            );
            break;
          case 'exit':
            if (lifecycle.can('stop')) lifecycle.transition('stop');
            showSheet(null);
            update({ phase: 'exited' });
            break;
          case 'message':
          case 'save-state':
            break;
        }
      },
      logger: {
        debug: (...args) => import.meta.env.DEV && console.debug(`[${game.id}]`, ...args),
        info: (...args) => console.info(`[${game.id}]`, ...args),
        warn: (...args) => console.warn(`[${game.id}]`, ...args),
        error: (...args) => console.error(`[${game.id}]`, ...args),
      },
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (!adapter || lifecycle.state !== 'running' || isForShell(event)) return;
      const input = domKeyToInput(event);
      if (!input) return;
      event.preventDefault();
      adapter.sendInput(input);
    };
    // The service worker says when a game file is not on this device; without one, none are.
    const worker = navigator.serviceWorker as ServiceWorkerContainer | undefined;
    const onWorkerMessage = ({ data }: MessageEvent<{ type?: string; gameId?: string } | null>) => {
      if (data?.type === 'downloading' && data.gameId === game.id) update({ downloading: true });
    };
    /** Then it is there for the next time, and for playing without a connection. */
    let completing: ReturnType<typeof setTimeout> | undefined;
    const complete = (runtime: LoadedRuntime, [wait, ...later]: readonly number[]) => {
      if (wait === undefined) return;
      completing = setTimeout(() => {
        void completeOffline(game, runtime)
          .catch(() => true)
          .then((done) => {
            if (!done && !controller.signal.aborted) complete(runtime, later);
          });
      }, wait);
    };
    const onVisibility = () => adapter?.setVisible?.(document.visibilityState === 'visible');
    const onPageHide = () => void adapter?.persist().catch(() => undefined);
    // Desktop: closing the tab or the window asks first, as leaving does.
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const prompt = lifecycle.state === 'running' ? adapter?.exitPrompt?.() : null;
      if (prompt && !prompt.saved) event.preventDefault();
    };
    let endMarker: (() => void) | null = null;
    const stopListening = () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
      worker?.removeEventListener('message', onWorkerMessage);
      clearTimeout(completing);
      endMarker?.();
      endMarker = null;
    };
    let stopped: Promise<void> | null = null;
    /** Stops the game, which writes its files before it goes. */
    const stop = (): Promise<void> => {
      stopped ??= (async () => {
        const limit = lifecycle.state === 'failed' ? FAILED_STOP_MS : STOP_MS;
        const stopping = adapter;
        adapter = null;
        adapterRef.current = null;
        if (lifecycle.can('stop')) lifecycle.transition('stop');
        if (stopping) {
          await Promise.race([
            stopping.shutdown().catch((error: unknown) => host.logger.warn('Shutdown failed', error)),
            new Promise((resolve) => setTimeout(resolve, limit)),
          ]);
        }
        if (lifecycle.can('stopped')) lifecycle.transition('stopped');
      })();
      return stopped;
    };
    /** Then lets another tab, or the next session here, have the game. */
    const stopAndRelease = () => stop().finally(() => locking.then((lock) => lock?.release()));

    const locking = acquireGameLock(game.id, {
      takeOver,
      onRequest() {
        if (controller.signal.aborted) return;
        stopListening();
        showSheet(null);
        update({ phase: 'moved' });
        // Ends a game that is still loading, too.
        controller.abort();
        void stopAndRelease();
      },
      onStolen() {
        // This tab slept while another took the game: whatever it would write
        // now is older than what is stored. A fresh page writes nothing.
        stopListening();
        window.location.reload();
      },
    });
    // Handled below; here only so that a refusal is never "unhandled".
    locking.catch(() => undefined);

    void (async () => {
      try {
        if (!(await locking)) {
          update({ phase: 'elsewhere' });
          return;
        }
        if (controller.signal.aborted) return;
        endMarker = markSession(game.id);
        update({
          status: { stage: 'downloading', detail: 'Fetching game manifest' },
          downloading: !worker?.controller,
        });
        const [runtime, module, store] = await Promise.all([
          loadRuntime(game, controller.signal),
          loadAdapterModule(game.adapter!),
          getStore(),
        ]);
        if (controller.signal.aborted) return;
        adapter = module.createAdapter();
        if (adapter.apiVersion !== GAME_API_VERSION)
          throw new Error(`Adapter API ${adapter.apiVersion} is not supported.`);
        adapterRef.current = adapter;
        const settings = { ...(await store?.getSettings(gameSettingsScope(game.id))), ...chosen };
        update({ adapter, runtime, settings, touchLayout: adapter.touchLayout ?? null });

        lifecycle.transition('initialize');
        await adapter.initialize(host, {
          mount,
          runtimeBaseUrl: runtime.baseUrl,
          runtime: runtime.manifest,
          settings,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        lifecycle.transition('initialized');
        lifecycle.transition('start');
        await adapter.start();
        update({ phase: 'running', status: { stage: 'running' } });
        void store?.recordRecentGame(game.id);
        complete(runtime, COMPLETE_AFTER_MS);
        if (import.meta.env.DEV || new URLSearchParams(window.location.search).has('debug')) {
          // For tests: `emit` shows any layout or sheet, `sheet` is the one on show.
          (window as unknown as { __rogueArchive?: unknown }).__rogueArchive = {
            adapter,
            runtime,
            emit: (event: GameEvent) => host.emit(event),
            get sheet() {
              return sheetRef.current;
            },
          };
        }
      } catch (error) {
        fail(error);
      }
    })();

    worker?.addEventListener('message', onWorkerMessage);
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      controller.abort();
      stopListening();
      // The next game's tests must not read this one's.
      delete (window as unknown as { __rogueArchive?: unknown }).__rogueArchive;
      trackStopping(game.id, stopAndRelease());
    };
  }, [game, mountRef, attempt, takeOver, chosen, enabled]);

  /** The player's answer, unless the engine has moved on from that sheet. */
  const answerSheet = useCallback((sheetId: string, answer: GameSheetAnswer) => {
    if (sheetRef.current?.id !== sheetId) return;
    adapterRef.current?.sendInput({ type: 'sheet', sheetId, answer });
  }, []);

  const changeSetting = useCallback(
    (key: string, value: string | number) => {
      setSession((current) => ({ ...current, settings: { ...current.settings, [key]: value } }));
      adapterRef.current?.applySetting?.(key, value);
      void getStore().then((store) => store?.setSetting(gameSettingsScope(game.id), key, value));
    },
    [game],
  );

  return { ...session, answerSheet, changeSetting };
}
