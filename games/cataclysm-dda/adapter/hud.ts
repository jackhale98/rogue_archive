// SPDX-License-Identifier: CC-BY-SA-3.0
/**
 * What the game's sidebar and message window say, over the map on a phone,
 * where both are off the edge of the screen: whatever is not as it should be,
 * the limbs' and stamina bars among them (port/rogue-archive-ui.cpp ra_hud),
 * and the latest messages. Pressing the status shows all the sidebar says, in a
 * dialog, or the game's own sidebar where its menus are as the game draws them.
 * Over the game's other screens there is a button that makes them larger.
 */
import type { TextRun } from '@rogue-archive/game-api';
import { runsOf, stripTags } from './ui.ts';

export interface HudHandlers {
  /** The player pressed the status. */
  toggle(): void;
  /** The player wants the game's screen larger, or whole again. */
  enlarge(): void;
}

const STYLE = `
.cdda-hud{position:absolute;box-sizing:border-box;margin:0;padding:.25rem .5rem;border:0;border-radius:.5rem;
background:rgb(0 0 0/.72);color:#d8d8d8;font:.75rem/1.35 ui-monospace,Menlo,monospace;text-align:left;
display:flex;flex-wrap:wrap;gap:0 .75rem;min-height:2.75rem;align-content:center;touch-action:manipulation}
.cdda-hud[hidden],.cdda-messages[hidden]{display:none}
.cdda-larger{min-height:2.25rem;border:1px solid #5b6470;border-radius:0}
.cdda-larger::after{content:'';position:absolute;inset:-.375rem}
.cdda-hud:focus-visible{outline:2px solid #fff;outline-offset:2px}
.cdda-hud span{white-space:pre-wrap}
.cdda-messages{position:absolute;box-sizing:border-box;margin:0;padding:.25rem .5rem;pointer-events:none;
border-radius:.5rem;background:rgb(0 0 0/.6);color:#d8d8d8;font:.8125rem/1.35 ui-monospace,Menlo,monospace}
.cdda-messages p{margin:0;white-space:pre-wrap}
.cdda-messages:is([data-kind=log],[data-kind=wait]) p:not(:last-child){opacity:.8}
.cdda-messages[data-kind=panel]:not([hidden]){display:flex;flex-wrap:wrap;gap:0 2ch}
.cdda-messages[data-kind=wait] p:last-child{color:#fff;font-weight:600}
.cdda-messages[data-kind=wait] p:last-child::first-letter{text-transform:uppercase}
.cdda-overmap>.cdda-hud,.cdda-overmap>.cdda-messages{background:rgb(0 0 0/.9);outline:1px solid #5b6470}
@media(max-height:430px){.cdda-messages[data-kind=prose]{column-count:2;column-gap:1rem}
.cdda-messages[data-kind=panel]{font-size:.6875rem}}`;

/** The messages over the map take no more than this (seven lines), in CSS pixels, unless one alone does. */
const MOST_HEIGHT = 135;

/** The game's dark blue and dark grey are hard to read this small, on black. */
const LIGHTER: Record<string, string> = {
  '#0a0adc': '#6f8cff',
  '#636363': '#9a9a9a',
  '#006e00': '#2fae2f',
  '#ff0000': '#ff5a4d',
  '#61381c': '#c08050',
  '#8b3a62': '#d07aa4',
  '#0096b4': '#38bdd6',
};

/** get_hp_bar at its best (upstream's output.cpp). */
const FULL_BAR = '|||||';

function spans(runs: readonly TextRun[]): HTMLElement[] {
  return runs.map((run) => {
    const span = document.createElement('span');
    span.textContent = run.text;
    if (run.color) span.style.color = LIGHTER[run.color] ?? run.color;
    return span;
  });
}

export class Hud {
  readonly style = document.createElement('style');
  readonly status = document.createElement('button');
  readonly messages = document.createElement('div');
  readonly larger = document.createElement('button');
  #status = '';
  #messages = '';

  constructor(handlers: HudHandlers) {
    this.style.textContent = STYLE;
    this.status.type = 'button';
    this.status.className = 'cdda-hud';
    this.status.hidden = true;
    this.status.addEventListener('click', () => handlers.toggle());
    this.larger.type = 'button';
    this.larger.className = 'cdda-hud cdda-larger';
    this.larger.hidden = true;
    this.larger.addEventListener('click', () => handlers.enlarge());
    this.setLarger(false);
    this.messages.className = 'cdda-messages';
    this.messages.setAttribute('role', 'status');
    this.messages.hidden = true;
  }

  /** The status, as ra_hud gives it: [[name, text with colour tags], ...]. */
  setStatus(json: string, open: boolean): void {
    const key = `${open}${json}`;
    if (key === this.#status) return;
    this.#status = key;
    let entries: [string, string][] = [];
    try {
      entries = JSON.parse(json || '[]') as [string, string][];
    } catch {
      // Nothing to show.
    }
    this.status.hidden = entries.length === 0;
    this.status.setAttribute('aria-expanded', String(open));
    this.status.setAttribute(
      'aria-label',
      `Status: ${entries.map(([name, text]) => `${name} ${stripTags(text)}`.trim()).join(', ')}. ${
        open ? 'Back to the map' : 'Show all of it'
      }`,
    );
    if (open) {
      this.status.replaceChildren(...spans([{ text: '← Back to the map' }]));
      return;
    }
    this.status.replaceChildren(
      // A full bar says nothing the player must know; the sidebar has them all.
      ...entries
        .filter(([, text]) => stripTags(text) !== FULL_BAR)
        .map(([name, text]) => {
          const entry = document.createElement('span');
          entry.append(...spans([...(name ? [{ text: `${name} ` }] : []), ...runsOf(text)]));
          return entry;
        }),
    );
  }

  /**
   * The latest messages, oldest first, with the game's colour tags (`wait`: and
   * last the game's note while time passes); or what the game says here: `now`,
   * `prose`, which may stand in columns, or a `panel` of short lines, as many
   * beside each other as there is room for.
   */
  setMessages(texts: readonly string[], kind: 'log' | 'wait' | 'now' | 'prose' | 'panel' = 'log'): void {
    const key = `${kind}${texts.join('\n')}`;
    if (key === this.#messages) return;
    this.#messages = key;
    this.messages.dataset.kind = kind;
    this.messages.hidden = texts.length === 0;
    this.messages.replaceChildren(
      ...texts.map((text) => {
        const line = document.createElement('p');
        line.append(...spans(runsOf(text)));
        return line;
      }),
    );
    // Long messages would cover the map: the oldest leave it, and what stays is whole. (The log has all.)
    const keep = kind === 'log' ? 1 : kind === 'wait' ? 2 : texts.length;
    while (this.messages.childElementCount > keep && this.messages.clientHeight > MOST_HEIGHT)
      this.messages.firstElementChild!.remove();
  }

  /** The button over the game's own screens, whose letters are small on a phone. */
  setLarger(larger: boolean): void {
    const label = larger ? 'Whole screen' : 'Larger text';
    if (this.larger.textContent !== label) this.larger.textContent = label;
  }

  hide(): void {
    this.status.hidden = this.messages.hidden = true;
    this.#status = this.#messages = '';
  }
}
