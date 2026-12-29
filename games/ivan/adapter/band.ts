// SPDX-License-Identifier: GPL-2.0-or-later
/** The band over a phone's map: how the character is, who is near, and what the game says. */
import { SHELL_COMMAND, type Presentation } from '@rogue-archive/game-api';
import type { Ask, Scene, Status } from './ask.ts';
import { isGo } from './sheets.ts';
import { capital, clock, question } from './text.ts';

/** The shell's tools at the top of an upright phone (CSS px). */
const TOOLS_ROW = 52;
/** Messages longer than this together are in the log; the last one is always whole. */
const ROOM = 220;

const STYLE = `
.ivan-band { position: absolute; top: 0; left: 0; right: 0; z-index: 1; box-sizing: border-box;
  background: var(--surface, #15181a); color: var(--text, #dfe4e0); border-bottom: 1px solid var(--line, #2c3236);
  font: 13px/1.35 var(--font-body, system-ui, sans-serif); }
.ivan-band button { display: block; width: 100%; box-sizing: border-box; margin: 0; padding: 4px 10px; border: 0;
  background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
/* Between the rails of a phone held sideways there is width, and no height to spare. */
.ivan-band .ivan-band__state { display: flex; flex-direction: column; justify-content: center; min-height: var(--ivan-tools, 0); }
.ivan-band--flat .ivan-band__state { flex-flow: row wrap; justify-content: start; gap: 0 12px; }
.ivan-band__line { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; }
.ivan-band__health { font-weight: 600; font-variant-numeric: tabular-nums; }
.ivan-band__bar { flex: none; width: 56px; height: 9px; border: 1px solid var(--line-strong, #5d6670); }
.ivan-band__bar i { display: block; height: 100%; }
.ivan-band__muted { color: var(--text-muted, #97a29c); }
.ivan-band__bad { color: var(--danger, #ff7a6b); }
.ivan-band__facts { min-height: 1.35em; padding: 0 10px; }
.ivan-band__facts span:not(:last-child)::after { content: '\\a0· '; color: var(--text-muted, #97a29c); }
.ivan-band__said { min-height: calc(2.7em + 8px); }
.ivan-band__said p { margin: 0; }
.ivan-band__prompt { font-weight: 600; }
.ivan-notice { position: absolute; left: 50%; transform: translateX(-50%); z-index: 1; box-sizing: border-box;
  width: max-content; max-width: calc(100% - 16px); margin: 0; padding: 6px 10px; border: 1px solid var(--danger, #ff7a6b);
  background: var(--surface, #15181a); color: var(--text, #dfe4e0);
  font: 13px/1.35 var(--font-body, system-ui, sans-serif); }
`;

function part(tag: string, name: string, text = ''): HTMLElement {
  const element = document.createElement(tag);
  element.className = name
    .split(' ')
    .map((word) => `ivan-band__${word}`)
    .join(' ');
  element.textContent = text;
  return element;
}

const isRed = (color: string): boolean =>
  parseInt(color.slice(1, 3), 16) > 160 && parseInt(color.slice(3, 5), 16) < 120;

/** What is wrong with the character, and only that; the panel's own notes with the limbs. */
export function troubles({ body, notes }: Status, scene: Scene | null): { text: string; bad: boolean }[] {
  const lost = body.filter(({ hp }) => hp === undefined).map(({ name }) => name);
  const hurt = body
    .filter(
      ({ hp, maxHp, usable }) => hp !== undefined && (hp * 3 < maxHp! || (hp === 1 && maxHp! > 1) || !usable),
    )
    .map(({ name, hp, maxHp }) => `${name} ${hp}/${maxHp}`);
  return [
    ...(scene?.burning ? [{ text: 'On fire', bad: true }] : []),
    ...(scene?.carried.burning && !scene.burning ? [{ text: 'Something you carry burns', bad: true }] : []),
    ...(lost.length > 0 ? [{ text: `No ${lost.join(', no ')}`, bad: true }] : []),
    ...hurt.map((text) => ({ text: capital(text), bad: true })),
    ...notes.map(({ text, color }) => ({ text: text.replace(/!$/, ''), bad: isRed(color) })),
  ];
}

/** What is under the character's feet. */
export function underfoot({ here }: Scene): { text: string; bad: boolean }[] {
  const things = here.item ?? (here.items ? `${here.items} things` : null);
  // What a sign says is a message of its own when the character steps on it.
  const terrain = here.terrain?.replace(/ with text ".*$/s, '');
  const what = [here.place, terrain, things].filter((text) => text !== undefined && text !== null);
  return what.length > 0 ? [{ text: `Here: ${what.join(', ')}`, bad: false }] : [];
}

/** The enemies in view: the nearest by name, and how many more. */
export function facing({ foes, danger }: Scene): { text: string; bad: boolean }[] {
  const [first, ...others] = foes;
  if (!first) return [];
  const where = first.distance <= 1 ? 'beside you' : `${first.distance} steps away`;
  const health = first.health ? `, ${first.health}` : '';
  return [
    {
      text: `${capital(first.name.replace(/^the /, ''))} ${where}${health}${others.length > 0 ? `, and ${others.length} more` : ''}`,
      bad: danger === true || first.distance <= 1,
    },
  ];
}

/** What the player is asked to do on the map, in the game's words. */
export function promptOf({ ask }: Ask): string | null {
  switch (ask.kind) {
    case 'any':
      return question(ask.topic) || null;
    case 'direction':
      return question(ask.topic);
    case 'position':
      return ask.look ? 'Tap a square to look at it' : question(ask.topic);
    case 'key':
      return isGo(ask) ? 'Where to? A direction walks on until something shows up' : question(ask.topic);
    case 'keys':
      return ask.overview ? 'The level, with your notes' : null;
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
  /** What was heard belongs to an earlier turn. */
  #old = false;

  constructor(mount: HTMLElement, onCharacter: () => void, onLog: (command: string) => void) {
    this.#style.textContent = STYLE;
    this.#root.className = 'ivan-band';
    this.#root.hidden = true;
    this.#state.className = 'ivan-band__state';
    this.#said.className = 'ivan-band__said';
    this.#state.type = this.#said.type = 'button';
    this.#state.addEventListener('click', onCharacter);
    this.#said.addEventListener('click', () => onLog(SHELL_COMMAND.log));
    this.#root.append(this.#state, this.#facts, this.#said);
    this.#notice.className = 'ivan-notice';
    this.#notice.setAttribute('role', 'status');
    this.#notice.hidden = true;
    mount.append(this.#style, this.#root, this.#notice);
  }

  /** New messages; a wait without any makes the last ones old. */
  hear(ask: Ask): void {
    if (ask.messages.length > 0) {
      this.#heard = ask.messages.map(({ text, times }) => (times > 1 ? `${text} (x${times})` : text));
      this.#old = false;
    } else if (ask.ask.kind === 'command') this.#old = true;
  }

  /** Why the game cannot be stored; null once it is. */
  warn(problem: string | null): void {
    this.#notice.hidden = problem === null;
    this.#notice.textContent = problem === null ? '' : `The game is not being stored: ${problem}`;
  }

  /** Shows it; returns how much of the page it covers when it says little (CSS px). */
  show(ask: Ask | null, { topRightReserve = 0 }: Presentation): number {
    const status = ask?.status;
    this.#root.hidden = !ask || !status;
    this.#notice.style.top = '8px';
    if (!ask || !status) return topRightReserve > 0 ? TOOLS_ROW : 0;
    this.#root.style.setProperty('--ivan-tools', topRightReserve > 0 ? `${TOOLS_ROW}px` : '0');
    this.#root.classList.toggle('ivan-band--flat', topRightReserve === 0);
    // Beside the shell's tools, not under them.
    this.#state.style.width = `calc(100% - ${topRightReserve}px)`;
    // On the narrowest phones only the health has room there.
    const apart = topRightReserve > 0 && this.#root.offsetWidth - topRightReserve < 120;
    this.#writeState(status, apart);
    this.#writeFacts(status, ask.scene, apart);
    const prompt = promptOf(ask);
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
    const { hp, maxHp, bad, condition, place, hour, minute, name } = status;
    const share = Math.max(0, Math.min(1, hp / maxHp));
    const bar = part('span', 'bar');
    const fill = document.createElement('i');
    fill.style.cssText = `width:${Math.round(share * 100)}%;background:var(${bad ? '--danger' : share < 0.6 ? '--accent' : '--success'})`;
    bar.append(fill);
    const health = part('span', bad ? 'health bad' : 'health', condition ?? `HP ${hp}/${maxHp}`);
    const line = part('span', 'line');
    line.append(health, bar);
    const about = part('span', 'line muted');
    about.append(part('span', 'place', capital(place)), part('span', 'time', clock(hour, minute)));
    this.#state.replaceChildren(line, ...(apart ? [] : [about]));
    this.#state.setAttribute(
      'aria-label',
      `${name}: ${condition ?? `${hp} of ${maxHp} health`}, ${place}, ${clock(hour, minute)} (character)`,
    );
  }

  #writeFacts(status: Status, scene: Scene | null, apart: boolean): void {
    const where = `${capital(status.place)} ${clock(status.hour, status.minute)}`;
    const facts = [
      ...(apart ? [{ text: where, bad: false }] : []),
      ...(scene ? facing(scene) : []),
      ...troubles(status, scene),
      ...(scene ? underfoot(scene) : []),
    ];
    this.#facts.replaceChildren(
      ...facts.map(({ text, bad }) => part('span', bad ? 'fact bad' : 'fact', text)),
    );
  }
}
