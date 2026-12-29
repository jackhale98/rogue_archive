// SPDX-License-Identifier: GPL-3.0-or-later
/* global HEAPU32 */
//
// The JavaScript half of host-web.c. The page's side (adapter/worker.ts, or
// tests/conformance/engine.mjs under Node) hands the module an object as
// `Module.raHost`:
//
//   poll()                the next event as [type, a, b, c], or null
//   text()                the words of the last EV_TEXT
//   wait(ms, done)        calls done() as soon as there is an event, or after
//                         so many milliseconds (-1: no matter how long)
//   sleep(ms, done)       calls done() after so many milliseconds
//   screen(cells, columns, lines, x, y)
//                         the screen and its cursor: three numbers for each
//                         square, as ra_cell in host.h
//   map(cells, columns, lines)
//                         the map without the windows in front of it
//   ask(json)             the game waits and asks this
//   random()              32 bits
//   time()                seconds since 1970
addToLibrary({
  ra_poll__sig: 'ip',
  ra_poll: (to) => {
    const event = Module.raHost.poll();
    if (!event) return 0;
    for (let i = 0; i < 4; i++) HEAP32[(to >> 2) + i] = event[i] ?? 0;
    return 1;
  },
  ra_text__sig: 'vpi',
  ra_text__deps: ['$stringToUTF8'],
  ra_text: (to, size) => void stringToUTF8(Module.raHost.text(), to, size),
  ra_wait__sig: 'vii',
  ra_wait__async: true,
  ra_wait__deps: ['$Asyncify'],
  ra_wait: (milliseconds, sleep) =>
    Asyncify.handleSleep((resume) =>
      sleep ? Module.raHost.sleep(milliseconds, resume) : Module.raHost.wait(milliseconds, resume),
    ),
  ra_cells__sig: 'vipiiii',
  ra_cells: (map, at, columns, lines, x, y) => {
    const cells = HEAPU32.slice(at >> 2, (at >> 2) + columns * lines * 3);
    if (map) Module.raHost.map(cells, columns, lines);
    else Module.raHost.screen(cells, columns, lines, x, y);
  },
  ra_ask__sig: 'vpi',
  ra_ask__deps: ['$UTF8ToString'],
  ra_ask: (text, length) => Module.raHost.ask(UTF8ToString(text, length)),
  ra_random__sig: 'i',
  ra_random: () => Module.raHost.random() | 0,
  ra_time__sig: 'd',
  ra_time: () => Module.raHost.time(),
});
