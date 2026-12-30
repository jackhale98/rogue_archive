import {
  GAME_TAGS,
  isLaunchable,
  type CatalogGame,
  type GameTag,
  type InterfaceStyle,
} from '@rogue-archive/catalog';

/** How the playable games are ordered (A–Z by default). */
export const LIBRARY_SORTS = ['title', 'newest', 'oldest'] as const;
export type LibrarySort = (typeof LIBRARY_SORTS)[number];

export interface LibraryFilters {
  query: string;
  /** One at a time: with a library of this size a second one would leave a game or none. */
  tag: GameTag | null;
  sort: LibrarySort;
}

export const EMPTY_FILTERS: LibraryFilters = {
  query: '',
  tag: null,
  sort: 'title',
};

/** Filters kept from earlier in this tab: anything unknown falls back to the default. */
export function filtersFrom(value: unknown): LibraryFilters {
  const saved = (value ?? {}) as Partial<Record<keyof LibraryFilters, unknown>>;
  return {
    query: typeof saved.query === 'string' ? saved.query : EMPTY_FILTERS.query,
    tag: GAME_TAGS.find((tag) => tag === saved.tag) ?? EMPTY_FILTERS.tag,
    sort: LIBRARY_SORTS.find((sort) => sort === saved.sort) ?? EMPTY_FILTERS.sort,
  };
}

/** Whether anything narrows the list (the sort only orders it). */
export function isFiltering(filters: LibraryFilters): boolean {
  return filters.query.trim() !== '' || filters.tag !== null;
}

function normalize(text: string): string {
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** How a game can be shown, in words to search by. (Most can do both, so it is no filter.) */
const DISPLAY: Record<InterfaceStyle, string> = {
  ascii: 'text ascii',
  tiles: 'tiles graphics',
  graphical: 'graphics graphical',
};

export function matchesFilters(game: CatalogGame, filters: LibraryFilters): boolean {
  if (filters.tag && !game.tags.includes(filters.tag)) return false;
  const query = normalize(filters.query.trim());
  if (!query) return true;
  const haystack = normalize(
    [
      game.title,
      game.subtitle,
      game.description,
      game.authors,
      String(game.firstReleased ?? ''),
      ...game.tags,
      ...game.interface.map((style) => DISPLAY[style]),
    ].join(' '),
  );
  return query.split(/\s+/).every((term) => haystack.includes(term));
}

/** A title as it sorts: without a leading article. */
const sortTitle = (game: CatalogGame) => normalize(game.title).replace(/^(the|a|an) /, '');

function compare(sort: LibrarySort): (a: CatalogGame, b: CatalogGame) => number {
  const year = (game: CatalogGame) => game.firstReleased ?? Number.NaN;
  const byTitle = (a: CatalogGame, b: CatalogGame) => sortTitle(a).localeCompare(sortTitle(b));
  // Games without a release year go last in either direction.
  const byYear = (direction: 1 | -1) => (a: CatalogGame, b: CatalogGame) => {
    const [ya, yb] = [year(a), year(b)];
    if (Number.isNaN(ya) !== Number.isNaN(yb)) return Number.isNaN(ya) ? 1 : -1;
    return (ya - yb) * direction || byTitle(a, b);
  };
  switch (sort) {
    case 'newest':
      return byYear(-1);
    case 'oldest':
      return byYear(1);
    default:
      return byTitle;
  }
}

/** The tags to offer: those that some of the games have, in the order of the list. */
export function tagsOf(games: readonly CatalogGame[]): GameTag[] {
  return GAME_TAGS.filter((tag) => games.some((game) => game.tags.includes(tag)));
}

export interface LibrarySections {
  playable: CatalogGame[];
  roadmap: CatalogGame[];
  watchlist: CatalogGame[];
}

/**
 * Splits the catalog into launchable games (in the chosen order), the roadmap
 * and the watchlist (in the order they are planned: the catalog's priority).
 */
export function librarySections(games: readonly CatalogGame[], filters: LibraryFilters): LibrarySections {
  const matching = games.filter((game) => matchesFilters(game, filters));
  const planned = [...matching].sort((a, b) => a.priority - b.priority);
  return {
    playable: matching.filter((game) => isLaunchable(game)).sort(compare(filters.sort)),
    roadmap: planned.filter((game) => !isLaunchable(game) && game.status !== 'blocked'),
    watchlist: planned.filter((game) => game.status === 'blocked'),
  };
}
