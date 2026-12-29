// SPDX-License-Identifier: GPL-2.0-or-later
//
// node play.mjs <script> <data directory>: plays a script (host-script.cpp
// explains its lines) with the WebAssembly build and prints what the game asked.
// IVAN_SEED, IVAN_WIDTH and IVAN_HEIGHT as for the native program.
import { readFileSync, writeFileSync } from 'node:fs';
import { copyOut, loadFiles, play } from './engine.mjs';

const [script, home] = process.argv.slice(2);
if (!home) {
  console.error('usage: node play.mjs <script> <data directory>');
  process.exit(2);
}
const { end, asks, module } = await play(await loadFiles(), readFileSync(script, 'utf8').split('\n'), {
  home,
  log: (line) => console.error(line),
  seed: Number(process.env.IVAN_SEED ?? 0),
  width: Number(process.env.IVAN_WIDTH ?? 0),
  height: Number(process.env.IVAN_HEIGHT ?? 0),
  onShot: (name, { picture, width, height }) =>
    writeFileSync(
      name,
      Buffer.concat([
        Buffer.from(`P6 ${width} ${height} 255\n`),
        Buffer.from(picture.filter((_, i) => i % 4 !== 3)),
      ]),
    ),
});
for (const json of asks) console.log(json);
console.log(end.over ? 'the script is over' : JSON.stringify(end));
copyOut(module.FS, '/save', home);
console.error(`memory: ${(module.HEAPU8.length / 1048576).toFixed(1)} MiB`);
process.exit(0);
