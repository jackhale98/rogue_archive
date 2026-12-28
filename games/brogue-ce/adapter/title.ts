// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Phones: Brogue's title menu as large buttons. Brogue's own menu is a few
 * lines of small text on a 100x34 screen; here each choice is a big button
 * that sends Brogue's own hotkeys (MainMenu.c), opening the right flyout
 * first. What a choice leads to (the saves, the variants, the high scores) is
 * a dialog over it (screens.ts).
 */
import { CELL_BYTES, COLS, ROWS } from './constants.ts';
import { describeSavedGame, type SavedGame } from './screens.ts';

export type TitleScreen = { kind: 'main'; playOpen: boolean; viewOpen: boolean } | { kind: 'other' };

function rows(cells: Uint8Array): string[] {
  const out: string[] = [];
  for (let y = 0; y < ROWS; y++) {
    let text = '';
    for (let x = 0; x < COLS; x++) {
      const offset = (y * COLS + x) * CELL_BYTES;
      const sprite = cells[offset]! | (cells[offset + 1]! << 8);
      text += sprite >= 32 && sprite < 127 ? String.fromCharCode(sprite) : ' ';
    }
    out.push(text);
  }
  return out;
}

/** The in-game sidebar's depth line ("-- Depth: 3 --"), absent on the title screen. */
export function showsDungeon(cells: Uint8Array): boolean {
  return rows(cells).some((line) => /-- Depth: \d+ --/.test(line));
}

/** Recognizes Brogue's title menu, and which of its flyouts are open. */
export function readTitleScreen(cells: Uint8Array): TitleScreen {
  const screen = rows(cells).join('\n');
  if (/New Game/.test(screen) && /\bQuit\b/.test(screen)) {
    return { kind: 'main', playOpen: /Load Game/.test(screen), viewOpen: /High Scores/.test(screen) };
  }
  return { kind: 'other' };
}

export interface Choice {
  label: string;
  detail?: string;
  keys: string[];
  /** The save to open. */
  file?: string;
  primary?: boolean;
}

/** The title menu's choices as key sequences (a flyout's hotkey, then the item's), the last game first. */
export function titleChoices(screen: TitleScreen, last: SavedGame | null = null): Choice[] {
  if (screen.kind !== 'main') return [];
  const play = (key: string) => (screen.playOpen ? [key] : ['p', key]);
  const view = (key: string) => (screen.viewOpen ? [key] : ['v', key]);
  return [
    ...(last
      ? [
          {
            label: 'Continue',
            detail: describeSavedGame(last),
            keys: play('l'),
            file: last.path,
            primary: true,
          },
        ]
      : []),
    { label: 'New game', keys: ['n'], ...(last ? {} : { primary: true }) },
    { label: 'Load saved game', keys: play('l') },
    { label: 'New seeded game', keys: play('s') },
    { label: 'View recording', keys: view('r') },
    { label: 'High scores', keys: view('h') },
    { label: 'Game stats', keys: view('g') },
    { label: 'Change variant', keys: play('a') },
    { label: 'Change mode', keys: play('m') },
  ];
}

const STYLE = `
/* Brogue's title art and flames show above (the renderer draws them large at the
   top); the buttons sit at the bottom over a fade into the page's surface. */
.brogue-title{position:absolute;inset:0;z-index:2;display:grid;place-items:end center;overflow-y:auto;box-sizing:border-box;
  padding:16px;padding-bottom:max(16px,env(safe-area-inset-bottom));color:var(--text);
  background:linear-gradient(to bottom,transparent 0,transparent calc(var(--art-end,60%) - 220px),var(--bg) var(--art-end,60%));
  font:15px/1.4 var(--font-body,system-ui,sans-serif)}
.brogue-title[hidden]{display:none}
.brogue-title__grid{width:min(32rem,100%);display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.brogue-title__choice{display:flex;flex-direction:column;justify-content:center;gap:2px;min-height:52px;padding:8px 14px;
  border-radius:0;border:1px solid var(--line-strong);background:var(--surface);color:inherit;font:inherit;font-weight:600;
  text-align:left;cursor:pointer;touch-action:manipulation}
.brogue-title__choice:focus-visible,.brogue-title__choice:hover{border-color:var(--accent);outline:none}
.brogue-title__choice[data-primary]{grid-column:1/-1;background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.brogue-title__choice[data-wide]{grid-column:1/-1}
.brogue-title__choice small{font-weight:400;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;

export class BrogueTitlePanel {
  readonly #root: HTMLDivElement;
  readonly #style: HTMLStyleElement;
  readonly #choose: (choice: Choice) => void;
  #signature = '';

  constructor(container: HTMLElement, choose: (choice: Choice) => void) {
    this.#choose = choose;
    this.#style = document.createElement('style');
    this.#style.textContent = STYLE;
    this.#root = document.createElement('div');
    this.#root.className = 'brogue-title';
    this.#root.hidden = true;
    container.append(this.#style, this.#root);
  }

  get visible(): boolean {
    return !this.#root.hidden;
  }

  /** Shows the menu, or hides it on screens Brogue shows itself. */
  update(screen: TitleScreen, last: SavedGame | null): void {
    const choices = titleChoices(screen, last);
    const signature = JSON.stringify(choices);
    if (signature === this.#signature) return;
    this.#signature = signature;
    this.#root.hidden = choices.length === 0;
    const grid = document.createElement('div');
    grid.className = 'brogue-title__grid';
    choices.forEach((choice, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'brogue-title__choice';
      if (choice.primary) button.dataset.primary = '';
      // An odd number of small buttons: the first takes the whole width.
      else if (index === 1 && choices.length % 2 === 0) button.dataset.wide = '';
      button.append(choice.label);
      if (choice.detail) {
        const small = document.createElement('small');
        small.textContent = choice.detail;
        button.append(small);
      }
      button.addEventListener('click', () => this.#choose(choice));
      grid.append(button);
    });
    this.#root.replaceChildren(grid);
  }

  /** Where the title art drawn behind ends (CSS px), so the buttons' background fades into it. */
  setArtEnd(px: number): void {
    this.#root.style.setProperty('--art-end', `${Math.round(px)}px`);
  }

  hide(): void {
    this.#signature = '';
    // The button just tapped gives up the focus at once: while it has it, keys are not the game's.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && this.#root.contains(focused)) focused.blur();
    this.#root.hidden = true;
  }

  destroy(): void {
    this.#style.remove();
    this.#root.remove();
  }
}
