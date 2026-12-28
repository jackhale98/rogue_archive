// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The JavaScript side of host-web.cpp, an Emscripten library. `Module.raHost`
// is what the worker (adapter/engine.ts) or a test gives the engine:
//
//   present(ops: Uint8Array, info: Int32Array, ask: string | null)
//   wait(timeoutMs, done: (event: [type, a, b] | null) => void)
//   sleep(ms, done: () => void)
//   flush(), ticks(): number, seed(): number
addToLibrary({
  ra_js_present__deps: ['$UTF8ToString'],
  ra_js_present: (ops, nrOps, info, nrInfo, ask, askSize) => {
    Module['raHost'].present(
      HEAPU8.slice(ops, ops + nrOps * 20),
      HEAP32.slice(info >> 2, (info >> 2) + nrInfo),
      ask ? UTF8ToString(ask, askSize) : null,
    );
  },

  ra_js_wait__deps: ['$Asyncify'],
  ra_js_wait__async: true,
  ra_js_wait: (event, timeout) =>
    Asyncify.handleSleep((wakeUp) => {
      Module['raHost'].wait(timeout, (next) => {
        if (next) HEAP32.set(next, event >> 2);
        wakeUp(next ? 1 : 0);
      });
    }),

  ra_js_sleep__deps: ['$Asyncify'],
  ra_js_sleep__async: true,
  ra_js_sleep: (ms) =>
    Asyncify.handleSleep((wakeUp) => {
      Module['raHost'].sleep(ms, () => wakeUp(0));
    }),

  ra_js_flush: () => Module['raHost'].flush(),
  ra_js_ticks: () => Module['raHost'].ticks(),
  ra_js_seed: () => Module['raHost'].seed() >>> 0,
});
