import type { GameError } from '@rogue-archive/game-api';
import { AdapterLoadError } from '../../app/adapters.ts';
import { siteUpdated } from '../../app/service-worker.ts';
import { RuntimeUnavailableError } from './runtime.ts';

/** What the error screen shows. */
export interface ShellError extends GameError {
  title: string;
  /** Only a fresh page helps (a browser remembers a script that failed to load). */
  reload?: boolean;
  /** The game was running: its saves can still be handed over. */
  wasRunning?: boolean;
}

const TITLES: Record<GameError['kind'], string> = {
  network: 'The game could not be downloaded',
  integrity: 'The game files did not verify',
  unsupported: 'This browser cannot run the game',
  'out-of-memory': 'Not enough memory',
  storage: 'Saved games are unavailable',
  crash: 'The game stopped unexpectedly',
};

const ACTIONS: Record<GameError['kind'], string> = {
  network: 'Check your connection and try again.',
  integrity: 'The damaged copy was removed. Try again to download a fresh one.',
  unsupported: 'Try a current version of Chrome, Edge, Firefox or Safari.',
  'out-of-memory': 'Close other tabs or apps and try again.',
  storage: 'Allow site storage for this page; private browsing can block it.',
  crash: 'Return to the library and try again.',
};

export function toShellError(error: unknown, online = navigator.onLine): ShellError {
  if (error instanceof AdapterLoadError) {
    return online || siteUpdated()
      ? {
          kind: 'network',
          title: 'The site was updated',
          message: 'This page is from before the update. Reload it to play the new version.',
          action: 'Your saved games are not affected.',
          reload: true,
        }
      : {
          kind: 'network',
          title: TITLES.network,
          message: 'You are offline, and this game is not on this device yet.',
          action: 'Connect to the internet and reload.',
          reload: true,
        };
  }
  if (error instanceof RuntimeUnavailableError) {
    return {
      kind: 'network',
      title: TITLES.network,
      message: error.message,
      action: 'Try again later, or return to the library.',
    };
  }
  const e = error as { kind?: GameError['kind']; message?: string; action?: string } | null;
  const kind = e?.kind ?? 'crash';
  return {
    kind,
    title: TITLES[kind],
    message: e?.message ?? String(error),
    // The shell removes the damaged copy itself, whatever the game advises.
    action: kind === 'integrity' ? ACTIONS.integrity : (e?.action ?? ACTIONS[kind]),
  };
}
