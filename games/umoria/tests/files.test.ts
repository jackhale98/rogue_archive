// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  EngineFiles,
  freeName,
  GAME_FILE,
  HOME,
  MEMORY_FILE,
  readSave,
  savedGames,
  toImport,
  toStored,
  type EngineFS,
} from '../adapter/files.ts';

/** The beginning of a save file as src/game_save.cpp writes it, each byte mixed with the one before. */
function saveFile({ name = 'Ada', dead = false, hp = 9, level = 4, met = 2 } = {}): Uint8Array {
  const bytes: number[] = [];
  const byte = (...values: number[]) => values.forEach((value) => bytes.push(value & 255));
  const short = (value: number) => byte(value, value >> 8);
  const zeros = (many: number) => byte(...Array<number>(many).fill(0));
  for (let i = 0; i < met; i++) {
    short(i + 1);
    zeros(20);
  }
  short(0xffff);
  zeros(3);
  byte(dead ? 0x80 : 0);
  byte(...[...name].map((letter) => letter.charCodeAt(0)), 0);
  zeros(1 + 4 + 4 + 4 + 2 + 2 + 2 + 2);
  short(level);
  zeros(2 + 18 * 2);
  byte(1, 2); // Mage, Elf
  zeros(1 + 1 + 2 + 2);
  short(hp);
  zeros(200);
  const file = [5, 7, 15, 77];
  for (const value of bytes) file.push(value ^ file.at(-1)!);
  return Uint8Array.from(file);
}
const stored = (bytes: Uint8Array, modifiedAt = 1) => ({ bytes, modifiedAt });

describe('a save file', () => {
  it('says who is in it', () => {
    expect(readSave(saveFile())).toEqual({
      name: 'Ada',
      race: 'Elf',
      class: 'Mage',
      level: 4,
      hp: 9,
      dead: false,
    });
    expect(readSave(saveFile({ hp: -3 }))?.hp).toBe(-3);
    expect(readSave(saveFile({ dead: true }))?.dead).toBe(true);
  });
  it('is nothing else', () => {
    expect(readSave(new Uint8Array(500))).toBeNull();
    expect(readSave(saveFile().slice(0, 40))).toBeNull();
    // Garbage after the version does not hang.
    expect(readSave(Uint8Array.from({ length: 400 }, (_, i) => (i < 3 ? [5, 7, 15][i]! : 0)))).toBeNull();
  });
  it('is on the start screen, the last one first, without what the dead have learnt', () => {
    const files = new Map([
      ['Ada.sav', stored(saveFile(), 1)],
      ['Ben.sav', stored(saveFile({ name: 'Ben', hp: -1 }), 5)],
      [MEMORY_FILE, stored(saveFile({ dead: true }), 9)],
      ['scores.dat', stored(new Uint8Array(3), 9)],
    ]);
    expect(savedGames(files)).toEqual([
      { name: 'Ben', about: 'Elf Mage, killed', modifiedAt: 5 },
      { name: 'Ada', about: 'level 4 Mage', modifiedAt: 1 },
    ]);
  });
});

describe('storing', () => {
  it('keeps each character under the name, and the dead only as memory', () => {
    const alive = toStored('Ada', new Map([[GAME_FILE, stored(saveFile())]]));
    expect([[...alive.written.keys()], alive.removed]).toEqual([['Ada.sav'], []]);
    const dead = toStored(
      'Ada',
      new Map([
        [GAME_FILE, stored(saveFile({ dead: true }))],
        ['scores.dat', stored(new Uint8Array(3))],
      ]),
    );
    expect([[...dead.written.keys()], dead.removed]).toEqual([[MEMORY_FILE, 'scores.dat'], ['Ada.sav']]);
  });
  it('gives a new character a name of its own', () => {
    expect(freeName('Ada', new Set())).toBe('Ada');
    expect(freeName('Ada', new Set(['Ada.sav', 'Ada-2.sav']))).toBe('Ada-3');
    expect(freeName('Ångström the Great', new Set())).toBe('ngstrmtheGreat');
  });
});

describe('an import', () => {
  const given = (path: string, bytes: Uint8Array) => ({ path, bytes, modifiedAt: 3 });
  it('replaces nobody', () => {
    const here = new Map([['Ada.sav', stored(saveFile())]]);
    const added = toImport([given('Ada.sav', saveFile({ level: 9 }))], here);
    expect([...added.keys()]).toEqual(['Ada-2.sav']);
    // The same file twice is one character.
    expect(toImport([given('Ada.sav', saveFile())], here).size).toBe(0);
  });
  it('takes a desktop’s file, whoever is in it', () => {
    expect([...toImport([given('games/game.sav', saveFile({ name: 'Bilbo' }))], new Map()).keys()]).toEqual([
      'Bilbo.sav',
    ]);
    expect([...toImport([given('game.sav', saveFile({ dead: true }))], new Map()).keys()]).toEqual([
      MEMORY_FILE,
    ]);
  });
  it('refuses what is not the game’s', () => {
    expect(() => toImport([given('photo.sav', new Uint8Array(900))], new Map())).toThrow('photo.sav');
    expect(() => toImport([given('../<x>', new Uint8Array(9))], new Map())).toThrow('not a file of Umoria');
  });
});

describe('the engine’s files', () => {
  it('are taken when the game has written them, and once', () => {
    const files = new Map<string, { bytes: Uint8Array; time: number }>();
    const fs: EngineFS = {
      readdir: () => ['.', '..', ...[...files.keys()].map((path) => path.slice(HOME.length + 1))],
      stat: (path) => ({
        mode: 0,
        size: files.get(path)!.bytes.length,
        mtime: new Date(files.get(path)!.time),
      }),
      isDir: () => false,
      readFile: (path) => files.get(path)!.bytes,
      writeFile: (path, bytes) => void files.set(path, { bytes, time: 0 }),
      utime: (path, _, time) => void (files.get(path)!.time = time),
    };
    const engine = new EngineFiles(fs, new Map([['scores.dat', stored(new Uint8Array(3), 50)]]));
    expect(engine.written(100).size).toBe(0);
    files.set(`${HOME}/${GAME_FILE}`, { bytes: new Uint8Array(9), time: 90 });
    expect([...engine.written(100).keys()]).toEqual([GAME_FILE]);
    expect(engine.written(100).size).toBe(0);
    // It could not be stored: it is given again.
    engine.forget([GAME_FILE]);
    expect([...engine.written(100).keys()]).toEqual([GAME_FILE]);
  });
});
