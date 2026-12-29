// SPDX-License-Identifier: GPL-3.0-or-later
//
// A player who answers whatever the game asks by chance, the same way for the
// same seed. It knows a little: to hit what stands next to it, to walk to
// stairs, and that the shops sell things. With `wizard` it uses the game's own
// wizard mode to see deep levels and rare items.
import { lineOf, ScriptHost } from './engine.mjs';

const ESC = '\x1b';
const RETURN = '\r';
/** The digits of the eight directions on the map: dx + 3 * -dy + 5. */
const towards = (dx, dy) => String(5 + Math.sign(dx) - 3 * Math.sign(dy));
const TO_ROGUELIKE = {
  1: 'b',
  2: 'j',
  3: 'n',
  4: 'h',
  5: '.',
  6: 'l',
  7: 'y',
  8: 'k',
  9: 'u',
};

export class RandomHost extends ScriptHost {
  constructor(seed, waits, { wizard = false } = {}) {
    super([]);
    this.state = seed * 7919 + 17;
    this.left = waits;
    this.wizard = wizard;
    this.played = [];
    this.kinds = new Map();
    this.deaths = 0;
  }

  random(n) {
    // mulberry32
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  }

  one(choices) {
    return choices[this.random(choices.length)];
  }

  letter(n) {
    return String.fromCharCode(97 + n);
  }

  nextLine() {
    if (this.left-- <= 0) return undefined;
    const { ask } = this.asked;
    this.kinds.set(ask.kind, (this.kinds.get(ask.kind) ?? 0) + 1);
    const line = lineOf([...this.answer(this.asked)].map((c) => c.charCodeAt(0)));
    this.played.push(line);
    return line;
  }

  answer({ ask, status, scene }) {
    const go = (digit) => (status?.roguelike ? TO_ROGUELIKE[digit] : digit);
    switch (ask.kind) {
      case 'create':
        if (this.random(25) === 0 && ['race', 'sex', 'class'].includes(ask.step)) return '?';
        if (ask.step === 'race' || ask.step === 'class') return this.one(ask.choices).key;
        if (ask.step === 'sex') return this.one(['m', 'f']);
        if (ask.step === 'roll') return this.random(3) ? ESC : ' ';
        return ' ';
      case 'more':
        return this.one([' ', RETURN, ESC]);
      case 'yesno':
        if (/quit/.test(ask.prompt)) return this.random(3) ? 'n' : 'y';
        return this.random(10) ? this.one(['y', 'y', 'n']) : ESC;
      case 'text':
        if (ask.about === 'name') return `${this.one(['Ann', 'Bo', '', 'Cy the 3rd'])}${RETURN}`;
        if (/Rest/.test(ask.prompt)) return this.one([`*${RETURN}`, `50${RETURN}`, `7x\b5${RETURN}`, ESC]);
        if (/level/.test(ask.prompt)) return `${1 + this.random(45)}${RETURN}`;
        if (/File/.test(ask.prompt)) return this.one([`note.txt${RETURN}`, ESC]);
        if (ask.about === 'record') return this.one([RETURN, ESC, `tomb.txt${RETURN}`]);
        if (/Strength|Intell|Wisdom|Dexter|Constit|Charis/.test(ask.prompt))
          return `${this.one([18, 60, 118])}${RETURN}`;
        if (/Hit points/.test(ask.prompt)) return `900${RETURN}`;
        if (/Mana/.test(ask.prompt)) return `300${RETURN}`;
        if (/Gold/.test(ask.prompt)) return `90000${RETURN}`;
        return this.one([ESC, `${this.random(9)}${RETURN}`]);
      case 'haggle':
        return this.haggle(ask);
      case 'direction':
        return this.random(12)
          ? go(this.one(['1', '2', '3', '4', '6', '7', '8', '9', ...(ask.self ? ['5'] : [])]))
          : ESC;
      case 'item': {
        if (this.random(12) === 0) return ESC;
        if (this.random(10) === 0)
          return ask.gear ? this.one(['*', ' ', '/']) : this.one(['*', '/', '1', '~']);
        const letter = this.letter(this.one(ask.choices.length ? ask.choices : [0]));
        return this.random(8) ? letter : letter.toUpperCase();
      }
      case 'gear':
        return this.one([ESC, ESC, 'w', 'w', 'e', 'i', 't', 'd', 'x', '?']);
      case 'ring':
        return this.one(['l', 'r', 'L', 'R', ESC]);
      case 'store':
        return this.one(['p', 'p', 'p', 's', 's', 'b', 'i', 'w', ESC, ESC]);
      case 'ware':
        return this.random(8) ? this.letter(this.random(Math.min(12, ask.wares.length))) : ESC;
      case 'spell':
      case 'learn': {
        if (!ask.spells.length || this.random(12) === 0) return this.one([ESC, '*']);
        const { key } = this.one(ask.spells);
        return this.random(6) ? key : key.toUpperCase();
      }
      case 'symbol':
        return this.one(['k', 'r', 'o', 'D', '@', ',', scene?.monsters[0]?.symbol ?? 'p']);
      case 'look':
        return this.one([' ', ' ', 'r', ESC]);
      case 'options':
        return this.one([RETURN, '-', ESC, ESC, ...(ask.at === 1 ? [] : ['y', 'n'])]);
      case 'count':
        return ask.command ? this.command(this.asked, go) : `${this.random(30)}${this.one([' ', 's', 'R'])}`;
      case 'command':
        return this.command(this.asked, go);
      default:
        return this.random(5) ? ' ' : ESC;
    }
  }

  haggle(ask) {
    const near = (part) => String(Math.max(1, Math.round(ask.price * part)));
    if (ask.step && this.random(2)) return RETURN;
    return this.one([
      `${ask.price}${RETURN}`,
      `${ask.price}${RETURN}`,
      `${near(ask.selling ? 1.6 : 0.6)}${RETURN}`,
      `${near(ask.selling ? 1.2 : 0.85)}${RETURN}`,
      `+3${RETURN}`,
      `${near(ask.selling ? 0.5 : 2)}${RETURN}`,
      ESC,
    ]);
  }

  command({ status, scene }, go) {
    const [x, y] = scene.at;
    if (this.wizard && !status.wizard) return '\x17'; // ^W
    if (this.wizard && this.random(60) === 0)
      return this.one(['\x04', '\x05', '\x07', '\x07', '\x01', '\x14']);
    const beside = scene.monsters.find((m) => Math.max(Math.abs(m.x - x), Math.abs(m.y - y)) === 1);
    if (beside && this.random(8)) return go(towards(beside.x - x, beside.y - y));
    if (scene.here?.kind === 'down' && this.random(3)) return '>';
    if (scene.here?.kind === 'up' && this.random(3) === 0) return '<';
    if (this.random(3) === 0) {
      // Towards what is worth a visit, if there is one in sight.
      const { characters, width, height } = this.map;
      const goals = status.depth === 0 && this.random(3) ? '123456' : '>';
      let best = null;
      for (let i = 0; i < width * height; i++) {
        if (!goals.includes(String.fromCharCode(characters[i] || 32))) continue;
        const dx = (i % width) - x;
        const dy = Math.floor(i / width) - y;
        const far = Math.max(Math.abs(dx), Math.abs(dy));
        if (far && (!best || far < best.far)) best = { dx, dy, far };
      }
      if (best) return go(towards(best.dx, best.dy));
    }
    const door = scene.near.find(({ kind }) => ['door', 'chest', 'trap', 'rubble', 'ore'].includes(kind));
    if (door && this.random(3) === 0)
      return { door: 'o', chest: 'o', trap: 'D', rubble: 'T', ore: 'T' }[door.kind].replace(
        'T',
        status.roguelike ? '\x0a' : 'T',
      );
    if (this.random(5) < 3)
      return status.roguelike ? this.one([...'hjklyubnHJKLYUBN']) : this.one([...'12346789', ...'....']);
    if (this.random(3))
      return status.roguelike
        ? this.one([...'qrzZEmpwtTidexcsRSfGFvCPMW=/{#-V3', '\x10'])
        : this.one([...'qraumpEwtfdiexclsRjBGFvCbML=/{S-V#5', '\x10']);
    return this.one([' ', '~', '^', '\x10', '?', '\x16', '\x0b', '\x18'].slice(0, this.random(40) ? 5 : 8));
  }
}

/** What it makes for itself: a sword, and more rings than hands. */
const MADE = [50, 143, 142, 139];
const TO_WEAR = /Zweihander|Ring/;
/** What the wizard mode's questions for numbers get. */
const NUMBERS = [
  [/which level/, 50],
  [/Hit points/, 32000],
  [/Strength|Dexterity|Constitution/, 118],
  [/3 - 118/, 18],
  [/Base to hit/, 200],
  [/Stealth/, -1],
  [/Rest/, 30],
];

/**
 * Makes a character who can win, with the wizard mode, goes to the fiftieth
 * level and waits there for the Balrog. Then it retires.
 */
export class WinnerHost extends RandomHost {
  constructor(seed) {
    super(seed, 6000, { wizard: true });
    this.steps = [];
    this.prepared = false;
    this.cured = false;
    this.unseen = 0;
    this.made = 0;
    this.ringed = false;
  }

  number(prompt) {
    if (/object ID/.test(prompt)) return MADE[this.made++ % MADE.length];
    return (NUMBERS.find(([words]) => words.test(prompt)) ?? [null, 1])[1];
  }

  answer(asked) {
    const { ask, status, scene } = asked;
    switch (ask.kind) {
      case 'create':
        if (ask.step === 'race') return 'g'; // a half-orc
        if (ask.step === 'class') return 'a'; // a warrior
        return ask.step === 'sex' ? 'f' : ESC;
      case 'yesno':
        return 'y';
      case 'text':
        if (ask.about) return RETURN;
        return `${this.number(ask.prompt)}${RETURN}`;
      case 'options':
        // The other keys, which have the wizard mode's %.
        return ask.options[6].on ? ESC : ask.at === 6 ? 'y' : RETURN;
      case 'command':
        break;
      case 'item':
        return ask.gear ? this.letter(scene.pack.findIndex(({ text }) => TO_WEAR.test(text))) : ESC;
      case 'ring':
        this.ringed = true;
        return 'l';
      default:
        return ' ';
    }
    const go = (digit) => TO_ROGUELIKE[digit];
    if (status.winner) return 'Q'; // retires
    if (!status.roguelike) return '=';
    if (!status.wizard) return '\x17';
    if (!this.steps.length && !this.prepared) {
      this.prepared = true;
      this.steps = ['\x05', ...Array(26).fill('+'), '%', '%', '%', '%'];
    }
    if (this.steps.length) return this.steps.shift();
    if (!this.ringed) {
      if (scene.pack.some(({ text }) => TO_WEAR.test(text))) return 'w';
      const made = scene.near.find(({ kind }) => kind === 'item');
      if (made) return go(made.dir);
      return this.random(20) ? go(this.one(['1', '2', '3', '4', '6', '7', '8', '9'])) : '%';
    }
    if (status.depth === 0) return '\x04'; // ^D
    // ^A, which takes no time: only in the next turn does it help.
    this.cured = !this.cured && status.is.some((word) => ['blind', 'confused', 'afraid'].includes(word));
    if (this.cured) return '\x01';
    if (status.hp < 8000 || status.stats[0].now !== '18/100') return '\x05';
    const [x, y] = scene.at;
    const balrog = scene.monsters.find(({ name }) => name === 'Balrog');
    const near = (m) => Math.max(Math.abs(m.x - x), Math.abs(m.y - y)) === 1;
    if (balrog) this.unseen = 0;
    else if (++this.unseen > 60) {
      this.unseen = 0;
      return '\x04'; // another fiftieth level
    }
    if (balrog && (near(balrog) || this.random(3))) return go(towards(balrog.x - x, balrog.y - y));
    const other = scene.monsters.find(near);
    if (other) return go(towards(other.x - x, other.y - y));
    if (scene.monsters.length > 8 && this.random(4) === 0) return '\x06'; // ^F spares the Balrog
    return this.random(12) ? this.one(['s', '.', 'R']) : '\x14';
  }
}
