// SPDX-License-Identifier: CC-BY-SA-3.0
// What the page needs of the glue, for the adapter (adapter/index.ts).
//
// Module.raRelease removes the listeners SDL put on the window and document,
// and ends the wait the stopped game is in with a WebAssembly trap: that
// unwinds its stack without running any of its code. A browser may count a
// suspended stack as in use for as long as the page is open, and with it the
// game's whole memory (Chrome does: 400 MB for each game left).
// Module.raResizer takes SDL's resize listener off the window and hands it
// over: the page tells SDL when its canvas changes size, with the canvas
// unscaled (a phone shows it scaled, and SDL would measure that).
//
// emscripten_sleep: the wait in the game's input loop (SDL_Delay(1) while there is nothing to
// read), instead of Emscripten's own:
// - it never ends once the page has stopped the game (ra_stop). With JSPI,
//   Emscripten's plain setTimeout would resume the game after that: it would
//   run on, unseen, for as long as the tab is open. safeSetTimeout drops the
//   call instead, and raRelease ends the wait.
// - a game that only polls for input sleeps a frame at a time rather than a
//   millisecond (hundreds of wake-ups a second, for a phone's battery).
//   Module.raWake ends the sleep at once: the adapter calls it with each key.
// - Module.raHurry: no sleep at all, while the page is being hidden and the
//   game saves (browsers hold back a hidden page's timers).
/* global raSleep, safeSetTimeout */
addToLibrary({
  $raPage: {},
  $raPage__deps: ['$JSEvents', '$raSleep'],
  $raPage__postset: `
    Module['raRelease'] = () => {
      JSEvents.removeAllEventListeners();
      try {
        // Only an error of WebAssembly's own passes by C++'s catch (...) and destructors.
        ___trap();
      } catch (trap) {
        raSleep.ended = trap;
        raSleep.end?.(trap);
      }
    };
    Module['raResizer'] = () => {
      const found = JSEvents.eventHandlers.find((h) => h.eventTypeString === 'resize' && h.target === window);
      if (found) window.removeEventListener('resize', found.eventListenerFunc, found.useCapture);
      return found?.eventListenerFunc ?? null;
    };`,
  $raSleep: { wake: null, end: null, ended: null, resumed: 0, polls: 0 },
  $raSleep__postset: `Module['raWake'] = () => { if (!ABORT) raSleep.wake?.(); };`,
  emscripten_sleep__deps: ['$raSleep', '$raPage', '$safeSetTimeout'],
  emscripten_sleep__async: true,
  emscripten_sleep: (ms) =>
    Asyncify.handleAsync(async () => {
      if (raSleep.ended) throw raSleep.ended;
      // Back within a millisecond: the game found nothing to do.
      raSleep.polls = performance.now() - raSleep.resumed < 1.5 ? raSleep.polls + 1 : 0;
      if (!Module['raHurry'])
        await new Promise((resolve, reject) => {
          raSleep.end = reject;
          raSleep.wake = () => {
            raSleep.polls = 0;
            resolve();
          };
          safeSetTimeout(resolve, raSleep.polls > 30 ? Math.max(ms, 16) : ms);
        });
      raSleep.wake = raSleep.end = null;
      raSleep.resumed = performance.now();
    }),
});
