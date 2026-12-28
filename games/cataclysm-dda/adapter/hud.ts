// SPDX-License-Identifier: CC-BY-SA-3.0
/**
 * What the game's sidebar and message window say, over the map on a phone,
 * where both are off the edge of the screen: whatever is not as it should be,
 * the limbs' and stamina bars among them (port/rogue-archive-ui.cpp ra_hud),
 * and the latest messages. Pressing the status shows the game's own sidebar.
 */
import type { TextRun } from '@rogue-archive/game-api';
import { runsOf, stripTags } from './ui.ts';

export interface HudHandlers {
  /** The player pressed the status. */
  toggle(): void;
}

const STYLE = `
.cdda-hud{position:absolute;box-sizing:border-box;margin:0;padding:.25rem .5rem;border:0;border-radius:.5rem;
background:rgb(0 0 0/.72);color:#d8d8d8;font:.75rem/1.35 ui-monospace,Menlo,monospace;text-align:left;
display:flex;flex-wrap:wrap;gap:0 .75rem;min-height:2.75rem;align-content:center;touch-action:manipulation}
.cdda-hud[hidden],.cdda-messages[hidden]{display:none}
.cdda-hud:focus-visible{outline:2px solid #fff;outline-offset:2px}
.cdda-hud span{white-space:pre}
.cdda-messages{position:absolute;box-sizing:border-box;margin:0;padding:.25rem .5rem;pointer-events:none;
color:#d8d8d8;font:.8125rem/1.35 ui-monospace,Menlo,monospace;text-shadow:0 0 3px #000,0 1px 2px #000,0 0 6px #000}
.cdda-messages p{margin:0;white-space:pre-wrap}
.cdda-messages p:not(:last-child){opacity:.7}`;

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
  #status = '';
  #messages = '';

  constructor(handlers: HudHandlers) {
    this.style.textContent = STYLE;
    this.status.type = 'button';
    this.status.className = 'cdda-hud';
    this.status.hidden = true;
    this.status.addEventListener('click', () => handlers.toggle());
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
        open ? 'Back to the map' : 'Show the sidebar'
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

  /** The latest messages, oldest first, with the game's colour tags. */
  setMessages(texts: readonly string[]): void {
    const key = texts.join('\n');
    if (key === this.#messages) return;
    this.#messages = key;
    this.messages.hidden = texts.length === 0;
    this.messages.replaceChildren(
      ...texts.map((text) => {
        const line = document.createElement('p');
        line.append(...spans(runsOf(text)));
        return line;
      }),
    );
  }

  hide(): void {
    this.status.hidden = this.messages.hidden = true;
    this.#status = this.#messages = '';
  }
}
