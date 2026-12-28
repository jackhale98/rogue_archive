// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Phones: the game's side panel and message lines as a band over the map. Its
 * numbers are the panel's (src/map_mode_gui.cpp), with the game's words for
 * them; the lines wrap instead of being cut.
 */
import type { Ask, Hud as HudData, Run } from './ask.ts';
import type { LegendEntry } from './frame.ts';

const STYLE = `
.ia-band{position:absolute;top:0;left:0;right:0;z-index:1;box-sizing:border-box;width:100%;margin:0;border:0;
border-bottom:1px solid #4a4438;padding:6px 10px;display:grid;gap:3px;background:#0b0a08;color:#d8d3c6;
font:.78rem/1.35 var(--font-mono,ui-monospace,monospace);text-align:left;touch-action:manipulation;cursor:pointer}
.ia-band[hidden]{display:none}
.ia-band:focus-visible{outline:2px solid #fff;outline-offset:-2px}
.ia-band__main{display:flex;flex-wrap:wrap;align-items:center;gap:0 .75em;font-weight:600;font-variant-numeric:tabular-nums}
.ia-band__bar{flex:none;width:56px;height:10px;border:1px solid #6b6454}
.ia-band__more{display:flex;flex-wrap:wrap;gap:0 .75em;color:#aca594;font-variant-numeric:tabular-nums}
.ia-band__log{display:block;overflow-wrap:anywhere}
.ia-legend{position:absolute;top:0;left:0;right:0;z-index:1;box-sizing:border-box;margin:0;padding:6px 10px;list-style:none;
display:flex;flex-wrap:wrap;gap:2px 14px;background:#0b0a08;color:#d8d3c6;font:.85rem/1.5 system-ui,sans-serif}
.ia-legend[hidden]{display:none}
.ia-legend i{display:inline-block;width:10px;height:10px;margin-right:6px;box-sizing:border-box;border:2px solid}
.ia-notice{position:absolute;left:50%;bottom:0;transform:translateX(-50%);z-index:2;max-width:min(34rem,92%);
box-sizing:border-box;margin:0;padding:.5rem .75rem;background:#4a1512;color:#fff;font:.85rem/1.4 system-ui,sans-serif}`;

/** The game's colours are made for a black screen, some of them too dark for small text. */
export function readable(color: string): string {
  const parts = /^#(..)(..)(..)$/.exec(color);
  if (!parts) return color;
  let rgb = parts.slice(1).map((part) => parseInt(part, 16));
  const luminance = () => 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
  for (let i = 0; i < 8 && luminance() < 120; i++)
    rgb = rgb.map((part) => Math.round(part + (255 - part) * 0.2));
  return `rgb(${rgb.join(' ')})`;
}

function element(tag: string, className: string, children: (Node | string)[] = []): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

function colored(text: string, color?: string): HTMLElement {
  const node = element('span', '', [text]);
  if (color) node.style.color = color;
  return node;
}

const RED = '#ff6b5e';
const YELLOW = '#f0c95a';

/** The first line: what keeps the character alive. */
export function mainParts(hud: HudData): Run[] {
  const parts: Run[] = [];
  const low = hud.hp * 3 <= hud.hpMax;
  parts.push([`${hud.hp}/${hud.hpMax} HP`, low ? RED : '']);
  parts.push([`${hud.sp}/${hud.spMax} SP`, '']);
  if (hud.fervorMax !== undefined) parts.push([`Fervor ${hud.fervor}/${hud.fervorMax}`, '']);
  parts.push([`Shock ${hud.shock}%`, hud.shock >= 90 ? RED : hud.shock >= 60 ? YELLOW : '']);
  parts.push([`Insanity ${hud.insanity}%`, hud.insanity >= 80 ? RED : '']);
  return parts;
}

/** The second line: the way down, what is in hand, and whatever else is going on. */
export function moreParts(hud: HudData): Run[] {
  const parts: Run[] = [[`Depth ${hud.depth}`, '']];
  parts.push([`Level ${hud.level}${hud.xp === undefined ? '' : ` (${hud.xp}%)`}`, '']);
  const { wpn, lantern } = hud;
  if (wpn) {
    const ammo = wpn.max === undefined ? '' : ` ${wpn.loaded}/${wpn.max}`;
    parts.push([`${wpn.name}${ammo}`, wpn.max !== undefined && !wpn.loaded ? YELLOW : '']);
  }
  if (lantern) parts.push([`Lantern ${lantern.turns}${lantern.on ? ' on' : ''}`, lantern.on ? YELLOW : '']);
  if (hud.weight >= 85) parts.push([`Weight ${hud.weight}%`, hud.weight >= 100 ? RED : YELLOW]);
  if (hud.lit) parts.push([hud.lit, RED]);
  return parts;
}

export class Hud {
  readonly #style = element('style', '');
  readonly #band = document.createElement('button');
  readonly #legend = element('ul', 'ia-legend');
  readonly #notice = element('p', 'ia-notice');
  #signature = '';

  constructor(mount: HTMLElement, openLog: () => void) {
    this.#style.textContent = STYLE;
    this.#band.type = 'button';
    this.#band.className = 'ia-band';
    this.#band.hidden = true;
    this.#band.addEventListener('click', openLog);
    this.#notice.setAttribute('role', 'alert');
    this.#notice.hidden = true;
    this.#legend.hidden = true;
    mount.append(this.#style, this.#band, this.#legend, this.#notice);
  }

  /** Under the shell's tools when upright, beside them when not. */
  #keepClear(node: HTMLElement, portrait: boolean, right: number): void {
    node.style.paddingTop = portrait
      ? 'max(50px, env(safe-area-inset-top))'
      : 'max(6px, env(safe-area-inset-top))';
    node.style.paddingRight = portrait ? '10px' : `${right + 10}px`;
  }

  /** What the colours on the map of the level mean, or null; returns the height it covers. */
  legend(entries: readonly LegendEntry[] | null, portrait: boolean, right: number): number {
    this.#legend.hidden = !entries;
    if (!entries) return 0;
    this.#keepClear(this.#legend, portrait, right);
    const signature = JSON.stringify(entries);
    if (signature !== this.#legend.dataset.signature) {
      this.#legend.dataset.signature = signature;
      this.#legend.replaceChildren(
        ...entries.map(({ label, color, hollow }) => {
          const swatch = element('i', '');
          swatch.style.borderColor = color;
          if (!hollow) swatch.style.background = color;
          return element('li', '', [swatch, label.trim()]);
        }),
      );
    }
    return this.#legend.getBoundingClientRect().height;
  }

  /** Shows the band, or hides it (null); returns the height it covers. */
  update(ask: Ask | null, portrait: boolean, right: number): number {
    const hud = ask?.hud;
    this.#band.hidden = !hud;
    if (!ask || !hud) return 0;
    this.#keepClear(this.#band, portrait, right);
    // "[f] to fire" and the like: here the buttons say so.
    const log = (ask.log ?? [])
      .map((line) =>
        line
          .map(([text, color]): Run => [text.replace(/\[[^\]]+\] (to|for) \w+( |$)/g, ''), color])
          .filter(([text]) => text.trim()),
      )
      .filter((line) => line.length > 0);
    const signature = JSON.stringify([hud, log, portrait]);
    if (signature !== this.#signature) {
      this.#signature = signature;
      this.#draw(hud, log, portrait);
    }
    return this.#band.getBoundingClientRect().height;
  }

  #draw(hud: HudData, log: readonly (readonly Run[])[], portrait: boolean): void {
    const main = mainParts(hud);
    const more = moreParts(hud);
    const share = Math.max(0, Math.min(1, hud.hp / Math.max(1, hud.hpMax)));
    const bar = element('span', 'ia-band__bar');
    bar.style.background = `linear-gradient(90deg,${share > 0.33 ? '#a33b32' : '#ff4a3d'} ${share * 100}%,transparent 0)`;
    // The game cuts its messages to the width of its own screen: here they flow on.
    const said = element('span', 'ia-band__log');
    said.append(
      ...log
        .flat()
        .flatMap(([text, color], i) => [...(i ? [' '] : []), colored(text.trim(), readable(color))]),
    );
    // Room for two lines, so that the map stays where it is from turn to turn.
    said.style.minHeight = portrait ? '2.7em' : '1.35em';
    this.#band.replaceChildren(
      element('span', 'ia-band__main', [bar, ...main.map(([text, color]) => colored(text, color))]),
      element('span', 'ia-band__more', [
        ...more.map(([text, color]) => colored(text, color)),
        ...hud.props.map(([text, color]) => colored(text, readable(color))),
      ]),
      said,
    );
    const words = [...main, ...more, ...hud.props].map(([text]) => text).join(', ');
    const lines = log
      .flat()
      .map(([text]) => text.trim())
      .join(' ');
    this.#band.setAttribute('aria-label', `${words}. ${lines} Open the message log`);
  }

  /** Something the player must know that is not the game's, such as a full storage. */
  notice(text: string | null): void {
    this.#notice.hidden = !text;
    this.#notice.textContent = text ?? '';
  }

  destroy(): void {
    this.#style.remove();
    this.#band.remove();
    this.#legend.remove();
    this.#notice.remove();
  }
}
