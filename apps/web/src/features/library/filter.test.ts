import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { withDefaults } from '@rogue-archive/catalog';
import { parseRoute } from '../../app/router.ts';
import { EMPTY_FILTERS, filtersFrom, isFiltering, librarySections, type LibraryFilters } from './filter.ts';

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
      'rogue',
      'sil-q',
      'umoria',
    ]);
    expect(sections.roadmap[0]!.id).toBe('nlarn');
    expect(sections.roadmap.map((g) => g.priority)).toEqual(
      [...sections.roadmap.map((g) => g.priority)].sort((a, b) => a - b),
    );
    expect(sections.watchlist.map((g) => g.id).sort()).toEqual(['gearhead', 'tome']);
  });

  it('searches titles, authors and tags, ignoring case and accents', () => {
    expect(librarySections(catalog.games, { ...EMPTY_FILTERS, query: 'BROGUE' }).playable).toHaveLength(1);
    expect(
      librarySections(catalog.games, { ...EMPTY_FILTERS, query: 'tornqvist' }).playable.map((g) => g.id),
    ).toEqual(['infra-arcana']);
    const none = librarySections(catalog.games, { ...EMPTY_FILTERS, query: 'zzzz' });
    expect(none.playable.length + none.roadmap.length + none.watchlist.length).toBe(0);
  });

  it('filters by interface style and touch support', () => {
    const graphical = librarySections(catalog.games, { ...EMPTY_FILTERS, interfaceStyle: 'graphical' });
    expect(graphical.playable.map((g) => g.id)).toEqual(['drl', 'hyperrogue', 'ivan']);
    expect(graphical.roadmap.every((g) => g.interface.includes('graphical'))).toBe(true);
    const touch = librarySections(catalog.games, { ...EMPTY_FILTERS, touchOnly: true });
    expect(touch.playable.map((g) => g.id)).toEqual([
      'angband',
      'brogue-ce',
      'cataclysm-dda',
      'drl',
      'dcss',
      'hyperrogue',
      'infra-arcana',
      'ivan',
      'nethack',
      'rogue',
      'sil-q',
      'umoria',
    ]);
    expect(touch.roadmap).toHaveLength(0);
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
  });
});

describe('filtersFrom', () => {
  it('reads kept filters, and falls back on what it does not know', () => {
    const kept: LibraryFilters = { query: 'moria', interfaceStyle: 'tiles', touchOnly: true, sort: 'newest' };
    expect(filtersFrom(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    expect(filtersFrom(null)).toEqual(EMPTY_FILTERS);
    expect(filtersFrom({ query: 3, interfaceStyle: 'vector', sort: 'random' })).toEqual(EMPTY_FILTERS);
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
