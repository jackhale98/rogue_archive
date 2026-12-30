import { useSyncExternalStore } from 'react';
import { isAppleWebKit, isInstalledApp } from './durable-storage.ts';

/**
 * Putting the site on the Home Screen, where saves are safer (see
 * durable-storage.ts) and the games open without the browser around them.
 *
 * How that is done differs: Chromium browsers hand the page an event it can
 * answer with their install dialog; on iPhone and iPad only the person can do
 * it, from the Share menu; Firefox on Android has it in its own menu.
 */
export type InstallWay = 'prompt' | 'apple' | 'menu';

/** Not in TypeScript's DOM types: only Chromium browsers have it. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const NOTICE_KEY = 'rogue-archive:install-notice';
/** A notice that was closed comes back after this long: the browser may still clear the saves. */
const QUIET_MS = 30 * 24 * 60 * 60 * 1000;

let promptEvent: InstallPromptEvent | null = null;
let installed = false;
let quiet = false;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The browser's offer can come before the page is drawn: called first thing. */
export function watchInstallPrompt(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    // On phones the browser would show a bar of its own next to our notice.
    event.preventDefault();
    promptEvent = event as InstallPromptEvent;
    changed();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    promptEvent = null;
    changed();
  });
}

/** iPhone or iPad (which says it is a Mac, but Macs have no touch screen). */
export function isAppleMobile(): boolean {
  return isAppleWebKit() && navigator.maxTouchPoints > 0;
}

const isAndroid = () => /\bAndroid\b/.test(navigator.userAgent);

/** How this browser can install the site now; null when it can't, or when this is the installed app. */
export function installWay(): InstallWay | null {
  if (installed || isInstalledApp()) return null;
  if (promptEvent) return 'prompt';
  if (isAppleMobile()) return 'apple';
  // Chromium says when it can be done. Without its event the site is installed already, or can't be.
  if (isAndroid() && !('onbeforeinstallprompt' in window)) return 'menu';
  return null;
}

/** Opens the browser's own install dialog; true if the person agreed. */
export async function promptInstall(): Promise<boolean> {
  const event = promptEvent;
  if (!event) return false;
  // An event can be used once; the browser sends another if it was declined.
  promptEvent = null;
  await event.prompt();
  const { outcome } = await event.userChoice;
  if (outcome === 'accepted') installed = true;
  changed();
  return outcome === 'accepted';
}

function isQuiet(): boolean {
  if (quiet) return true;
  try {
    const closed = Number(localStorage.getItem(NOTICE_KEY));
    return closed > 0 && Date.now() - closed < QUIET_MS;
  } catch {
    return false;
  }
}

export function quietInstallNotice(): void {
  quiet = true;
  try {
    localStorage.setItem(NOTICE_KEY, String(Date.now()));
  } catch {
    // Storage unavailable: quiet until the page is loaded again.
  }
  changed();
}

/** The way to offer in the notice: on phones and tablets, unless it was closed. */
function noticeWay(): InstallWay | null {
  const way = installWay();
  if (way === null || isQuiet()) return null;
  return isAppleMobile() || isAndroid() ? way : null;
}

export const useInstallWay = () => useSyncExternalStore(subscribe, installWay);
export const useInstallNotice = () => useSyncExternalStore(subscribe, noticeWay);
