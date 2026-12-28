/** The colour of the browser's bars: the page's own, or black around a game. */
const PAGE = { dark: '#0e1011', light: '#f3f4f0' } as const;
const GAME = '#000000';

function metas(): HTMLMetaElement[] {
  return [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
}

/**
 * index.html has one colour per system theme. A chosen theme, or a game on
 * screen, sets both to the same.
 */
export function applyThemeColor(theme: 'system' | 'light' | 'dark', playing: boolean): void {
  for (const meta of metas()) {
    const system = meta.media.includes('light') ? 'light' : 'dark';
    meta.content = playing ? GAME : PAGE[theme === 'system' ? system : theme];
  }
}
