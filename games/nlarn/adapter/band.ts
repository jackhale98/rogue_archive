// SPDX-License-Identifier: GPL-3.0-or-later
/** The band over a phone's map: how the character is, who is in view, and what the game says. */
import { SHELL_COMMAND, type Presentation } from '@rogue-archive/game-api';
import type { Ask, Monster, Scene, Status } from './ask.ts';
import { foes, isBad, isHurt } from './dock.ts';
import { placeOf } from './files.ts';
import { ARROWS, towards } from './input.ts';
import { timeLeft } from './sheets.ts';
import { capital, count } from './text.ts';
import { distance, LATE } from './things.ts';

/** The shell's tools at the top of an upright phone (CSS px). */
const TOOLS_ROW = 52;
/** Messages longer than this together are in the log; the last one is always whole. */
const ROOM = 220;

const STYLE = `
.nlarn-band { position: absolute; top: 0; left: 0; right: 0; z-index: 1; box-sizing: border-box;
  background: var(--surface, #15181a); color: var(--text, #dfe4e0); border-bottom: 1px solid var(--line, #2c3236);
  font: 13px/1.35 var(--font-body, system-ui, sans-serif); }
.nlarn-band button { display: block; width: 100%; box-sizing: border-box; margin: 0; padding: 4px 10px; border: 0;
  background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
/* Between the rails of a phone held sideways there is width, and no height to spare. */
.nlarn-band .nlarn-band__state { display: flex; flex-direction: column; justify-content: center; min-height: var(--nlarn-tools, 0); }
.nlarn-band--flat .nlarn-band__state { flex-flow: row wrap; justify-content: start; gap: 0 12px; }
.nlarn-band__line { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; }
.nlarn-band__health { font-weight: 600; font-variant-numeric: tabular-nums; }
.nlarn-band__bar { flex: none; width: 48px; height: 9px; border: 1px solid var(--line-strong, #5d6670); }
.nlarn-band__bar i { display: block; height: 100%; }
.nlarn-band__muted { color: var(--text-muted, #97a29c); }
.nlarn-band__bad { color: var(--danger, #ff7a6b); }
.nlarn-band__facts { min-height: 1.35em; padding: 0 10px; }
.nlarn-band__facts span:not(:last-child)::after { content: '\\a0· '; color: var(--text-muted, #97a29c); }
.nlarn-band__said { min-height: calc(2.7em + 8px); }
.nlarn-band__said p { margin: 0; overflow-wrap: anywhere; }
.nlarn-band__prompt { font-weight: 600; }
.nlarn-notice { position: absolute; left: 50%; transform: translateX(-50%); z-index: 1; box-sizing: border-box;
  width: max-content; max-width: calc(100% - 16px); margin: 0; padding: 6px 10px; border: 1px solid var(--danger, #ff7a6b);
  background: var(--surface, #15181a); color: var(--text, #dfe4e0);
  font: 13px/1.35 var(--font-body, system-ui, sans-serif); }
`;

function part(tag: string, name: string, text = ''): HTMLElement {
  const element = document.createElement(tag);
  element.className = name
    .split(' ')
    .map((word) => `nlarn-band__${word}`)
    .join(' ');
  element.textContent = text;
  return element;
}

interface Fact {
  text: string;
  bad: boolean;
}

/** "Jackal beside you ↗": the nearest danger by name, and how many more; or who else is in view. */
function facing(scene: Scene): Fact[] {
  const [first, ...others] = foes(scene);
  if (!first) return [];
  const steps = distance(scene.at, first);
  const arrow = ARROWS[towards(scene.at, [first.x, first.y]) - 1]!;
  const more = others.length > 0 ? `, and ${others.length} more` : '';
  return [
    {
      text: `${capital(first.name)} ${steps <= 1 ? 'beside you' : count(steps, 'step')} ${arrow}${state(first)}${more}`,
      bad: steps <= 1,
    },
  ];
}

/** "an injured, sleeping jackal": what of it is worth knowing. */
function state({ about }: Monster): string {
  const hurt = /\b((?:slightly |heavily |critically )?injured)\b/.exec(about)?.[1];
  const words = [hurt, /\bsleeping\b/.exec(about)?.[0]].filter(Boolean);
  return words.length > 0 ? ` (${words.join(', ')})` : '';
}

/** What is out of the ordinary with the character. */
export function troubles(status: Status): Fact[] {
  return [
    ...status.effects.map(({ text, bad, fading }) => ({
      text: capital(text),
      bad: bad === true || fading === true,
    })),
    ...(status.taxes ? [{ text: `Taxes to pay: ${status.taxes}`, bad: true }] : []),
  ];
}

/** What the player is asked to do on the map, in the game's words. */
export function promptOf({ ask }: Ask, latch: boolean): string | null {
  switch (ask.kind) {
    case 'command':
      return latch ? 'Run: which direction?' : null;
    case 'run':
      return 'Run: which direction?';
    case 'direction':
      return `${ask.text.replace(/[?.:\s]*$/, '')}: which direction?`;
    case 'position':
      return ask.says && ask.says !== '' ? ask.says : ask.text;
    default:
      return null;
  }
}

/** The character is on something, or things lie there. */
function here({ here: { text, trap, items = [] } }: Scene): Fact[] {
  const things = items.map((item) => item.text);
  const shown = things.length > 2 ? [things[0]!, `${things.length - 1} more things`] : things;
  const all = [text, ...shown].filter((what): what is string => what !== undefined && what !== '');
  return [
    ...(trap ? [{ text: `Here: ${trap}`, bad: true }] : []),
    ...(all.length > 0 ? [{ text: `Here: ${all.join(', ')}`, bad: false }] : []),
  ];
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
    this.#root.className = 'nlarn-band';
    this.#root.hidden = true;
    this.#state.className = 'nlarn-band__state';
    this.#said.className = 'nlarn-band__said';
    this.#state.type = this.#said.type = 'button';
    this.#state.addEventListener('click', onCharacter);
    this.#said.addEventListener('click', () => onLog(SHELL_COMMAND.log));
    this.#root.append(this.#state, this.#facts, this.#said);
    this.#notice.className = 'nlarn-notice';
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
    if (ask.kind === 'command') this.#over = true;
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
  show(ask: Ask | null, latch: boolean, { topRightReserve = 0 }: Presentation): number {
    const status = ask?.status;
    this.#root.hidden = !ask || !status;
    this.#notice.style.top = '8px';
    if (!ask || !status) return topRightReserve > 0 ? TOOLS_ROW : 0;
    this.#root.style.setProperty('--nlarn-tools', topRightReserve > 0 ? `${TOOLS_ROW}px` : '0');
    this.#root.classList.toggle('nlarn-band--flat', topRightReserve === 0);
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
    const { hp, maxHp, mp, maxMp, name } = status;
    const share = Math.max(0, Math.min(1, hp / maxHp));
    const color = isBad(status) ? '--danger' : isHurt(status) ? '--accent' : '--success';
    const bar = part('span', 'bar');
    const fill = document.createElement('i');
    fill.style.cssText = `width:${Math.round(share * 100)}%;background:var(${color})`;
    bar.append(fill);
    const line = part('span', 'line');
    line.append(
      part('span', isBad(status) ? 'health bad' : 'health', `HP ${hp}/${maxHp}`),
      bar,
      part('span', 'health', `MP ${mp}/${maxMp}`),
    );
    const about = part('span', 'line muted');
    about.append(...where(status).map(({ text, bad }) => part('span', bad ? 'about bad' : 'about', text)));
    this.#state.replaceChildren(line, ...(apart ? [] : [about]));
    const told = where(status).map(({ text }) => text);
    this.#state.setAttribute(
      'aria-label',
      `${name}: ${hp} of ${maxHp} hit points, ${mp} of ${maxMp} mana, ${told.join(', ')} left (character)`,
    );
  }

  #writeFacts(status: Status, scene: Scene | null, apart: boolean): void {
    const facts: Fact[] = [
      ...(scene ? facing(scene) : []),
      ...troubles(status),
      ...(scene ? here(scene) : []),
      ...(apart ? where(status) : []),
    ];
    this.#facts.replaceChildren(
      ...facts.map(({ text, bad }) => part('span', bad ? 'fact bad' : 'fact', text)),
    );
  }
}

/** (A number stays with what it counts.) */
const where = (status: Status): Fact[] => [
  { text: capital(placeOf(status.map)).replace(' ', '\u00a0'), bad: false },
  { text: `Level\u00a0${status.level}`, bad: false },
  { text: `AC\u00a0${status.ac}`, bad: false },
  { text: `${status.gold}\u00a0gold`, bad: false },
  { text: timeLeft(status).replace(' ', '\u00a0'), bad: status.left < LATE },
];
