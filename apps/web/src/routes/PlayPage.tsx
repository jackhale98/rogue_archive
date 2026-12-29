import { SHELL_COMMAND, type GameExitPrompt } from '@rogue-archive/game-api';
import { useCallback, useEffect, useRef, useState } from 'react';
import { gamesById } from '../app/catalog.ts';
import { requestDurableStorage } from '../app/durable-storage.ts';
import { href, leaveTo, setNavigationBlocker } from '../app/router.ts';
import { siteUpdated } from '../app/service-worker.ts';
import { useSettings } from '../app/settings.tsx';
import { ErrorView } from '../features/game-shell/ErrorView.tsx';
import { GameSheetDialog } from '../features/game-shell/GameSheet.tsx';
import { ExitDialog } from '../features/game-shell/ExitDialog.tsx';
import { LoadingView } from '../features/game-shell/LoadingView.tsx';
import { MessageLog } from '../features/game-shell/MessageLog.tsx';
import { exportSaves } from '../features/game-shell/save-transfer.ts';
import { clearMarker, lastInterruption } from '../features/game-shell/session-marker.ts';
import { CrashedView, OtherTabView } from '../features/game-shell/SessionViews.tsx';
import { ShellMenu, type MenuSection } from '../features/game-shell/ShellMenu.tsx';
import { ActionDock, ThumbPad } from '../features/game-shell/TouchControls.tsx';
import { useGameSession, type SessionStart } from '../features/game-shell/useGameSession.ts';
import { VirtualKeyboard, type VirtualKeyboardHandle } from '../features/game-shell/VirtualKeyboard.tsx';
import '../styles/shell.css';

function useCoarsePointer(): boolean {
  const query = '(pointer: coarse)';
  const [coarse, setCoarse] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = () => setCoarse(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return coarse;
}

function canFullscreen(): boolean {
  return typeof document.documentElement.requestFullscreen === 'function';
}

/** The caller (App) has checked that the game can be played. */
export function PlayPage({ gameId }: { gameId: string }) {
  // The page was open while the site was updated: start from a fresh one,
  // which nothing is lost by, as no game runs yet.
  const [stale] = useState(siteUpdated);
  useEffect(() => {
    if (stale) window.location.reload();
  }, [stale]);
  if (stale) return <div className="play" />;
  return <GameShell key={gameId} gameId={gameId} />;
}

/** Phones: small screens where the shell places its controls over or beside the game and the game may use a compact layout. */
function useCompactViewport(enabled: boolean): boolean {
  const check = () => enabled && Math.min(window.innerWidth, window.innerHeight) < 600;
  const [compact, setCompact] = useState(check);
  useEffect(() => {
    const onResize = () => setCompact(check());
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
  return compact;
}

function usePortrait(): boolean {
  const query = '(orientation: portrait)';
  const [portrait, setPortrait] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = () => setPortrait(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return portrait;
}

/** Drawn rather than typed: phones show some of these characters as emoji, or not at all. */
function ToolIcon({ name }: { name: keyof typeof TOOL_ICONS }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={TOOL_ICONS[name]} />
    </svg>
  );
}

const TOOL_ICONS = {
  zoom: 'M4 14 14 4M9.5 4H14v4.5M8.5 14H4V9.5',
  keyboard: 'M1.5 4.5h15v9h-15zM4.5 7.5h0M7.5 7.5h0M10.5 7.5h0M13.5 7.5h0M5.5 10.8h7',
  fullscreen: 'M6.5 2.5h-4v4M11.5 2.5h4v4M6.5 15.5h-4v-4M11.5 15.5h4v-4',
  log: 'M3 4.5h12M3 9h9M3 13.5h11',
};

/** How long a game's own save and quit may take before the shell gives up waiting. */
const EXIT_TIMEOUT_MS = 30_000;

function GameShell({ gameId }: { gameId: string }) {
  const game = gamesById.get(gameId)!;
  const mountRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const keyboardRef = useRef<VirtualKeyboardHandle>(null);
  // How the last session in this tab ended, if not by leaving.
  const [interruption, setInterruption] = useState(() => lastInterruption(gameId));
  const [start, setStart] = useState<Omit<SessionStart, 'enabled'>>({ attempt: 0, takeOver: false });
  const session = useGameSession(game, mountRef, { ...start, enabled: interruption !== 'crashed' });
  const { settings } = useSettings();
  const coarse = useCoarsePointer();
  /** The open part of the game's menu; null while it is closed. */
  const [menu, setMenu] = useState<MenuSection | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [viewLabel, setViewLabel] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  /** Asked before leaving a game in progress. */
  const [exitPrompt, setExitPrompt] = useState<GameExitPrompt | null>(null);
  const [exitBusy, setExitBusy] = useState<string | null>(null);
  const [exitError, setExitError] = useState<string | null>(null);
  const showTouch = settings.touchControls === 'always' || (settings.touchControls === 'auto' && coarse);
  const compact = useCompactViewport(showTouch);
  const portrait = usePortrait();
  const { adapter, phase, runtime } = session;
  const running = phase === 'running' && adapter !== null;
  const layout = session.touchLayout;
  /** One dialog at a time: the shell's own (menu, log, leaving) go before the game's screens. */
  const sheet = running && !menu && !logOpen && !exitPrompt && !leaving ? session.sheet : null;
  const hapticsEnabled = settings.haptics === 'on';
  /** Phones held sideways: the dock, and the pad under the tools, in rails beside the game. */
  const rails = compact && !portrait;

  useEffect(() => {
    document.title = `${game.title} · Rogue Archive`;
  }, [game]);

  // Saves live in this browser: once a game runs, ask it not to clear them to free space.
  useEffect(() => {
    if (running) void requestDurableStorage();
  }, [running]);

  // Tell the adapter how it is presented, and which edges our controls cover.
  // Phones held sideways put the controls in rails beside the game, so there
  // is nothing to avoid; upright, they float over the bottom of the game and
  // the tools over its top-right corner.
  useEffect(() => {
    if (!running || !adapter.setPresentation) return;
    const stage = stageRef.current;
    const measure = () => {
      if (!compact || !stage) {
        adapter.setPresentation!({ compact: false, insets: { top: 0, right: 0, bottom: 0, left: 0 } });
        return;
      }
      if (rails) {
        adapter.setPresentation!({ compact: true, insets: { top: 0, right: 0, bottom: 0, left: 0 } });
        return;
      }
      // From the stage's bottom edge to the highest control: the controls'
      // margin and the safe area below them are covered too.
      const { bottom, right } = stage.getBoundingClientRect();
      const tools = stage.querySelector('.play__float--tools')?.getBoundingClientRect();
      const tops = ['.play__dock', '.play__pad']
        .map((selector) => stage.querySelector(selector)?.getBoundingClientRect())
        .filter((rect): rect is DOMRect => !!rect && rect.height > 0)
        .map((rect) => rect.top);
      adapter.setPresentation!({
        compact: true,
        insets: {
          top: 0,
          right: 0,
          bottom: tops.length > 0 ? Math.max(0, Math.ceil(bottom - Math.min(...tops))) : 0,
          left: 0,
        },
        topRightReserve: tools ? Math.ceil(right - tools.left) + 4 : 0,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (stage) observer.observe(stage);
    return () => observer.disconnect();
  }, [running, adapter, compact, rails, layout]);

  /** The game's page: where leaving goes. Back does not lead into a game that was left. */
  const toGamePage = useCallback(() => {
    clearMarker();
    leaveTo(`/games/${game.id}`);
  }, [game.id]);

  const leave = useCallback(async () => {
    if (leaving) return;
    setLeaving(true);
    setMenu(null);
    try {
      await adapter?.persist();
    } catch {
      // The session cleanup retries on shutdown; never trap the player here.
    }
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    toGamePage();
  }, [adapter, toGamePage, leaving]);

  /** Leaving: with a game in progress, first ask how (save and quit, or not). */
  const requestLeave = useCallback(() => {
    setMenu(null);
    const prompt = phase === 'running' ? (adapter?.exitPrompt?.() ?? null) : null;
    if (!prompt || prompt.options.length === 0) {
      void leave();
      return;
    }
    setExitError(null);
    setExitPrompt(prompt);
  }, [adapter, phase, leave]);

  const chooseExit = useCallback(
    async (optionId: string) => {
      if (!adapter || exitBusy) return;
      setExitBusy(optionId);
      setExitError(null);
      try {
        await Promise.race([
          adapter.exitWith?.(optionId),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('The game did not finish in time.')), EXIT_TIMEOUT_MS),
          ),
        ]);
      } catch (error) {
        setExitBusy(null);
        setExitError(
          `${error instanceof Error ? error.message : String(error)} Your game is still running: try again, or keep playing.`,
        );
        return;
      }
      setExitPrompt(null);
      setExitBusy(null);
      await leave();
    },
    [adapter, exitBusy, leave],
  );

  useEffect(() => {
    if (phase === 'exited') toGamePage();
  }, [phase, toGamePage]);

  // Give keyboard focus back to the game after shell UI (menu, toolbar) is used,
  // so the next keystroke goes to the game rather than the last button pressed.
  // (A game with a page of its own is an iframe: it reads its keys itself.)
  const focusGame = () => {
    mountRef.current
      ?.querySelector<HTMLElement>('canvas, iframe, [tabindex]')
      ?.focus({ preventScroll: true });
  };

  const closeExit = () => {
    setExitPrompt(null);
    // Once the dialog is gone: nothing behind it takes the focus before.
    requestAnimationFrame(focusGame);
  };

  // The browser's Back (and iOS's swipe) does what Back means here: it closes
  // what is open over the game, then asks before leaving a game in progress.
  const { answerSheet } = session;
  const onBack = (): boolean => {
    if (leaving) return false;
    if (exitPrompt) {
      if (!exitBusy) closeExit();
      return true;
    }
    if (menu || logOpen) {
      setMenu(null);
      setLogOpen(false);
      return true;
    }
    if (sheet && sheet.cancel !== null) {
      answerSheet(sheet.id, { type: 'cancel' });
      return true;
    }
    const prompt = adapter?.exitPrompt?.() ?? null;
    if (!prompt || prompt.options.length === 0) return false;
    setExitError(null);
    setExitPrompt(prompt);
    return true;
  };
  const back = useRef(onBack);
  useEffect(() => {
    back.current = onBack;
  });
  useEffect(() => {
    if (!running) return;
    return setNavigationBlocker(() => back.current());
  }, [running]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => undefined);
  };

  // The game can ask for the log (e.g. tapping its message area).
  const [handledLogRequests, setHandledLogRequests] = useState(0);
  if (session.logRequests !== handledLogRequests) {
    setHandledLogRequests(session.logRequests);
    if (session.logRequests > 0) setLogOpen(true);
  }

  const onShellCommand = (command: string): boolean => {
    if (command === SHELL_COMMAND.log) {
      setLogOpen(true);
      return true;
    }
    if (command === SHELL_COMMAND.palette) {
      setMenu('commands');
      return true;
    }
    if (command === SHELL_COMMAND.keyboard) {
      keyboardRef.current?.open();
      return true;
    }
    return false;
  };

  const tools = (
    <>
      {running && adapter.cycleView && !compact ? (
        <button
          type="button"
          className="tool-button"
          onClick={() => {
            setViewLabel(adapter.cycleView!());
            focusGame();
          }}
          aria-label="Change zoom"
        >
          <ToolIcon name="zoom" />
          <span className="tool-button__label">{viewLabel ?? 'Zoom'}</span>
        </button>
      ) : null}
      {running ? (
        <button
          type="button"
          className="tool-button"
          onClick={() => keyboardRef.current?.open()}
          aria-label="Open keyboard"
          // Highlighted (without moving the layout) while the game accepts typed text.
          data-attention={session.inputContext.textEntry ? 'true' : undefined}
        >
          <ToolIcon name="keyboard" />
          <span className="tool-button__label">Keyboard</span>
        </button>
      ) : null}
      {canFullscreen() ? (
        <button
          type="button"
          className="tool-button"
          onClick={() => {
            toggleFullscreen();
            focusGame();
          }}
          aria-label="Toggle full screen"
        >
          <ToolIcon name="fullscreen" />
          <span className="tool-button__label">Full screen</span>
        </button>
      ) : null}
      {running ? (
        <button
          type="button"
          className="tool-button"
          onClick={() => setLogOpen(true)}
          aria-label="Message log"
        >
          <ToolIcon name="log" />
          <span className="tool-button__label">Log</span>
        </button>
      ) : null}
      {running ? (
        <button
          type="button"
          className="tool-button tool-button--primary"
          onClick={() => setMenu('preferences')}
          aria-haspopup="dialog"
          aria-label="Menu"
        >
          {/* A gear, so it reads as settings and is distinct from the log's lines. */}
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          <span className="tool-button__label">Menu</span>
        </button>
      ) : null}
    </>
  );

  const backLink = (
    <a
      className="play__back"
      href={href(`/games/${game.id}`)}
      aria-label="Back to library"
      onClick={(event) => {
        event.preventDefault();
        requestLeave();
      }}
    >
      <span aria-hidden="true">←</span> <span className="play__back-label">Library</span>
    </a>
  );

  const pad =
    showTouch && running && layout?.directionPad ? (
      <ThumbPad adapter={adapter} pad={layout.directionPad} hapticsEnabled={hapticsEnabled} />
    ) : null;
  const dock =
    showTouch && running && layout && layout.actions.length > 0 ? (
      <ActionDock
        key={session.touchContext}
        adapter={adapter}
        actions={layout.actions}
        reading={layout.reading ?? false}
        context={session.touchContext}
        hapticsEnabled={hapticsEnabled}
        onShellCommand={onShellCommand}
        orientation={compact && portrait ? 'horizontal' : 'vertical'}
      />
    ) : null;

  return (
    <div
      className={`play${compact ? ' play--compact' : ''}${rails ? ' play--rails' : ''}`}
      data-touch={showTouch ? 'on' : 'off'}
      data-hand={settings.handedness}
      data-context={session.touchContext}
      data-sheet={sheet ? 'open' : undefined}
    >
      {compact ? null : (
        <header className="play__bar">
          {backLink}
          <h1 className="play__title">{game.title}</h1>
          <div className="play__tools">{tools}</div>
        </header>
      )}

      <div className="play__stage" ref={stageRef}>
        {(!compact && showTouch && running) || rails ? (
          <div className="play__rail play__rail--actions">{dock}</div>
        ) : null}
        <div className="play__screen" ref={mountRef} />
        {(!compact && showTouch && running) || rails ? (
          <div className="play__rail play__rail--pad">
            {rails ? (
              <div className="play__rail-tools">
                {backLink}
                {tools}
              </div>
            ) : null}
            {pad}
          </div>
        ) : null}

        {compact ? <h1 className="visually-hidden">{game.title}</h1> : null}
        {compact && !rails ? (
          <>
            <div className="play__float play__float--tools">
              {backLink}
              {tools}
            </div>
            {dock ? <div className="play__dock">{dock}</div> : null}
            {pad ? <div className="play__pad">{pad}</div> : null}
          </>
        ) : null}

        {interruption === 'crashed' ? (
          <CrashedView
            game={game}
            onContinue={(chosen) => {
              clearMarker();
              setInterruption(null);
              setStart((current) => ({ ...current, settings: chosen }));
            }}
            onLeave={() => {
              clearMarker();
              leaveTo('/');
            }}
          />
        ) : phase === 'loading' ? (
          <LoadingView
            title={game.title}
            status={session.status}
            downloading={session.downloading}
            note={
              interruption === 'discarded'
                ? 'The browser had closed the game while it was in the background.'
                : undefined
            }
            onCancel={toGamePage}
          />
        ) : null}
        {phase === 'elsewhere' || phase === 'moved' ? (
          <OtherTabView
            title={game.title}
            moved={phase === 'moved'}
            onTakeOver={() => setStart((last) => ({ ...last, attempt: last.attempt + 1, takeOver: true }))}
            onLeave={toGamePage}
          />
        ) : null}
        {phase === 'error' && session.error ? (
          <ErrorView
            error={session.error}
            onRetry={() => setStart((last) => ({ ...last, attempt: last.attempt + 1, takeOver: false }))}
            onExit={() => {
              clearMarker();
              leaveTo('/');
            }}
            onExport={
              adapter && runtime && adapter.capabilities.saveExport && session.error.wasRunning
                ? () => exportSaves(game, adapter, runtime)
                : undefined
            }
          />
        ) : null}
        {exitPrompt && !leaving ? (
          <ExitDialog
            title={game.title}
            prompt={exitPrompt}
            busy={exitBusy}
            error={exitError}
            onChoose={(id) => void chooseExit(id)}
            onCancel={closeExit}
          />
        ) : null}
        {leaving ? (
          <div className="shell-overlay shell-overlay--top" role="status">
            <div className="shell-panel">Saving your progress…</div>
          </div>
        ) : null}
      </div>

      {running ? (
        <GameSheetDialog
          sheet={sheet}
          hapticsEnabled={hapticsEnabled}
          onAnswer={session.answerSheet}
          onKey={(input) => adapter.sendInput(input)}
          onMenu={() => setMenu('preferences')}
          onClosed={focusGame}
        />
      ) : null}
      {running ? <VirtualKeyboard ref={keyboardRef} adapter={adapter} /> : null}
      {running ? (
        <MessageLog
          open={logOpen}
          entries={session.log}
          onClose={() => {
            setLogOpen(false);
            focusGame();
          }}
        />
      ) : null}
      {running && runtime ? (
        <ShellMenu
          section={menu}
          onClose={() => {
            setMenu(null);
            focusGame();
          }}
          onExit={requestLeave}
          game={game}
          adapter={adapter}
          runtime={runtime}
          settings={session.settings}
          onSetting={session.changeSetting}
          palette={session.touchLayout?.palette}
        />
      ) : null}
    </div>
  );
}
