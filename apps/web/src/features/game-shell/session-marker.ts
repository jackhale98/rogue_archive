/**
 * What became of the last session in this tab. A browser that runs out of
 * memory ends a page without a word and loads it again; the player then sees
 * the game start over, sometimes again and again. A note kept while a game
 * runs tells the next load what happened.
 */

const KEY = 'rogue-archive:session';

/** `visible`: the player was playing. `hidden`: in the background. `closed`: the page was left normally. */
type State = 'visible' | 'hidden' | 'closed';

interface Marker {
  gameId: string;
  state: State;
}

/** `crashed`: ended while it was being played. `discarded`: closed by the browser in the background. */
export type Interruption = 'crashed' | 'discarded';

function read(): Marker | null {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Marker | null;
  } catch {
    return null;
  }
}

export function clearMarker(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // No storage: nothing was kept.
  }
}

export function lastInterruption(gameId: string): Interruption | null {
  const marker = read();
  if (marker?.gameId !== gameId) return null;
  if (marker.state === 'visible') return 'crashed';
  return marker.state === 'hidden' ? 'discarded' : null;
}

/** Keeps the note up to date while a game runs; the returned function ends it. */
export function markSession(gameId: string): () => void {
  const write = (state: State) => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ gameId, state } satisfies Marker));
    } catch {
      // No storage: nothing to tell next time.
    }
  };
  let closed = false;
  // A page that is left turns hidden as well, just after its pagehide.
  const onVisibility = () => {
    if (!closed && document.readyState === 'complete')
      write(document.visibilityState === 'visible' ? 'visible' : 'hidden');
  };
  const onPageHide = () => {
    closed = true;
    write('closed');
  };
  /** Loaded, or back from the browser's page cache. */
  const onPageShow = () => {
    closed = false;
    onVisibility();
  };
  // Until a page has finished loading, leaving it sends no pagehide (WebKit):
  // the note waits for its pageshow, which follows the load.
  if (document.readyState === 'complete') onVisibility();
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
    clearMarker();
  };
}
