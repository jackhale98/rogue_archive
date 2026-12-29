// @vitest-environment jsdom
// The library with games on the roadmap (the catalog may have none at the moment) and without.
import '../testing/dom.ts';
import type { CatalogGame } from '@rogue-archive/catalog';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../app/App.tsx';
import { catalog, gamesById } from '../app/catalog.ts';

vi.mock('../app/catalog.ts', async (original) => {
  const { catalog, ...rest } = await original<typeof import('../app/catalog.ts')>();
  const model = catalog.games.find((game) => game.status === 'blocked')!;
  const planned = ['One', 'Two', 'Three', 'Four'].map((name, i): CatalogGame => {
    const id = `planned-${name.toLowerCase()}`;
    // In the catalog the last of them comes first: the order is that of the priorities.
    return { ...model, id, title: `Planned ${name}`, status: 'planned', priority: 90 - i, blockers: [] };
  });
  const games = [...catalog.games.filter(({ status }) => status !== 'planned'), ...planned];
  return {
    ...rest,
    catalog: { ...catalog, games },
    gamesById: new Map(games.map((game) => [game.id, game])),
  };
});

let container: HTMLElement;
let root: Root;
const all = catalog.games;

const flush = () => act(() => new Promise((resolve) => setTimeout(resolve, 15)));
async function open(address: string) {
  window.location.hash = address;
  await flush();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<App />));
  await flush();
}
const headings = () =>
  [...container.querySelectorAll('main :is(h1, h2, h3)')].map(({ textContent }) => textContent);
const titles = (within: string) =>
  [...container.querySelectorAll(`${within} .roadmap__title`)].map(({ textContent }) => textContent);

beforeEach(() => sessionStorage.clear());
afterEach(async () => {
  act(() => root.unmount());
  await flush();
  container.remove();
  catalog.games = all;
});

describe('games that cannot be played yet', () => {
  it('names the next three of the roadmap and folds the rest and the watchlist away', async () => {
    await open('#/');
    expect(headings()).toContain('Coming next');
    expect(titles('section > .roadmap')).toEqual(['Planned Four', 'Planned Three', 'Planned Two']);
    const more = container.querySelector<HTMLDetailsElement>('.roadmap-more')!;
    expect(more.open).toBe(false);
    expect(more.querySelector('summary')!.textContent).toBe('The full roadmap (1 more) and the watchlist');
    expect(titles('.roadmap-more')).toEqual(['Planned One']);
    expect(more.querySelector('.watchlist')!.textContent).toContain('GearHead');
  });

  it('shows only the watchlist, open, when the roadmap is empty', async () => {
    catalog.games = all.filter(({ status }) => status !== 'planned');
    await open('#/');
    expect(headings()).not.toContain('Coming next');
    expect(headings()).toContain('Watchlist');
    expect(container.querySelector('.roadmap, .roadmap-more')).toBeNull();
    expect(container.querySelector('.watchlist')!.closest('details')).toBeNull();
  });

  it('says so on the page of a planned game, and does not start it', async () => {
    await open('#/games/planned-one');
    expect(headings()[0]).toBe('Planned One');
    expect(container.textContent).toContain('This game is on the roadmap and is not playable yet.');
    const links = [...container.querySelectorAll('a')].map(({ textContent }) => textContent);
    expect(links.filter((name) => name.startsWith('Play '))).toEqual([]);
    act(() => root.unmount());
    container.remove();
    expect(gamesById.has('planned-one')).toBe(true);
    await open('#/play/planned-one');
    expect(headings()).toEqual(['Nothing down here']);
  });
});
