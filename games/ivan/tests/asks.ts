// SPDX-License-Identifier: GPL-2.0-or-later
/** Waits as port/ask.cpp writes them, for the tests of what the page makes of them. */
import type { Ask, ListEntry, MapView, Question, Scene, Status } from '../adapter/ask.ts';

export const STATUS: Status = {
  name: 'Tester',
  title: 'neutral human',
  hp: 37,
  maxHp: 37,
  bad: false,
  attributes: [
    { name: 'AStr', value: 10, color: '#ffffff' },
    { name: 'Dex', value: 8, base: 10, color: '#ff0000' },
  ],
  height: 175,
  weight: 72,
  gold: 12,
  place: 'New Attnam',
  day: 1,
  hour: 12,
  minute: 5,
  turn: 40,
  body: [
    { name: 'torso', hp: 20, maxHp: 20, usable: true, vital: true },
    { name: 'left arm', hp: 6, maxHp: 6, usable: true, vital: false },
  ],
  notes: [],
  running: false,
};

export const SCENE: Scene = {
  here: {},
  near: {},
  foes: [],
  carried: { items: 1 },
  gods: [],
  hunger: 0,
  load: 0,
  tired: 0,
  ways: { unknown: true },
};

export const VIEW: MapView = {
  at: [16, 32],
  squares: [64, 64],
  camera: [0, 0],
  area: [64, 64],
  player: [32, 32],
  wilderness: false,
};

export const ask = (question: Question, more: Partial<Ask> = {}): Ask => ({
  wait: 12,
  ask: question,
  messages: [],
  status: STATUS,
  scene: SCENE,
  view: VIEW,
  ...more,
});

const GREY = '#949694';

/** A list: entries that are only texts are headings, those with a number can be chosen. */
export const list = (title: string[], entries: (string | [string, string?])[], selectable = true): Ask => {
  let pick = 0;
  return ask({
    kind: 'list',
    selectable,
    selected: 0,
    title: title.map((text) => ({ text, color: '#ffffff' })),
    entries: entries.map((entry): ListEntry => {
      if (typeof entry === 'string') return { text: entry, color: GREY };
      const [text, help] = entry;
      return { text, color: GREY, ...(help ? { help } : {}), ...(selectable ? { pick: pick++ } : {}) };
    }),
  });
};
