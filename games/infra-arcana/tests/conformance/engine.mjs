// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Runs the built game (games/infra-arcana/dist, the files the site ships)
// under Node, with a clock and random numbers of the test's choosing.
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

export const DIST = fileURLToPath(new URL('../../dist/', import.meta.url));

/** The engine files, read once. */
export async function loadFiles(dir = DIST) {
  // The glue is made for a worker (-sENVIRONMENT=worker).
  globalThis.self ??= globalThis;
  globalThis.location ??= { href: 'http://localhost/' };
  const [{ default: create }, wasm, data] = await Promise.all([
    import(pathToFileURL(path.join(dir, 'infra-arcana.mjs')).href),
    readFile(path.join(dir, 'infra-arcana.wasm')),
    readFile(path.join(dir, 'ia-data.data')),
  ]);
  return { create, wasm, data };
}

/**
 * A new engine, not started. `host` is what host-web.js describes; `log`
 * gets what the game prints.
 */
export async function createEngine(files, { host, files: userFiles = {}, log = () => {} }) {
  const module = await files.create({
    raHost: host,
    wasmBinary: files.wasm,
    locateFile: (name) => name,
    getPreloadedPackage: () =>
      files.data.buffer.slice(files.data.byteOffset, files.data.byteOffset + files.data.byteLength),
    print: log,
    printErr: log,
    onExit: (code) => host.exit?.(code),
    onAbort: (what) => host.abort?.(what),
  });
  module.FS.chdir('/ia');
  module.FS.mkdirTree('/ia/user');
  for (const [name, bytes] of Object.entries(userFiles)) module.FS.writeFile(`/ia/user/${name}`, bytes);
  return module;
}

const decoder = new TextDecoder('latin1');

/** The text screen of a frame as lines of characters. */
export function screenText(ops, info) {
  const [cols, rows, cellW, cellH] = info;
  const lines = Array.from({ length: rows }, () => new Array(cols).fill(' '));
  const view = new DataView(ops.buffer, ops.byteOffset, ops.byteLength);
  for (let at = 0; at < ops.byteLength; at += 20) {
    const kind = view.getUint8(at);
    const x = view.getInt16(at + 4, true);
    const y = view.getInt16(at + 6, true);
    if (kind === 0) {
      const col = Math.floor(x / cellW);
      const row = Math.floor(y / cellH);
      if (lines[row]?.[col] !== undefined) lines[row][col] = decoder.decode(ops.subarray(at + 1, at + 2));
    } else if (kind === 1) {
      const w = view.getInt16(at + 8, true);
      const h = view.getInt16(at + 10, true);
      for (let row = Math.ceil(y / cellH); (row + 1) * cellH <= y + h; row++)
        for (let col = Math.ceil(x / cellW); (col + 1) * cellW <= x + w; col++)
          if (lines[row]?.[col] !== undefined) lines[row][col] = ' ';
    }
  }
  return lines.map((line) => line.join('').trimEnd());
}

/** The squares of the map in a frame, as lines of characters. */
export function mapText(ops, width, height) {
  const lines = Array.from({ length: height }, () => new Array(width).fill(' '));
  const view = new DataView(ops.buffer, ops.byteOffset, ops.byteLength);
  for (let at = 0; at < ops.byteLength; at += 20) {
    if (view.getUint8(at) !== 3) continue;
    const ch = view.getUint8(at + 1);
    const row = lines[view.getInt16(at + 6, true)];
    if (row) row[view.getInt16(at + 4, true)] = ch === 1 ? '#' : String.fromCharCode(ch);
  }
  return lines.map((line) => line.join('').trimEnd());
}
