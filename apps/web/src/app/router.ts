import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'library' }
  | { name: 'game'; id: string }
  | { name: 'play'; id: string }
  | { name: 'settings' }
  | { name: 'about' }
  | { name: 'not-found'; path: string };

/** Hash routes keep deep links working on GitHub Pages without a server fallback. */
export function parseRoute(hash: string): Route {
  const raw = hash.replace(/^#/, '');
  let path: string;
  try {
    path = decodeURIComponent(raw) || '/';
  } catch {
    // "%" without two digits after it: no page of ours has such an address.
    return { name: 'not-found', path: raw };
  }
  const parts = path.split('/').filter(Boolean);
  if (parts.length === 0) return { name: 'library' };
  if (parts[0] === 'games' && parts[1] && parts.length === 2) return { name: 'game', id: parts[1] };
  if (parts[0] === 'play' && parts[1] && parts.length === 2) return { name: 'play', id: parts[1] };
  if (parts[0] === 'settings' && parts.length === 1) return { name: 'settings' };
  if (parts[0] === 'about' && parts.length === 1) return { name: 'about' };
  return { name: 'not-found', path };
}

export function href(path: string): string {
  return `#${path}`;
}

export function navigate(path: string): void {
  window.location.hash = path;
}

/** Kept with each history entry of ours: the page before it. */
interface EntryState {
  raFrom?: string;
}

const listeners = new Set<() => void>();
let held = typeof window === 'undefined' ? '' : window.location.hash;
let route = parseRoute(held);
let blocker: (() => boolean) | null = null;

function show(hash: string): void {
  held = hash;
  route = parseRoute(hash);
  for (const listener of listeners) listener();
}

/**
 * While set, leaving the page through the browser (Back, iOS's swipe, a
 * changed address) asks `stay` first: if it returns true the page stays, and
 * so does its place in the history.
 */
export function setNavigationBlocker(stay: () => boolean): () => void {
  blocker = stay;
  return () => {
    if (blocker === stay) blocker = null;
  };
}

function onHashChange(): void {
  const next = window.location.hash;
  if (next === held) return;
  if (blocker?.()) {
    window.history.pushState({ raFrom: next } satisfies EntryState, '', held || '#/');
    return;
  }
  if (window.history.state === null) window.history.replaceState({ raFrom: held } satisfies EntryState, '');
  show(next);
}

if (typeof window !== 'undefined') window.addEventListener('hashchange', onHashChange);

/**
 * Leaves this page for good (a finished game): Back must not lead into it
 * again. Goes back if `path` is where the player came from, otherwise takes
 * this page's place in the history.
 */
export function leaveTo(path: string): void {
  blocker = null;
  const hash = href(path);
  const from = (window.history.state as EntryState | null)?.raFrom;
  if (from !== undefined && (from || '#/') === hash) {
    window.history.back();
    return;
  }
  window.history.replaceState(window.history.state, '', hash);
  show(hash);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribe, () => route);
}
