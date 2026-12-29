import type { GameModule } from '@rogue-archive/game-api';

/**
 * Lazy registry of game adapter packages. Each entry is a separate chunk, so
 * the library page never downloads adapter code (let alone game runtimes)
 * until a player opens a game.
 */
const ADAPTERS: Record<string, () => Promise<GameModule>> = {
  'brogue-ce': () => import('@rogue-archive/game-brogue-ce').then((m) => m.default),
  dcss: () => import('@rogue-archive/game-dcss').then((m) => m.default),
  'sil-q': () => import('@rogue-archive/game-sil-q').then((m) => m.default),
  rogue: () => import('@rogue-archive/game-rogue').then((m) => m.default),
  hyperrogue: () => import('@rogue-archive/game-hyperrogue').then((m) => m.default),
  nethack: () => import('@rogue-archive/game-nethack').then((m) => m.default),
  angband: () => import('@rogue-archive/game-angband').then((m) => m.default),
  drl: () => import('@rogue-archive/game-drl').then((m) => m.default),
  'cataclysm-dda': () => import('@rogue-archive/game-cataclysm-dda').then((m) => m.default),
  'infra-arcana': () => import('@rogue-archive/game-infra-arcana').then((m) => m.default),
  ivan: () => import('@rogue-archive/game-ivan').then((m) => m.default),
  umoria: () => import('@rogue-archive/game-umoria').then((m) => m.default),
  nlarn: () => import('@rogue-archive/game-nlarn').then((m) => m.default),
};

/** The adapter's script could not be loaded: offline, or the site was updated since this page opened. */
export class AdapterLoadError extends Error {
  override name = 'AdapterLoadError';
}

export function loadAdapterModule(adapterId: string): Promise<GameModule> {
  const load = ADAPTERS[adapterId];
  if (!load) return Promise.reject(new Error(`No adapter is registered for "${adapterId}".`));
  return load().catch((error: unknown) => {
    throw new AdapterLoadError(error instanceof Error ? error.message : String(error));
  });
}

export function hasAdapter(adapterId: string | undefined): boolean {
  return adapterId !== undefined && adapterId in ADAPTERS;
}
