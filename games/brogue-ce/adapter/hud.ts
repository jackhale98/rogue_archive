// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Phone status band: health, depth, hunger and what else the player is under
 * the influence of (from Brogue's own values), Brogue's latest messages (from the message rows of the screen),
 * and the flavor line ("You see dense foliage."). It replaces the sidebar and
 * message area, which the compact layout does not draw over the map.
 */
import { CELL_BYTES, COLS, MAP_ORIGIN_X, ROWS } from './constants.ts';
import { messageLines, type MessageRun } from './camera.ts';
import { COUNTED_EFFECTS, GOOD_EFFECTS, type Effect } from './screens.ts';
import { hungerLabel, type BrogueState } from './state.ts';

const STYLE = `
.brogue-hud{position:absolute;top:0;left:0;right:0;display:grid;grid-template-columns:auto minmax(0,1fr);
  grid-template-areas:"status messages" "effects effects";align-items:center;gap:6px 12px;box-sizing:border-box;
  padding:6px calc(var(--reserve,0px) + 8px) 6px 8px;padding-top:max(6px,env(safe-area-inset-top));
  background:var(--surface);border-bottom:1px solid var(--line);
  font:13px/1.25 var(--font-body,system-ui,sans-serif);color:var(--text);z-index:1;pointer-events:auto}
.brogue-hud[data-portrait]{grid-template-columns:minmax(0,1fr);grid-template-areas:"status" "effects" "messages"}
.brogue-hud__status{grid-area:status;display:flex;align-items:center;gap:8px;min-height:32px;padding:0 10px 0 8px;
  border:1px solid var(--line-strong);border-radius:0;background:var(--surface-raised);color:inherit;font:inherit;cursor:pointer}
.brogue-hud__hp{position:relative;flex:none;width:76px;height:10px;border:1px solid var(--line-strong)}
.brogue-hud__hp>i{position:absolute;inset:0 auto 0 0;width:calc(var(--hp,1)*100%);background:var(--success)}
.brogue-hud__hp[data-level="low"]>i{background:var(--danger)}
.brogue-hud__num{font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap}
.brogue-hud__chip{flex:none;padding:0 6px;border:1px solid var(--accent);color:var(--accent);font-size:12px;line-height:18px;white-space:nowrap}
.brogue-hud__chip[data-bad]{border-color:var(--danger);color:var(--danger)}
.brogue-hud__depth{color:var(--text-muted);white-space:nowrap}
.brogue-hud__effects{grid-area:effects;display:flex;flex-wrap:wrap;gap:4px 6px;min-width:0}
.brogue-hud__effects:empty{display:none}
.brogue-hud__messages{grid-area:messages;min-width:0;font:12px/16px var(--font-mono,ui-monospace,Menlo,Consolas,monospace);
  white-space:pre;overflow:hidden;cursor:pointer;background:none;border:0;padding:0;text-align:left;color:inherit}
.brogue-hud__messages>div{overflow:hidden;text-overflow:ellipsis}
.brogue-flavor{position:absolute;left:50%;bottom:max(8px,env(safe-area-inset-bottom));transform:translateX(-50%);
  max-width:min(70%,560px);padding:4px 12px;border:1px solid var(--line);background:var(--surface);color:var(--text);
  font:12px/1.3 var(--font-mono,ui-monospace,Menlo,Consolas,monospace);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  pointer-events:none;z-index:1}
.brogue-flavor:empty{display:none}
`;

export interface Chip {
  label: string;
  bad: boolean;
}

/** What to show of Brogue's sidebar bars: hunger and every effect, with the turns left where they matter. */
export function statusChips(nutrition: number, effects: readonly Effect[]): Chip[] {
  const hunger = hungerLabel(nutrition);
  return [
    ...(hunger ? [{ label: hunger, bad: hunger !== 'Hungry' }] : []),
    ...effects.map(({ name, left }) => ({
      label: COUNTED_EFFECTS.has(name) ? `${name} ${left}` : name,
      bad: !GOOD_EFFECTS.has(name),
    })),
  ];
}

export interface HudCallbacks {
  onStatus(): void;
  onMessages(): void;
}

export class BrogueHud {
  readonly element: HTMLDivElement;
  readonly #flavor: HTMLDivElement;
  readonly #style: HTMLStyleElement;
  readonly #status: HTMLButtonElement;
  readonly #effects: HTMLDivElement;
  readonly #messages: HTMLButtonElement;
  #signature = '';
  #portrait = false;

  constructor(container: HTMLElement, callbacks: HudCallbacks) {
    this.#style = document.createElement('style');
    this.#style.textContent = STYLE;
    this.element = document.createElement('div');
    this.element.className = 'brogue-hud';
    this.#status = document.createElement('button');
    this.#status.type = 'button';
    this.#status.className = 'brogue-hud__status';
    this.#status.addEventListener('click', () => callbacks.onStatus());
    this.#messages = document.createElement('button');
    this.#messages.type = 'button';
    this.#messages.className = 'brogue-hud__messages';
    this.#messages.setAttribute('aria-label', 'Messages (open the message log)');
    this.#messages.addEventListener('click', () => callbacks.onMessages());
    this.#effects = document.createElement('div');
    this.#effects.className = 'brogue-hud__effects';
    this.element.append(this.#status, this.#effects, this.#messages);
    this.#flavor = document.createElement('div');
    this.#flavor.className = 'brogue-flavor';
    this.#flavor.setAttribute('aria-live', 'polite');
    container.append(this.#style, this.element, this.#flavor);
  }

  /** Height in CSS pixels, for the map to start below it. */
  get height(): number {
    return this.element.getBoundingClientRect().height;
  }

  setReserve(px: number, portrait: boolean, bottomInset = 0): void {
    this.element.style.setProperty('--reserve', `${portrait ? 0 : px}px`);
    // Keep the flavor line above controls that run along the bottom (portrait).
    this.#flavor.style.bottom = bottomInset > 0 ? `${bottomInset + 8}px` : '';
    // In portrait the tools sit above the status row instead of beside the messages
    // (when they are over the game at all: phones held sideways have them in a rail).
    this.element.style.paddingTop = portrait && px > 0 ? `max(${44 + 6}px, env(safe-area-inset-top))` : '';
    if (portrait !== this.#portrait) {
      this.#portrait = portrait;
      this.element.toggleAttribute('data-portrait', portrait);
    }
  }

  /** The flavor line is hidden while a card or sheet covers the map. */
  setFlavorVisible(visible: boolean): void {
    this.#flavor.hidden = !visible;
  }

  update(state: BrogueState, cells: Uint8Array, effects: readonly Effect[] = []): void {
    const lines = messageLines(cells)
      .slice(this.#portrait ? 0 : 1)
      .map(withoutMore);
    const flavor = rowText(cells, ROWS - 2).trim();
    const chips = statusChips(state.nutrition, effects);
    const signature = JSON.stringify([state.hp, state.maxHp, chips, state.depth, lines, flavor]);
    if (signature === this.#signature) return;
    this.#signature = signature;

    const fraction = state.maxHp > 0 ? Math.max(0, Math.min(1, state.hp / state.maxHp)) : 1;
    this.#status.replaceChildren(
      el(
        'span',
        'brogue-hud__hp',
        [el('i')],
        { '--hp': String(fraction) },
        fraction < 0.35 ? { 'data-level': 'low' } : {},
      ),
      el('span', 'brogue-hud__num', [`${state.hp}/${state.maxHp}`]),
      el('span', 'brogue-hud__depth', [`Depth ${state.depth}`]),
    );
    this.#status.setAttribute(
      'aria-label',
      `Health ${state.hp} of ${state.maxHp}, ${chips.map(({ label }) => `${label}, `).join('')}depth ${state.depth}. Show sidebar`,
    );
    this.#effects.replaceChildren(
      ...chips.map(({ label, bad }) =>
        el('span', 'brogue-hud__chip', [label], {}, bad ? { 'data-bad': '' } : {}),
      ),
    );
    this.#messages.replaceChildren(
      ...lines.map((runs) => {
        const line = document.createElement('div');
        for (const run of runs) {
          const span = document.createElement('span');
          span.textContent = run.text;
          span.style.color = run.color;
          line.appendChild(span);
        }
        if (runs.length === 0) line.textContent = ' ';
        return line;
      }),
    );
    this.#flavor.textContent = flavor;
  }

  destroy(): void {
    this.#style.remove();
    this.element.remove();
    this.#flavor.remove();
  }
}

/** A message line without the "--MORE--" at its far right: that is the Continue button here. */
export function withoutMore(runs: MessageRun[]): MessageRun[] {
  const text = runs.map((run) => run.text).join('');
  const end = text.search(/\s*--MORE--\s*$/);
  if (end < 0) return runs;
  let start = 0;
  return runs.flatMap((run) => {
    const kept = run.text.slice(0, Math.max(0, end - start));
    start += run.text.length;
    return kept ? [{ ...run, text: kept }] : [];
  });
}

function rowText(cells: Uint8Array, y: number): string {
  let text = '';
  for (let x = MAP_ORIGIN_X; x < COLS; x++) {
    const offset = (y * COLS + x) * CELL_BYTES;
    const sprite = cells[offset]! | (cells[offset + 1]! << 8);
    text += sprite >= 32 && sprite < 127 ? String.fromCharCode(sprite) : ' ';
  }
  return text;
}

function el(
  tag: string,
  className?: string,
  children: (Node | string)[] = [],
  styles: Record<string, string> = {},
  attributes: Record<string, string> = {},
): HTMLElement {
  const element = document.createElement(tag);
  if (className) element.className = className;
  for (const [key, value] of Object.entries(styles)) element.style.setProperty(key, value);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  element.append(...children);
  return element;
}
