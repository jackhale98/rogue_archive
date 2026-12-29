// SPDX-License-Identifier: GPL-3.0-or-later
/** The band over a phone's map: how the character is, who is in view, and what the game says. */
import { SHELL_COMMAND, type Presentation } from '@rogue-archive/game-api';
import type { Ask, Creature, Scene, Status } from './ask.ts';
import { distance, foes, isBad, isHurt, LOW_LIGHT } from './dock.ts';
import { ARROWS, OWN, towards } from './input.ts';
import { STATE_WORDS } from './sheets.ts';
import { capital, count, feet, question } from './text.ts';

/** The shell's tools at the top of an upright phone (CSS px). */
const TOOLS_ROW = 52;
/** Messages longer than this together are in the log; the last one is always whole. */
const ROOM = 220;

const STYLE = `
.umoria-band { position: absolute; top: 0; left: 0; right: 0; z-index: 1; box-sizing: border-box;
  background: var(--surface, #15181a); color: var(--text, #dfe4e0); border-bottom: 1px solid var(--line, #2c3236);
  font: 13px/1.35 var(--font-body, system-ui, sans-serif); }
.umoria-band button { display: block; width: 100%; box-sizing: border-box; margin: 0; padding: 4px 10px; border: 0;
  background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
/* Between the rails of a phone held sideways there is width, and no height to spare. */
.umoria-band .umoria-band__state { display: flex; flex-direction: column; justify-content: center; min-height: var(--umoria-tools, 0); }
.umoria-band--flat .umoria-band__state { flex-flow: row wrap; justify-content: start; gap: 0 12px; }
.umoria-band__line { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; }
.umoria-band__health { font-weight: 600; font-variant-numeric: tabular-nums; }
.umoria-band__bar { flex: none; width: 48px; height: 9px; border: 1px solid var(--line-strong, #5d6670); }
.umoria-band__bar i { display: block; height: 100%; }
.umoria-band__muted { color: var(--text-muted, #97a29c); }
.umoria-band__bad { color: var(--danger, #ff7a6b); }
.umoria-band__facts { min-height: 1.35em; padding: 0 10px; }
.umoria-band__facts span:not(:last-child)::after { content: '\\a0· '; color: var(--text-muted, #97a29c); }
.umoria-band__said { min-height: calc(2.7em + 8px); }
.umoria-band__said p { margin: 0; overflow-wrap: anywhere; }
.umoria-band__prompt { font-weight: 600; }
.umoria-notice { position: absolute; left: 50%; transform: translateX(-50%); z-index: 1; box-sizing: border-box;
  width: max-content; max-width: calc(100% - 16px); margin: 0; padding: 6px 10px; border: 1px solid var(--danger, #ff7a6b);
  background: var(--surface, #15181a); color: var(--text, #dfe4e0);
  font: 13px/1.35 var(--font-body, system-ui, sans-serif); }
`;

function part(tag: string, name: string, text = ''): HTMLElement {
  const element = document.createElement(tag);
  element.className = name
    .split(' ')
    .map((word) => `umoria-band__${word}`)
    .join(' ');
  element.textContent = text;
  return element;
}

interface Fact {
  text: string;
  bad: boolean;
}

const GOOD = new Set<Status['is'][number]>([
  'searching',
  'resting',
  'study',
  'recall',
  'heroic',
  'berserk',
  'blessed',
  'invulnerable',
  'protected',
  'fireproof',
  'coldproof',
  'seeing',
  'infravision',
  'glowing',
]);

/** "Kobold beside you ↗": the nearest by name, and how many more. */
function facing(scene: Scene): Fact[] {
  const [first, ...others] = foes(scene);
  if (!first) return [];
  const steps = distance(scene.at, first);
  const arrow = ARROWS[towards(scene.at, [first.x, first.y]) - 1]!;
  const name = (creature: Creature) => capital(creature.name ?? 'something');
  return [
    {
      text: `${name(first)} ${steps <= 1 ? 'beside you' : count(steps, 'step')} ${arrow}${
        others.length > 0 ? `, and ${others.length} more` : ''
      }`,
      bad: steps <= 1,
    },
  ];
}

/** What is out of the ordinary with the character. */
export function troubles(status: Status, scene: Scene | null): Fact[] {
  const light = scene?.light ?? 0;
  const needed = status.depth > 0 || status.dark === true;
  return [
    ...status.is.map((state) => ({ text: STATE_WORDS[state], bad: !GOOD.has(state) })),
    ...(status.speed ? [{ text: capital(status.speed.toLowerCase()), bad: /slow/i.test(status.speed) }] : []),
    ...(scene && needed && light < LOW_LIGHT
      ? [{ text: light > 0 ? `Light for ${count(light, 'turn')}` : 'No light', bad: true }]
      : []),
    ...(status.weight > status.limit ? [{ text: 'Carries too much', bad: true }] : []),
  ];
}

/** What the player is asked to do on the map, in the game's words. */
export function promptOf({ ask }: Ask, latch: string | null): string | null {
  switch (ask.kind) {
    case 'command':
      return latch === null ? null : `${latch === OWN.run ? 'Run' : 'Tunnel'}: which direction?`;
    case 'direction':
      return ask.map ? 'Another part of the level: which direction?' : question(ask.prompt);
    case 'look':
      return question(ask.text);
    case 'notice':
      return question(ask.prompt);
    case 'count':
      return ask.command ? `Which command, ${count(Number(ask.value), 'time')}?` : null;
    case 'map':
      return 'What you know of this level';
    default:
      return null;
  }
}

export class Band {
  readonly #style = document.createElement('style');
  readonly #root = document.createElement('div');
  readonly #state = document.createElement('button');
  readonly #facts = part('div', 'facts');
  readonly #said = document.createElement('button');
  /** On a desktop, too: the game goes on, but closing the page would lose it. */
  readonly #notice = document.createElement('p');
  #heard: string[] = [];
  /** The player has had a turn since: what is said next is new. */
  #over = false;
  /** What was heard belongs to an earlier turn. */
  #old = false;

  constructor(mount: HTMLElement, onCharacter: () => void, onLog: (command: string) => void) {
    this.#style.textContent = STYLE;
    this.#root.className = 'umoria-band';
    this.#root.hidden = true;
    this.#state.className = 'umoria-band__state';
    this.#said.className = 'umoria-band__said';
    this.#state.type = this.#said.type = 'button';
    this.#state.addEventListener('click', onCharacter);
    this.#said.addEventListener('click', () => onLog(SHELL_COMMAND.log));
    this.#root.append(this.#state, this.#facts, this.#said);
    this.#notice.className = 'umoria-notice';
    this.#notice.setAttribute('role', 'status');
    this.#notice.hidden = true;
    mount.append(this.#style, this.#root, this.#notice);
  }

  /** All that was said since the player's last turn, so that nothing is missed that needs no key. */
  hear({ messages, ask }: Ask): void {
    if (messages.length > 0) {
      if (this.#over) this.#heard = [];
      this.#heard.push(...messages);
      this.#over = this.#old = false;
    } else if (this.#over && ask.kind === 'command') this.#old = true;
    if (ask.kind === 'command' || ask.kind === 'store') this.#over = true;
  }

  /** The page itself has something to say. */
  say(text: string): void {
    this.#heard = [text];
    this.#over = true;
    this.#old = false;
  }

  forget(): void {
    this.#heard = [];
  }

  /** Why the game cannot be stored; null once it is. */
  warn(problem: string | null): void {
    this.#notice.hidden = problem === null;
    this.#notice.textContent = problem === null ? '' : `The game is not being stored: ${problem}`;
  }

  /** Shows it; returns how much of the page it covers when it says little (CSS px). */
  show(ask: Ask | null, latch: string | null, { topRightReserve = 0 }: Presentation): number {
    const status = ask?.status;
    this.#root.hidden = !ask || !status;
    this.#notice.style.top = '8px';
    if (!ask || !status) return topRightReserve > 0 ? TOOLS_ROW : 0;
    this.#root.style.setProperty('--umoria-tools', topRightReserve > 0 ? `${TOOLS_ROW}px` : '0');
    this.#root.classList.toggle('umoria-band--flat', topRightReserve === 0);
    // Beside the shell's tools, not under them.
    this.#state.style.width = `calc(100% - ${topRightReserve}px)`;
    // On the narrowest phones only the health has room there.
    const apart = topRightReserve > 0 && this.#root.offsetWidth - topRightReserve < 170;
    this.#writeState(status, apart);
    this.#writeFacts(status, ask.scene, apart);
    const prompt = promptOf(ask, latch);
    const lines = this.#latest(prompt ? 1 : 2);
    this.#said.replaceChildren(
      ...(prompt ? [part('p', 'prompt', prompt)] : []),
      ...lines.map((text) => part('p', this.#old && !prompt ? 'muted' : 'heard', text)),
    );
    this.#said.setAttribute('aria-label', `${[prompt, ...lines].filter(Boolean).join(' ')} (messages)`);
    this.#notice.style.top = `${this.#root.offsetHeight + 8}px`;
    // What it takes with one line of facts and two of messages: more hangs over the map, which stays where it is.
    const least = (element: HTMLElement) => parseFloat(getComputedStyle(element).minHeight) || 0;
    return this.#state.offsetHeight + least(this.#facts) + least(this.#said);
  }

  destroy(): void {
    for (const element of [this.#style, this.#root, this.#notice]) element.remove();
  }

  #latest(least: number): string[] {
    let first = Math.max(0, this.#heard.length - 1);
    let length = this.#heard[first]?.length ?? 0;
    while (first > 0 && (length += this.#heard[first - 1]!.length) <= ROOM) first--;
    return this.#heard.slice(this.#old ? Math.max(first, this.#heard.length - least) : first);
  }

  #writeState(status: Status, apart: boolean): void {
    const { hp, maxHp, mana, maxMana, name } = status;
    const share = Math.max(0, Math.min(1, hp / maxHp));
    const color = isBad(status) ? '--danger' : isHurt(status) ? '--accent' : '--success';
    const bar = part('span', 'bar');
    const fill = document.createElement('i');
    fill.style.cssText = `width:${Math.round(share * 100)}%;background:var(${color})`;
    bar.append(fill);
    const line = part('span', 'line');
    line.append(part('span', isBad(status) ? 'health bad' : 'health', `HP ${hp}/${maxHp}`), bar);
    if (maxMana > 0) line.append(part('span', 'health', `Mana ${mana}/${maxMana}`));
    const about = part('span', 'line muted');
    about.append(...where(status).map((text) => part('span', 'about', text)));
    this.#state.replaceChildren(line, ...(apart ? [] : [about]));
    this.#state.setAttribute(
      'aria-label',
      `${name}: ${hp} of ${maxHp} hit points${maxMana > 0 ? `, ${mana} of ${maxMana} mana` : ''}, ${where(status).join(', ')} (character)`,
    );
  }

  #writeFacts(status: Status, scene: Scene | null, apart: boolean): void {
    const facts: Fact[] = [
      ...(scene ? facing(scene) : []),
      ...troubles(status, scene),
      ...(scene?.here ? [{ text: `Here: ${scene.here.text}`, bad: scene.here.kind === 'trap' }] : []),
      ...(apart ? where(status).map((text) => ({ text, bad: false })) : []),
    ];
    this.#facts.replaceChildren(
      ...facts.map(({ text, bad }) => part('span', bad ? 'fact bad' : 'fact', text)),
    );
  }
}

const where = ({ depth, level, ac, gold }: Status): string[] => [
  depth === 0 ? 'Town' : feet(depth),
  // (A number stays with what it counts.)
  `Level\u00a0${level}`,
  `AC\u00a0${ac}`,
  `${gold}\u00a0gold`,
];
