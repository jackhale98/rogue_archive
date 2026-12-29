// SPDX-License-Identifier: GPL-3.0-or-later
//
// Three players. RandomHost answers whatever the game asks by chance, the same
// way for the same seed; it knows a little: to hit what stands next to it, to
// travel to stairs and buildings, and what the lists offer. TourHost goes
// everywhere in the town and tries everything there, to see every kind of
// question. WinnerHost wins the game. They use the game's own wizard mode, the
// first one only if told so.
import { ScriptHost } from './engine.mjs';

/** The digits of the eight directions, as on a number pad. */
export const towards = (dx, dy) => String(5 + Math.sign(dx) - 3 * Math.sign(dy));

const COMMANDS = 'hjklyubnHJKLYUBNw.:,\\aAcCDdFfiopqrRsSTtvVWx$P'.replace('\\', '\\\\');
const RARE = ['^A', '^D', '^I', '^L', '^P', '^R', '^V', '?', '/', 'g', ';', '@scores'];
/** Among them - and +, a level down and up. */
const WIZARD = ['^F', '*', '-', '-', '-', '+', '^T', '^T', '^G', '^X', '&'];

export class RandomHost extends ScriptHost {
  constructor(seed, waits, { wizard = false } = {}) {
    super([], { seed });
    this.state = seed * 7919 + 17;
    this.left = waits;
    this.wizard = wizard;
    this.played = [];
    this.kinds = new Map();
  }

  chance(n) {
    // mulberry32
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  }

  one(choices) {
    return choices[this.chance(choices.length)];
  }

  nextLine() {
    if (this.left-- <= 0) return undefined;
    const { ask } = this.asked;
    this.kinds.set(ask.kind, (this.kinds.get(ask.kind) ?? 0) + 1);
    const line = this.answer(this.asked);
    this.played.push(line);
    return line;
  }

  answer(asked) {
    const { ask } = asked;
    if (asked.keeps && ask.kind !== 'command' && this.chance(4) === 0) return '@keep';
    switch (ask.kind) {
      case 'command':
        return this.command(asked);
      case 'run':
        return this.one([...'12346789hjklyubn', '\\e', '5']);
      case 'menu': {
        const on = ask.options.map((o, i) => (o.off ? -1 : i)).filter((i) => i >= 0);
        if (this.chance(8) === 0 || !on.length) return '\\e';
        if (this.chance(20) === 0) return this.one(['\\D\\r', '\\U\\r', '\\E\\r', ' ', '\\D', '\\P', '\\N']);
        return this.one([`@choose ${this.one(on)}`, this.key(ask.options[this.one(on)].key) || '\\r']);
      }
      case 'yesno':
        if (/quit/i.test(ask.text ?? '')) return this.chance(3) ? '@choose 1' : '@choose 0';
        if (/Really die/.test(ask.text ?? '')) return this.chance(8) ? '@choose 1' : '@choose 0';
        return this.one(['@choose 0', '@choose 0', '@choose 1', '\\e', 'y', 'n']);
      case 'list':
        return this.list(ask);
      case 'spells':
        if (this.chance(8) === 0 || !ask.spells.length) return '\\e';
        if (this.chance(8) === 0) return this.one(['\\D\\r', '\\E\\r', this.one(ask.spells).code]);
        return `@choose ${this.chance(ask.spells.length)}`;
      case 'monsters':
        return this.chance(6) ? `@choose ${this.chance(ask.names.length)}` : '\\e';
      case 'count':
        return this.one([`@count ${this.chance(40)}`, '\\r', '\\e', '12\\r', `@count ${ask.value}`]);
      case 'text':
        if (ask.monsters)
          return this.chance(8) ? `@text ${this.one(ask.monsters).key}` : this.one(['\\e', '@text ']);
        return this.one(['@text a note', '\\e', '@text ', 'x\\r', '@text ééé ▲']);
      case 'direction':
        return this.chance(10) && ask.directions.length ? String(this.one(ask.directions)) : '\\e';
      case 'position':
        return this.position(asked);
      case 'pickup':
        return this.chance(3) ? '\\e' : `@choose ${this.chance(13)}`;
      default:
        return this.one([' ', '\\e', '\\r']);
    }
  }

  key(key) {
    return key === '^' || key === '\\' ? (key === '^' ? '^^' : '\\\\') : key;
  }

  list(ask) {
    if (!ask.items.length) return '\\e';
    const offered = (ask.actions ?? []).filter((action) => action.for.length);
    if (!ask.actions) return this.chance(8) ? `@choose ${this.chance(ask.items.length)}` : '\\e';
    if (!offered.length || this.chance(5) === 0) return this.one(['\\e', '\\e', '\\D', '\\E', '?', '\\H']);
    const action = this.one(offered);
    return `@act ${this.one(action.for)} ${action.key}`;
  }

  position({ scene, ask }) {
    if (this.chance(10) === 0) return this.one(['\\e', ' ', '@', '\\r', '1\\r', '\\D\\r']);
    const goals = ask.travel ? scene.landmarks : scene.monsters;
    if (goals.length && this.chance(6)) {
      const { x, y } = this.one(goals);
      return `@aim ${x} ${y}`;
    }
    return `@aim ${this.chance(67)} ${this.chance(17)}`;
  }

  command({ status, scene }) {
    const [x, y] = scene.at;
    if (this.wizard && !status.wizard) return '^W';
    if (this.chance(600) === 0) return this.one(['^S', '^Q']);
    if (this.chance(12) === 0) return '@keep';
    if (this.wizard) {
      // Strong enough for a while down there, and out of the town.
      if (status.level < 12 && this.chance(3) === 0) return '^X';
      if (status.hp * 2 < status.maxHp && this.chance(3)) return '&';
      if (status.map === 0 && this.chance(5) === 0) return '-';
    }
    if (this.wizard && this.chance(40) === 0) return this.one(WIZARD);
    const beside = scene.monsters.find((m) => m.foe && Math.max(Math.abs(m.x - x), Math.abs(m.y - y)) === 1);
    if (beside && this.chance(8)) return towards(beside.x - x, beside.y - y);
    if (scene.here.what === 'LS_STAIRSDOWN' && this.chance(2)) return '>';
    if (scene.here.what && this.chance(3) === 0)
      return this.one(['\\r', '>', '<', 'S', 'F', 'p', 'q', 'A', 'R']);
    if (scene.here.items && this.chance(2)) return ',';
    if (scene.landmarks.length && this.chance(6) === 0) return 'v';
    const door = scene.near.find((n) => n.what === 'LS_CLOSEDDOOR');
    if (door && this.chance(2)) return 'o';
    if (this.chance(3) === 0) return this.click(scene);
    if (this.chance(2)) return this.one([...'12346789', ...'HJKLYUBN']);
    if (this.chance(8) === 0) return this.one(RARE);
    const command = this.one([...COMMANDS]);
    return command === '\\' ? '\\\\' : command;
  }

  /** The left button goes somewhere or attacks, the right one opens a menu. */
  click({ landmarks, monsters }) {
    const goals = [...landmarks, ...monsters];
    const { x, y } =
      goals.length && this.chance(3) ? this.one(goals) : { x: this.chance(67), y: this.chance(17) };
    return `@mouse ${x} ${y} ${this.chance(3) ? 4 : 0o4 << 10}`;
  }
}

/** How the town, the caverns and the volcano follow each other: - and + go from one to the next. */
const BOTTOM = 13;

/**
 * With the wizard mode: down to the bottom of the volcano, where the potion
 * is, and home with it.
 */
export class WinnerHost extends RandomHost {
  constructor(seed) {
    super(seed, 800, { wizard: true });
    this.tried = new Set();
    this.lit = false;
  }

  answer(asked) {
    const { ask, status, scene } = asked;
    const next = this.next;
    this.next = null;
    switch (ask.kind) {
      case 'position':
        return next ?? '\\e';
      case 'yesno':
        return /Really die/.test(ask.text) ? '@choose 1' : '@choose 0';
      case 'menu':
        // A strong character; at home the only thing to do is to give her the potion.
        return '@choose 0';
      case 'command':
        break;
      default:
        return ' ';
    }
    if (!status.wizard) return '^W';
    if (status.level < 30) return '^X';
    if (status.hp * 2 < status.maxHp) return '&';
    const cure = scene.pack.some((item) => item.what === 'PO_CURE_DIANTHR');
    if (!cure) {
      if (status.map < BOTTOM) return '-';
      if (!this.lit) {
        this.lit = true;
        return '^F';
      }
      if (scene.here.items?.some((item) => item.sort === 'IT_POTION')) return ',';
      const { cells, columns, lines } = this.level;
      for (let i = 0; i < columns * lines; i++) {
        if (cells[i * 3] !== 33 || this.tried.has(i)) continue;
        this.tried.add(i);
        this.next = `@aim ${i % columns} ${Math.floor(i / columns)}`;
        return '^T';
      }
      return '.';
    }
    if (status.map > 0) return '+';
    if (scene.here.what === 'LS_HOME') return '>';
    const home = scene.landmarks.find(({ what }) => what === 'LS_HOME');
    this.next = `@aim ${home.x} ${home.y}`;
    return '^T';
  }
}

/** Goes through a list of things to do that sees what the game asks: what to answer next. */
export class TourHost extends RandomHost {
  constructor(seed) {
    super(seed, 4000, { wizard: true });
    this.steps = tour(this);
  }

  answer() {
    return this.steps.next().value;
  }
}

/** Yields one line after the other; `host.asked` then is what the game asks next. */
function* tour(host) {
  const kind = () => host.asked.ask.kind;
  const asked = (what) => kind() === what;
  /** Whatever comes up, until the map is there. */
  function* leave() {
    while (!asked('command')) yield asked('message') || asked('history') ? ' ' : '\\e';
  }
  function* yes() {
    while (['yesno', 'count', 'message'].includes(kind()))
      yield asked('yesno')
        ? '@choose 0'
        : asked('count')
          ? `@count ${Math.max(1, host.asked.ask.value >> 1)}`
          : ' ';
  }
  function* go(what) {
    const { x, y } = host.asked.scene.landmarks.find((mark) => mark.what === what);
    yield '^T';
    yield `@aim ${x} ${y}`;
    yield '>';
    while (asked('message')) yield ' ';
  }

  yield ' ';
  yield '@choose 1';
  yield '@choose 5';
  yield '^W';
  yield '@choose 0';
  for (let i = 0; i < 30; i++) yield '*';
  while (host.asked.status.level < 14) yield '^X';

  yield* go('LS_BANK');
  yield '@choose 0';
  yield '@count 20000';
  yield '@choose 0';
  yield '@count 10';
  yield* leave();

  // One of every kind of goods, and more of what there are more kinds of.
  yield* go('LS_DNDSTORE');
  for (const [sort, times] of Object.entries({
    IT_BOOK: 5,
    IT_CONTAINER: 1,
    IT_SCROLL: 3,
    IT_POTION: 3,
    IT_AMMO: 1,
    IT_RING: 1,
  }))
    for (let i = 0; i < times && asked('list'); i++) {
      const found = host.asked.ask.items.flatMap((item, at) => (item.sort === sort ? [at] : []));
      if (!found.length) break;
      yield `@act ${found[(i * 3) % found.length]} b`;
      yield* yes();
    }
  yield* leave();

  // Everything the list of one's things offers, for the first and for the last thing it is offered for.
  yield 'i';
  for (const key of host.asked.ask.actions.map((action) => action.key))
    for (const end of [0, -1]) {
      if (asked('command')) yield 'i';
      const action = asked('list') && host.asked.ask.actions?.find((one) => one.key === key);
      if (!action || !action.for.length) continue;
      yield `@act ${action.for.at(end)} ${key}`;
      yield* yes();
      if (asked('text')) yield '@text a note';
      else if (asked('position')) yield '@aim 30 10';
      else if (!asked('command') && !asked('list')) yield '\\e';
    }
  yield* leave();

  // Books, scrolls, potions.
  for (const key of 'rrrrrrrrqqq') {
    yield key;
    if (asked('list')) yield '@choose 0';
    if (asked('position')) yield '@aim 30 10';
    yield* yes();
    yield* leave();
  }

  yield* go('LS_SCHOOL');
  yield '@choose 2';
  yield* yes();
  yield '@choose 7';
  yield* yes();
  yield* leave();
  yield* go('LS_MONASTERY');
  for (let i = host.asked.ask.options.length - 1; i >= 0; i--) {
    yield `@choose ${i}`;
    if (asked('list')) yield '@choose 0';
    yield* yes();
  }
  yield* leave();
  yield* go('LS_TRADEPOST');
  for (const key of host.asked.ask.actions.map((action) => action.key)) {
    const action = asked('list') && host.asked.ask.actions.find((one) => one.key === key);
    if (!action || !action.for.length) continue;
    yield `@act ${action.for[0]} ${key}`;
    yield* yes();
  }
  yield* leave();
  yield* go('LS_HOME');
  for (let i = 0; i < 3; i++) {
    if (!asked('menu')) break;
    yield `@choose ${i % host.asked.ask.options.length}`;
    if (asked('list')) yield `@act 0 ${host.asked.ask.actions[0].key}`;
    yield* yes();
    if (asked('list')) yield '\\e';
  }
  yield* leave();
  yield* go('LS_LRS');
  yield* leave();
  yield* go('LS_ALTAR');
  yield 'p';
  yield* yes();
  yield* leave();

  // Every spell there is by now, at somebody or at a place.
  yield '^G';
  yield '@choose 3';
  yield '@aim 21 10';
  for (let i = 0; i < 12; i++) {
    yield 'c';
    if (!asked('spells') || i >= host.asked.ask.spells.length) break;
    yield `@choose ${i}`;
    if (asked('position')) yield '@aim 22 10';
    if (asked('text')) yield '@text J';
    if (asked('list')) yield '@choose 0';
    yield* yes();
    yield* leave();
  }
  yield* leave();

  // Texts and settings.
  for (const key of ['?', '^V', '^I', '^D', '^R', '\\\\', ':', '@scores']) {
    yield key;
    yield* leave();
  }
  yield '^A';
  yield '@choose 3';
  yield* leave();
  yield '/';
  yield '4';
  yield* leave();
  yield '^P';
  for (let i = 0; asked('menu') && i < host.asked.ask.options.length; i++) {
    const { title } = host.asked.ask;
    yield `@choose ${i}`;
    if (asked('menu') && host.asked.ask.title !== title) yield '@choose 0';
    if (asked('text')) yield '@text Bea';
    if (!asked('menu')) yield '\\e';
  }
  yield* leave();
  yield '^C';
  yield ' ';
  yield* leave();

  // Two doors beside each other: which one? Such places are in some of the levels of the file.
  while (host.asked.status.map < 10) {
    yield '-';
    yield* leave();
  }
  yield '^F';
  const { cells, columns, lines } = host.level;
  // Closed ones are +, open ones - and |.
  const door = (x, y) => '+-|'.includes(String.fromCodePoint(cells[(y * columns + x) * 3]));
  search: for (let y = 1; y < lines - 1; y++)
    for (let x = 1; x < columns - 1; x++) {
      if (cells[(y * columns + x) * 3] !== 46) continue;
      const doors = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].filter((dx) => door(x + dx, y + dy)));
      if (doors.length < 2) continue;
      yield '^T';
      yield `@aim ${x} ${y}`;
      yield* leave();
      const beside = (what) => host.asked.scene.near.filter((near) => near.what === what).length;
      if (beside('LS_CLOSEDDOOR') < 2 && beside('LS_OPENDOOR') < 2) continue;
      yield beside('LS_CLOSEDDOOR') < 2 ? 'C' : 'o';
      if (!asked('direction')) {
        yield* leave();
        continue;
      }
      yield String(host.asked.ask.directions[0]);
      yield* leave();
      break search;
    }

  // And the end, with a file for posterity.
  yield '^Q';
  yield '@choose 0';
  while (kind()) yield asked('yesno') ? '@choose 0' : asked('text') ? '@text ann.txt' : ' ';
}
