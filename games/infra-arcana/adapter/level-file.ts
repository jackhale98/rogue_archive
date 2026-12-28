// SPDX-License-Identifier: AGPL-3.0-or-later
/** A level in progress as one file, to move it to another browser. */
import { PAGE_SIZE, type Page } from './engine.ts';
import type { Level } from './store.ts';

async function through(bytes: Uint8Array, stream: GenericTransformStream): Promise<Uint8Array> {
  const piped = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(piped).arrayBuffer());
}

/** Gzip of: the length of the header, the header (JSON), the pages. */
export async function packLevel(level: Level, pages: readonly Page[]): Promise<Uint8Array> {
  const header = new TextEncoder().encode(JSON.stringify({ level, pages: pages.map(([index]) => index) }));
  const bytes = new Uint8Array(4 + header.length + pages.length * PAGE_SIZE);
  new DataView(bytes.buffer).setUint32(0, header.length, true);
  bytes.set(header, 4);
  pages.forEach(([, page], i) => bytes.set(page, 4 + header.length + i * PAGE_SIZE));
  return through(bytes, new CompressionStream('gzip'));
}

export async function unpackLevel(packed: Uint8Array): Promise<{ level: Level; pages: Page[] }> {
  const broken = () => new Error('The file of the level in progress is damaged.');
  let bytes: Uint8Array;
  try {
    bytes = await through(packed, new DecompressionStream('gzip'));
  } catch {
    throw broken();
  }
  if (bytes.length < 4) throw broken();
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
  let header: { level: Level; pages: number[] };
  try {
    header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length))) as typeof header;
  } catch {
    throw broken();
  }
  const { level, pages } = header;
  const numbers = [level?.memory, level?.used, level?.asyncify, level?.stack, level?.ticks];
  const isSound =
    typeof level?.buildId === 'string' &&
    numbers.every((value) => Number.isInteger(value) && value >= 0) &&
    level.used <= level.memory &&
    level.memory <= 2 ** 31 &&
    Array.isArray(pages) &&
    pages.every(
      (index) => Number.isInteger(index) && index >= 0 && (index + 1) * PAGE_SIZE <= level.memory,
    ) &&
    bytes.length === 4 + length + pages.length * PAGE_SIZE;
  if (!isSound) throw broken();
  return {
    level,
    pages: pages.map((index, i) => {
      const at = 4 + length + i * PAGE_SIZE;
      return [index, bytes.slice(at, at + PAGE_SIZE)] as const;
    }),
  };
}
