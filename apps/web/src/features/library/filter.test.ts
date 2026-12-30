import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GAME_TAGS, withDefaults } from '@rogue-archive/catalog';
import { parseRoute } from '../../app/router.ts';
import {
  EMPTY_FILTERS,
  filtersFrom,
  isFiltering,
  librarySections,
  tagsOf,
  type LibraryFilters,
} from './filter.ts';

const catalog = withDefaults(
  JSON.parse(readFileSync(new URL('../../../../../games/catalog.json', import.meta.url), 'utf8')),
);

describe('librarySections', () => {
  it('lists playable games A–Z, the roadmap and the watchlist in the order they are planned', () => {
    const sections = librarySections(catalog.games, EMPTY_FILTERS);
    expect(sections.playable.map((g) => g.id)).toEqual([
      'angband',
      'brogue-ce',
      'cataclysm-dda',
      'drl',
      'dcss',
      'hyperrogue',
      'infra-arcana',
      'ivan',
      'nethack',
      'nlarn',
      'rogue',
      'sil-q',
      'umoria',
    ]);
    // Nothing is planned at the moment.
    expect(sections.roadmap).toEqual([]);
    expect(sections.watchlist.map((g) => g.id).sort()).toEqual(['gearhead', 'tome']);
  });

  it('keeps what is planned apart, by priority', () => {
    // As if these had not been ported yet.
    const priorities = new Map([
      ['umoria', 3],
      ['angband', 9],
      ['nlarn', 5],
    ]);
    const games = catalog.games.map((game) => {
      const priority = priorities.get(game.id);
      return priority === undefined ? game : { ...game, priority, status: 'planned' as const };
    });
    const sections = librarySections(games, EMPTY_FILTERS);
    expect(sections.roadmap.map((g) => g.id)).toEqual(['umoria', 'nlarn', 'angband']);
    expect(sections.playable).toHaveLength(librarySections(catalog.games, EMPTY_FILTERS).playable.length - 3);
    expect(sections.watchlist).toHaveLength(2);
    const text = librarySections(games, { ...EMPTY_FILTERS, query: 'moria' });
    expect(text.roadmap.map((g) => g.id)).toContain('umoria');
    expect(text.roadmap.map((g) => g.id)).not.toContain('nlarn');
    const middleEarth = librarySections(games, { ...EMPTY_FILTERS, tag: 'Middle-earth' });
    expect(middleEarth.roadmap.map((g) => g.id)).toEqual(['umoria', 'angband']);
  });

  it('searches titles, authors and tags, ignoring case and accents', () => {
    expect(librarySections(catalog.games, { ...EMPTY_FILTERS, query: 'BROGUE' }).playable).toHaveLength(1);
    expect(
      librarySections(catalog.games, { ...EMPTY_FILTERS, query: 'tornqvist' }).playable.map((g) => g.id),
    ).toEqual(['infra-arcana']);
    const none = librarySections(catalog.games, { ...EMPTY_FILTERS, query: 'zzzz' });
    expect(none.playable.length + none.roadmap.length + none.watchlist.length).toBe(0);
  });

  it('searches by how a game can be shown, which is no tag', () => {
    const shown = (query: string) =>
      librarySections(catalog.games, { ...EMPTY_FILTERS, query }).playable.map((g) => g.id);
    expect(shown('graphical')).toEqual(['drl', 'hyperrogue', 'ivan']);
    expect(shown('ascii')).not.toContain('hyperrogue');
  });

  it('filters by one tag, on its own or with a search', () => {
    const ids = (filters: Partial<LibraryFilters>) =>
      librarySections(catalog.games, { ...EMPTY_FILTERS, ...filters }).playable.map((g) => g.id);
    expect(ids({ tag: 'Guns' })).toEqual(['cataclysm-dda', 'drl', 'infra-arcana']);
    expect(ids({ tag: 'Middle-earth' })).toEqual(['angband', 'sil-q', 'umoria']);
    expect(ids({ tag: 'Middle-earth', query: 'stealth' })).toEqual(['sil-q']);
  });

  it('offers the tags of the games there are', () => {
    expect(tagsOf(catalog.games)).toEqual(GAME_TAGS);
    const drl = catalog.games.filter((game) => game.id === 'drl');
    expect(tagsOf(drl)).toEqual(['Short games', 'Guns']);
    expect(tagsOf([])).toEqual([]);
  });
});

describe('library order', () => {
  it('sorts by title (ignoring a leading article) and by release year either way', () => {
    const order = (sort: LibraryFilters['sort']) =>
      librarySections(catalog.games, { ...EMPTY_FILTERS, sort }).playable.map((g) => g.id);
    expect(order('title')).toEqual([
      'angband',
      'brogue-ce',
      'cataclysm-dda',
      'drl',
      'dcss',
      'hyperrogue',
      'infra-arcana',
      'ivan',
      'nethack',
      'nlarn',
      'rogue',
      'sil-q',
      'umoria',
    ]);
    const years = (sort: LibraryFilters['sort']) =>
      librarySections(catalog.games, { ...EMPTY_FILTERS, sort }).playable.map((g) => g.firstReleased!);
    expect(years('oldest')).toEqual([...years('oldest')].sort((a, b) => a - b));
    expect(years('newest')).toEqual([...years('oldest')].reverse());
    expect(order('oldest')[0]).toBe('rogue');
  });

  it('knows when the list is narrowed', () => {
    expect(isFiltering(EMPTY_FILTERS)).toBe(false);
    expect(isFiltering({ ...EMPTY_FILTERS, sort: 'title' })).toBe(false);
    expect(isFiltering({ ...EMPTY_FILTERS, query: ' nethack ' })).toBe(true);
    expect(isFiltering({ ...EMPTY_FILTERS, tag: 'Spells' })).toBe(true);
  });
});

describe('filtersFrom', () => {
  it('reads kept filters, and falls back on what it does not know', () => {
    const kept: LibraryFilters = { query: 'moria', tag: 'Long games', sort: 'newest' };
    expect(filtersFrom(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    expect(filtersFrom(null)).toEqual(EMPTY_FILTERS);
    expect(filtersFrom({ query: 3, tag: 'Classic', sort: 'random' })).toEqual(EMPTY_FILTERS);
  });
});

describe('parseRoute', () => {
  it('parses hash routes', () => {
    expect(parseRoute('')).toEqual({ name: 'library' });
    expect(parseRoute('#/')).toEqual({ name: 'library' });
    expect(parseRoute('#/games/brogue-ce')).toEqual({ name: 'game', id: 'brogue-ce' });
    expect(parseRoute('#/play/brogue-ce')).toEqual({ name: 'play', id: 'brogue-ce' });
    expect(parseRoute('#/settings')).toEqual({ name: 'settings' });
    expect(parseRoute('#/games/a/b')).toEqual({ name: 'not-found', path: '/games/a/b' });
  });
});
