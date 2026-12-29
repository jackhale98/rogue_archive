// SPDX-License-Identifier: GPL-2.0-or-later
//
// The JavaScript half of host-web.cpp. The page's side (adapter/worker.ts, or
// tests/conformance/engine.mjs under Node) hands the module an object as
// `Module.raHost`:
//
//   poll()                  the next event as [type, a, b], or null
//   wait(milliseconds, wake, done)
//                           calls done() after the time, or with `wake` as soon
//                           as there is an event; milliseconds < 0: only then
//   now()                   milliseconds since the start
//   visible()               whether the page is shown
//   setting(n)              0 seed, 1 and 2 the window's width and height (0: the game's own)
//   frame(w, h, rects, pixels, shows)
//                           parts of the picture that changed: x, y, w, h each,
//                           and their RGBA pixels one after the other; shows:
//                           struct Shows (host.hpp) as six numbers
//   ask(json)               the game waits and asks this
addToLibrary({
  ra_poll__sig: 'ip',
  ra_poll: (to) => {
    const event = Module.raHost.poll();
    if (!event) return 0;
    HEAP32.set(event, to >> 2);
    return 1;
  },
  ra_wait__sig: 'vii',
  ra_wait__async: true,
  ra_wait__deps: ['$Asyncify'],
  ra_wait: (milliseconds, wake) =>
    Asyncify.handleSleep((resume) => Module.raHost.wait(milliseconds, !!wake, resume)),
  ra_now__sig: 'd',
  ra_now: () => Module.raHost.now(),
  ra_visible__sig: 'i',
  ra_visible: () => (Module.raHost.visible() ? 1 : 0),
  ra_setting__sig: 'ii',
  ra_setting: (n) => Module.raHost.setting(n) | 0,
  ra_frame__sig: 'viipipip',
  ra_frame: (w, h, rects, count, pixels, bytes, shows) =>
    Module.raHost.frame(
      w,
      h,
      HEAP32.slice(rects >> 2, (rects >> 2) + count * 4),
      HEAPU8.slice(pixels, pixels + bytes),
      Array.from(HEAP32.subarray(shows >> 2, (shows >> 2) + 6)),
    ),
  ra_ask__sig: 'vpi',
  ra_ask: (text, length) => {
    // The game's text is ASCII; ask.cpp escapes everything else.
    let json = '';
    for (let at = text; at < text + length; at += 8192)
      json += String.fromCharCode.apply(null, HEAPU8.subarray(at, Math.min(at + 8192, text + length)));
    Module.raHost.ask(json);
  },
});
