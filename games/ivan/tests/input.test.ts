// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import {
  COMMANDS,
  EVENT,
  KEY,
  OWN,
  PALETTE,
  answerText,
  clickEvent,
  commandEvents,
  keyToEvent,
  stepTo,
  textToEvents,
} from '../adapter/input.ts';

const key = (name: string, code = '', modifiers = {}) =>
  ({
    type: 'key',
    key: name,
    code,
    modifiers: { shift: false, ctrl: false, alt: false, meta: false, ...modifiers },
  }) as const;

describe('keys', () => {
  it('are the character they make, or the game’s own code', () => {
    expect(keyToEvent(key('S', 'KeyS', { shift: true }))).toEqual([EVENT.key, 83, 0]);
    expect(keyToEvent(key('ArrowUp', 'ArrowUp'))).toEqual([EVENT.key, KEY.up, 0]);
    expect(keyToEvent(key('F1', 'F1'))).toEqual([EVENT.key, KEY.help, 0]);
    expect(keyToEvent(key('c', 'KeyC', { ctrl: true }))).toEqual([EVENT.key, 99, 1]);
  });

  it('of the number pad are directions, except in a name', () => {
    expect(keyToEvent(key('7', 'Numpad7'))).toEqual([EVENT.key, KEY.home, 0]);
    expect(keyToEvent(key('7', 'Numpad7'), true)).toEqual([EVENT.key, 55, 0]);
  });

  it('the game does not know are left out', () => {
    expect(keyToEvent(key('ä', 'Quote'))).toBeNull();
    expect(keyToEvent(key('AudioVolumeUp'))).toBeNull();
    expect(keyToEvent(key('s', 'KeyS', { alt: true }))).toBeNull();
    // AltGr
    expect(keyToEvent(key('@', 'KeyQ', { alt: true, ctrl: true }))).toEqual([EVENT.key, 64, 0]);
  });
});

it('typed text is keys, and an answer in one go is characters and their end', () => {
  expect(textToEvents('Aé\n')).toEqual([
    [EVENT.key, 65, 0],
    [EVENT.key, KEY.enter, 0],
  ]);
  expect(answerText(7, 'Bé')).toEqual([
    [EVENT.char, 7, 66],
    [EVENT.submit, 7, 0],
  ]);
  expect(clickEvent(7, 3, 30)).toEqual([EVENT.click, 7, (3 << 16) | 30]);
});

it('every command has a key, and no two on the map have the same', () => {
  const own: string[] = Object.values(OWN);
  expect(COMMANDS.filter(({ id }) => commandEvents(id) === null).map(({ id }) => id)).toEqual(own);
  const sent = PALETTE.filter((id) => !own.includes(id)).map((id) => JSON.stringify(commandEvents(id)));
  expect(new Set(sent).size).toBe(sent.length);
  expect(commandEvents('save')).toEqual({ event: [EVENT.key, 'S'.charCodeAt(0), 0], then: [] });
  expect(commandEvents('shell:palette')).toBeNull();
});

it('the ways to go have their key once the game asks where to', () => {
  expect(commandEvents('to-down')).toEqual({
    event: [EVENT.key, 'g'.charCodeAt(0), 0],
    then: [
      { on: ['key'], code: '>'.charCodeAt(0) },
      { on: ['position'], code: 32 },
    ],
  });
});

it('a step towards a square is the direction’s key', () => {
  expect(stepTo([5, 5], [6, 4])).toEqual([EVENT.key, KEY.pageUp, 0]);
  expect(stepTo([5, 5], [1, 5])).toEqual([EVENT.key, KEY.left, 0]);
  expect(stepTo([5, 5], [5, 9])).toEqual([EVENT.key, KEY.down, 0]);
});
