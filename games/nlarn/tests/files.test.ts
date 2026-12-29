// SPDX-License-Identifier: GPL-3.0-or-later
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  EngineFiles,
  freeName,
  GAME_FILE,
  HOME,
  MEMORIALS,
  placeOf,
  readSave,
  SAVE_VERSION,
  savedGames,
  settledName,
  toImport,
  toStored,
  type EngineFS,
} from '../adapter/files.ts';

const text = (content: string) => new TextEncoder().encode(content);
/** What of a save file is looked at (game_save() in src/game.c). */
const saveFile = ({ name = 'Ann', level = 4, map = 3, version = SAVE_VERSION } = {}): Uint8Array =>
  new Uint8Array(
    gzipSync(
      JSON.stringify({
        nlarn_version: version,
        player: { name, level, position: (map << 24) | (5 << 8) | 9 },
      }),
    ),
  );
const stored = (bytes: Uint8Array, modifiedAt = 1) => ({ bytes, modifiedAt });

describe('a save file', () => {
  it('says who is in it, and where', async () => {
    expect(await readSave(saveFile())).toEqual({ version: SAVE_VERSION, name: 'Ann', level: 4, map: 3 });
    expect([0, 3, 12].map(placeOf)).toEqual(['town', 'caverns 3', 'volcano 2']);
  });
  it('is nothing else', async () => {
    expect(await readSave(new Uint8Array(50))).toBeNull();
    expect(await readSave(saveFile().slice(0, 40))).toBeNull();
    expect(await readSave(new Uint8Array(gzipSync('[1, 2]')))).toBeNull();
    expect(await readSave(new Uint8Array(gzipSync('{"nlarn_version":30}')))).toBeNull();
  });
  it('is on the start screen, the last one first', async () => {
    const files = new Map([
      ['Ann.sav', stored(saveFile(), 1)],
      ['Ben.sav', stored(saveFile({ name: 'Ben', level: 9, map: 12 }), 5)],
      ['nlarn.ini', stored(text('[nlarn]'), 9)],
      ['highscores', stored(new Uint8Array(3), 9)],
    ]);
    expect(await savedGames(files)).toEqual([
      { name: 'Ben', about: 'level 9, volcano 2', modifiedAt: 5 },
      { name: 'Ann', about: 'level 4, caverns 3', modifiedAt: 1 },
    ]);
  });
});

describe('storing', () => {
  it('keeps each character under the name', () => {
    const files = toStored(
      'Ann',
      new Map([
        [GAME_FILE, stored(saveFile())],
        ['nlarn.ini', stored(text('x'))],
      ]),
    );
    expect([...files.keys()]).toEqual(['Ann.sav', 'nlarn.ini']);
  });
  it('gives a new character a name of its own', () => {
    expect(freeName('Ann', new Set())).toBe('Ann');
    expect(freeName('Ann', new Set(['Ann.sav', 'Ann-2.sav']))).toBe('Ann-3');
    expect(freeName('Ångström the Great', new Set())).toBe('ngstrmtheGreat');
    expect(freeName('…', new Set())).toBe('Adventurer');
  });
  it('knows the name of the settings', () => {
    expect(settledName(stored(text('[nlarn]\ndifficulty=0\nname=Ann\n')))).toBe('Ann');
    expect(settledName(stored(text('[nlarn]\nname=\n')))).toBeUndefined();
    expect(settledName(undefined)).toBeUndefined();
  });
});

describe('an import', () => {
  const given = (path: string, bytes: Uint8Array) => ({ path, bytes, modifiedAt: 3 });
  it('replaces nobody', async () => {
    const here = new Map([['Ann.sav', stored(saveFile())]]);
    const added = await toImport([given('Ann.sav', saveFile({ level: 9 }))], here);
    expect([...added.keys()]).toEqual(['Ann-2.sav']);
    // The same file twice is one character.
    expect((await toImport([given('Ann.sav', saveFile())], here)).size).toBe(0);
  });
  it('takes a desktop’s files, whoever is in them', async () => {
    const files = [
      given('.nlarn/nlarn.sav', saveFile({ name: 'Bilbo' })),
      given('.nlarn/nlarn.ini', text('[nlarn]')),
      given('.nlarn/highscores', new Uint8Array(9)),
      given('Bilbo.txt', text('In memory')),
    ];
    expect([...(await toImport(files, new Map())).keys()]).toEqual([
      'Bilbo.sav',
      'nlarn.ini',
      'highscores',
      'Bilbo.txt',
    ]);
  });
  it('refuses what is not the game’s', async () => {
    await expect(toImport([given('photo.sav', new Uint8Array(900))], new Map())).rejects.toThrow('photo.sav');
    await expect(toImport([given('../<x>', new Uint8Array(9))], new Map())).rejects.toThrow(
      'not a file of NLarn',
    );
    await expect(toImport([given('old.sav', saveFile({ version: 28 }))], new Map())).rejects.toThrow(
      'another version',
    );
  });
});

describe('the engine’s files', () => {
  it('are taken when the game has written them, and once', () => {
    const files = new Map<string, { bytes: Uint8Array; time: number }>();
    const fs: EngineFS = {
      mkdir: () => {},
      readdir: (directory) => [
        '.',
        '..',
        ...[...files.keys()]
          .filter((path) => path.startsWith(`${directory}/`))
          .map((path) => path.slice(directory.length + 1)),
      ],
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
    const old = new Map([
      ['highscores', stored(new Uint8Array(3), 50)],
      ['Ann.txt', stored(text('In memory'), 50)],
    ]);
    const engine = new EngineFiles(fs, old);
    expect([...files.keys()]).toEqual([`${HOME}/highscores`, `${MEMORIALS}/Ann.txt`]);
    expect(engine.written(100).size).toBe(0);
    files.set(`${HOME}/${GAME_FILE}`, { bytes: new Uint8Array(9), time: 90 });
    files.set(`${HOME}/nlarn.sav.lock`, { bytes: new Uint8Array(0), time: 90 });
    expect([...engine.written(100).keys()]).toEqual([GAME_FILE]);
    expect(engine.written(100).size).toBe(0);
    // Nothing the player names can take the place of a character.
    files.set(`${MEMORIALS}/Ben.sav`, { bytes: new Uint8Array(9), time: 90 });
    expect([...engine.written(100).keys()]).toEqual(['Ben.sav.txt']);
    // It could not be stored: everything is given again.
    engine.forget();
    expect(engine.written(100).size).toBe(4);
  });
});
