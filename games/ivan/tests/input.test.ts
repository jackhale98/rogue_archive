// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from 'vitest';
import {
  COMMANDS,
  EVENT,
  KEY,
  PALETTE,
  answerText,
  clickEvent,
  commandEvent,
  keyToEvent,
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
  expect(COMMANDS.filter(({ id }) => commandEvent(id) === null)).toEqual([]);
  const sent = PALETTE.map((id) => commandEvent(id)!.join());
  expect(new Set(sent).size).toBe(sent.length);
  expect(commandEvent('save')).toEqual([EVENT.key, 'S'.charCodeAt(0), 0]);
  expect(commandEvent('shell:palette')).toBeNull();
});
