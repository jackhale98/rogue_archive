/** How often a page left open looks for a new version of the site. */
const UPDATE_CHECK_MS = 60 * 60 * 1000;

let updated = false;

/**
 * The site was updated while this page was open. Its next game must come from
 * a fresh page: the adapter code this one knows about is no longer served.
 */
export function siteUpdated(): boolean {
  return updated;
}

/** Registers the offline service worker in production builds only. */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const { serviceWorker } = navigator;
  let controlled = serviceWorker.controller !== null;
  serviceWorker.addEventListener('controllerchange', () => {
    // The first worker of a first visit is not an update.
    if (controlled) updated = true;
    controlled = true;
  });
  window.addEventListener('load', () => {
    serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL })
      .then((registration) => {
        // Fetch again any file of the site itself the browser has dropped.
        void serviceWorker.ready.then((ready) => ready.active?.postMessage({ type: 'check-shell' }));
        // An app on the Home Screen can stay open for days.
        let checked = Date.now();
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState !== 'visible' || Date.now() - checked < UPDATE_CHECK_MS) return;
          checked = Date.now();
          registration.update().catch(() => undefined);
        });
      })
      .catch((error: unknown) => {
        console.warn('Service worker registration failed; offline play is unavailable.', error);
      });
  });
}
