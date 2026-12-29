// SPDX-License-Identifier: GPL-3.0-or-later
//
// The JavaScript half of host-web.cpp. The page's side (adapter/worker.ts, or
// tests/conformance/engine.mjs under Node) hands the module an object as
// `Module.raHost`:
//
//   poll()                the next event as [type, a], or null
//   wait(done)            calls done() as soon as there is an event
//   yield(done)           calls done() after the page had a turn
//   now()                 milliseconds since the start
//   screen(characters, columns, lines, x, y)
//                         the screen and its cursor
//   level(characters, width, height)
//                         the whole level as the player knows it
//   ask(json)             the game waits and asks this
addToLibrary({
  ra_poll__sig: 'ip',
  ra_poll: (to) => {
    const event = Module.raHost.poll();
    if (!event) return 0;
    HEAP32.set(event, to >> 2);
    return 1;
  },
  ra_wait__sig: 'vi',
  ra_wait__async: true,
  ra_wait__deps: ['$Asyncify'],
  ra_wait: (forEvent) =>
    Asyncify.handleSleep((resume) => (forEvent ? Module.raHost.wait(resume) : Module.raHost.yield(resume))),
  ra_now__sig: 'd',
  ra_now: () => Module.raHost.now(),
  ra_screen__sig: 'vpiiii',
  ra_screen: (at, columns, lines, x, y) =>
    Module.raHost.screen(HEAPU8.slice(at, at + columns * lines), columns, lines, x, y),
  ra_level__sig: 'vpii',
  ra_level: (at, width, height) => Module.raHost.level(HEAPU8.slice(at, at + width * height), width, height),
  ra_ask__sig: 'vpi',
  ra_ask: (text, length) => {
    // The game's text is ASCII; port.hpp escapes everything else.
    let json = '';
    for (let at = text; at < text + length; at += 8192)
      json += String.fromCharCode.apply(null, HEAPU8.subarray(at, Math.min(at + 8192, text + length)));
    Module.raHost.ask(json);
  },
});
