/**
 * Catalog types, constants and helpers. The Zod schema lives in ./schema.ts
 * and runs in CI and tooling; the web app imports only this module, so the
 * validator is never shipped to browsers.
 */
import type { CatalogData, CatalogGame } from './schema.ts';

export type { CatalogData, CatalogGame } from './schema.ts';
export const GAME_STATUSES = [
  'planned',
  'researching',
  'blocked',
  'prototype',
  'experimental',
  'playable',
  'deprecated',
] as const;
export type GameStatus = (typeof GAME_STATUSES)[number];

/** Statuses that may be launched from the library. */
export const LAUNCHABLE_STATUSES: readonly GameStatus[] = ['experimental', 'playable', 'deprecated'];

export const INTERFACE_STYLES = ['ascii', 'tiles', 'graphical'] as const;
export type InterfaceStyle = (typeof INTERFACE_STYLES)[number];

/**
 * What tells the games apart, for browsing: the library's filters, in this
 * order, and the tags on the cards. A tag is for what a player would choose a
 * game by, and says something only if other games do not have it, so each fits
 * at least two of the games and at most half of them (tools/validate-catalog.ts).
 *
 * - Short games: a whole game takes an evening or two at most.
 * - Long games: a character lives for many evenings, if they live.
 * - Instant start: a name at most, then the first level; no race, class or points.
 * - Tutorial: the game has one, and this site's version offers it.
 * - Spells: characters learn them and cast them.
 * - Stealth: monsters notice you or not, and staying unnoticed is a way to play.
 * - Companions: any character can have pets, followers or freed captives.
 * - Crafting: making things is a part of the game.
 * - Guns: firearms are the usual weapons, or among them.
 * - Middle-earth: Tolkien's places and monsters.
 */
export const GAME_TAGS = [
  'Short games',
  'Long games',
  'Instant start',
  'Tutorial',
  'Spells',
  'Stealth',
  'Companions',
  'Crafting',
  'Guns',
  'Middle-earth',
] as const;
export type GameTag = (typeof GAME_TAGS)[number];

export const RENDER_MODES = ['terminal-fit', 'tile-map', 'native-canvas', 'custom'] as const;
export const EFFORT_LEVELS = ['low', 'low-medium', 'medium', 'medium-high', 'high'] as const;

export function isLaunchable(game: Pick<CatalogGame, 'status'>): boolean {
  return LAUNCHABLE_STATUSES.includes(game.status);
}

export const STATUS_LABELS: Record<GameStatus, string> = {
  planned: 'Planned',
  researching: 'Researching',
  blocked: 'Blocked',
  prototype: 'Prototype',
  experimental: 'Experimental',
  playable: 'Playable',
  deprecated: 'Deprecated',
};

type RawGame = Partial<CatalogGame> & Pick<CatalogGame, 'id'>;

/**
 * Applies the schema's defaults to catalog JSON that CI has already validated
 * (tools/validate-catalog.ts and the catalog unit test), without Zod.
 */
export function withDefaults(raw: { schemaVersion: 1; games: RawGame[] }): CatalogData {
  return {
    schemaVersion: 1,
    games: raw.games.map(
      (game) =>
        ({
          about: [],
          offline: false,
          tags: [],
          glyph: '@',
          controlsSummary: [],
          knownLimitations: [],
          blockers: [],
          compatibility: [],
          ...game,
        }) as CatalogGame,
    ),
  };
}
