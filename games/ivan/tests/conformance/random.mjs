// SPDX-License-Identifier: GPL-2.0-or-later
//
// A player that answers whatever the game asks by chance: it walks, fights,
// opens what it carries, dies and starts again. What it did is a script, which
// the native program can play as well (replay.mjs). It finds what scripts
// written by hand do not think of: a crash on the world map and one at every
// death were found this way.
import { ScriptHost } from './engine.mjs';

const DIRECTIONS = [327, 328, 329, 331, 333, 335, 336, 337];
const ESCAPE = 27;
const COMMANDS = [...'kktCCoOpG_hsuldeDTraz!fnwWxXm@iE,<>.V'];

export class RandomHost extends ScriptHost {
  constructor(seed, waits, options = {}) {
    super([], { ...options, seed });
    this.state = Math.imul(seed, 2654435761) >>> 0;
    this.left = waits;
    this.played = [];
    this.deaths = 0;
  }

  /** From 0 up to n. */
  chance(n) {
    this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0;
    return Math.floor((this.state / 2 ** 32) * n);
  }

  one(list) {
    return list[this.chance(list.length)];
  }

  ask(json) {
    this.current = JSON.parse(json);
    const { kind, text } = this.current.ask;
    if (kind === 'page' && text.startsWith('Unfortunately you died')) this.deaths++;
    super.ask(json);
  }

  nextLine() {
    if (this.left-- > 0) {
      const line = this.answer(this.current);
      this.played.push(line);
      this.lines.push(line);
    }
    super.nextLine();
  }

  answer({ ask, view }) {
    const key = (code) => `key ${typeof code === 'string' ? code.charCodeAt(0) : code}`;
    const square = () => `click ${this.chance(view.area[0])} ${this.chance(view.area[1])}`;
    switch (ask.kind) {
      case 'command': {
        if (view.wilderness && !this.entered) {
          this.entered = true;
          return key('>');
        }
        const what = this.chance(100);
        if (what < 45) return key(this.one(DIRECTIONS));
        if (what < 60) return key('g');
        return what < 70 ? square() : key(this.one(COMMANDS));
      }
      case 'menu':
        this.entered = false;
        return 'pick 0';
      case 'list': {
        const choices = ask.entries.filter(({ pick }) => pick !== undefined);
        // After a death, on to the next game.
        if (ask.title[0]?.text.startsWith('Unfortunately you died')) return 'pick 0';
        return choices.length && this.chance(3) ? `pick ${this.one(choices).pick}` : key(ESCAPE);
      }
      case 'yesno':
        return key(!/save|quit|abandon/i.test(ask.topic) && this.chance(5) ? 'y' : 'n');
      case 'keys':
        return key(this.chance(4) ? this.one(ask.keys) : ESCAPE);
      case 'direction':
        return key(ask.self && !this.chance(6) ? '.' : this.one(DIRECTIONS));
      case 'position':
        return this.chance(2) ? square() : key(this.chance(2) ? this.one(DIRECTIONS) : ESCAPE);
      // Crafting asks again until it knows the name.
      case 'text':
        return ask.cancel && this.chance(2) ? key(ESCAPE) : 'text Tester';
      case 'number':
        return `text ${1 + this.chance(9)}`;
      case 'range':
        return key(this.chance(2) ? '>' : 13);
      case 'key':
        return key(this.one([...DIRECTIONS, ...(ask.topic.includes('autoexplore') ? 'x>' : '.i'), ESCAPE]));
      default:
        return key(32);
    }
  }
}
