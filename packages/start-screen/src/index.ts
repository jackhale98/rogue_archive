// SPDX-License-Identifier: MIT
/**
 * A start screen for games that the page starts by name, like a game server's
 * lobby: continue a saved character, or begin a new one. Large touch targets,
 * keyboard accessible, no game-specific logic.
 */

export interface SavedEntry {
  name: string;
  /** e.g. "saved 5 minutes ago" */
  detail?: string;
}

export interface StartScreenOptions {
  title: string;
  subtitle?: string;
  /** What starting does, under the name field. */
  hint?: string;
  /** Allowed names (default: 1-20 letters, digits, - or _). */
  namePattern?: RegExp;
  /** The name field's first value; a random name when there is none, so Start is one tap. */
  defaultName?: string;
  onNew(name: string): void;
  onContinue(name: string): void;
}

/** The shell's palette (apps/web/src/styles/tokens.css); the values after the commas are for pages without it. */
const STYLE = `
.ra-start{--l:var(--line-strong,#5d6670);--m:var(--text-muted,#97a29c);--f:var(--font-mono,ui-monospace,Menlo,Consolas,monospace);
  position:absolute;inset:0;z-index:2;display:flex;overflow-y:auto;overscroll-behavior:contain;padding:16px;box-sizing:border-box;
  background:var(--bg,#0e1011);color:var(--text,#dfe4e0);font:0.95rem/1.45 var(--font-body,system-ui,sans-serif)}
.ra-start[hidden],.ra-start [hidden]{display:none}
.ra-start__card{width:min(30rem,100%);margin:auto;display:grid;gap:18px}
.ra-start__title{margin:0;font:500 clamp(1.35rem,4vw,1.75rem)/1.15 var(--font-display,var(--f));letter-spacing:-.02em}
.ra-start__subtitle{margin:4px 0 0;color:var(--m);font-size:0.85rem}
.ra-start__notice{margin:0;padding:8px 14px;border-left:3px solid var(--accent,#74dc9c);background:var(--surface,#15181a)}
.ra-start__section{display:grid;gap:8px}
.ra-start__label{margin:0;color:var(--m);font:400 0.82rem/1.4 var(--f)}
.ra-start__save{display:flex;align-items:center;gap:12px;min-height:52px;padding:8px 14px;
  border:1px solid var(--l);border-radius:0;background:var(--surface,#15181a);color:inherit;font:inherit;text-align:left;cursor:pointer}
.ra-start__save:hover,.ra-start__random:hover{border-color:var(--accent,#74dc9c)}
.ra-start__save b{font:500 1rem/1.3 var(--f);overflow-wrap:anywhere}
.ra-start__save span{margin-left:auto;color:var(--m);font-size:0.82rem;white-space:nowrap}
.ra-start__new{display:flex;gap:8px}
.ra-start__input{flex:1;min-width:0;min-height:48px;padding:0 14px;border:1px solid var(--l);border-radius:0;
  background:var(--field,#08090a);color:inherit;font:max(16px,1rem) var(--f)}
.ra-start__go{min-height:48px;padding:0 20px;border:1px solid var(--accent,#74dc9c);border-radius:0;
  background:var(--accent,#74dc9c);color:var(--accent-ink,#04130a);font:500 0.95rem var(--f);cursor:pointer}
.ra-start__go:disabled{opacity:.5;cursor:default}
.ra-start__hint{margin:0;color:var(--m);font-size:0.85rem}
.ra-start__random{justify-self:start;min-height:44px;padding:0 14px;border:1px solid var(--l);border-radius:0;
  background:transparent;color:inherit;font:400 0.88rem var(--f);cursor:pointer}
.ra-start :is(button,input):focus-visible{outline:2px solid var(--focus,#9aebb8);outline-offset:2px}
.ra-start__details{margin:0;max-height:min(40vh,22rem);overflow:auto;padding:10px 12px;border:1px solid var(--l);
  background:var(--field,#08090a);color:inherit;font:0.82rem/1.45 var(--f);white-space:pre-wrap;overflow-wrap:anywhere}
.ra-start__error{margin:0;color:var(--danger,#f08a76);font-size:0.85rem}
`;

let instances = 0;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export class StartScreen {
  readonly #root: HTMLDivElement;
  readonly #style: HTMLStyleElement;
  readonly #notice: HTMLParagraphElement;
  readonly #details: HTMLPreElement;
  readonly #savesSection: HTMLDivElement;
  readonly #saves: HTMLDivElement;
  readonly #input: HTMLInputElement;
  readonly #button: HTMLButtonElement;
  readonly #error: HTMLParagraphElement;
  readonly #pattern: RegExp;
  #entries: SavedEntry[] = [];

  constructor(container: HTMLElement, options: StartScreenOptions) {
    this.#pattern = options.namePattern ?? /^[A-Za-z0-9_-]{1,20}$/;
    this.#style = document.createElement('style');
    this.#style.textContent = STYLE;
    this.#root = element('div', 'ra-start');
    this.#root.hidden = true;

    const card = element('div', 'ra-start__card');
    const heading = document.createElement('div');
    heading.append(element('h2', 'ra-start__title', options.title));
    if (options.subtitle) heading.append(element('p', 'ra-start__subtitle', options.subtitle));

    this.#notice = element('p', 'ra-start__notice');
    this.#notice.hidden = true;
    this.#notice.setAttribute('role', 'status');
    // What the game printed as it ended (its scores), when it did.
    this.#details = element('pre', 'ra-start__details');
    this.#details.hidden = true;
    this.#details.tabIndex = 0;
    this.#details.setAttribute('aria-label', 'Scores');

    this.#savesSection = element('div', 'ra-start__section');
    this.#saves = element('div', 'ra-start__section');
    this.#savesSection.append(element('p', 'ra-start__label', 'Continue'), this.#saves);

    const id = `ra-start-name-${++instances}`;
    const newSection = element('div', 'ra-start__section');
    const label = element('label', 'ra-start__label', 'New character');
    label.htmlFor = id;
    const form = element('form', 'ra-start__new');
    this.#input = element('input', 'ra-start__input');
    this.#input.id = id;
    this.#input.placeholder = 'Name';
    this.#input.maxLength = 20;
    this.#input.autocomplete = 'off';
    this.#input.spellcheck = false;
    this.#input.setAttribute('autocapitalize', 'words');
    this.#input.setAttribute('enterkeyhint', 'go');
    this.#input.value = options.defaultName || randomName();
    this.#button = element('button', 'ra-start__go', 'Start');
    this.#button.type = 'submit';
    form.append(this.#input, this.#button);
    this.#error = element('p', 'ra-start__error');
    this.#error.hidden = true;
    // Another name without the keyboard.
    const random = element('button', 'ra-start__random', 'Random name');
    random.type = 'button';
    random.addEventListener('click', () => {
      this.#input.value = randomName();
      this.#validate();
    });
    newSection.append(label, form, this.#error, random);
    if (options.hint) newSection.append(element('p', 'ra-start__hint', options.hint));

    this.#input.addEventListener('input', () => this.#validate());
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const name = this.#validate();
      if (name) options.onNew(name);
    });
    this.#saves.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-name]');
      if (button?.dataset.name) options.onContinue(button.dataset.name);
    });

    card.append(heading, this.#notice, this.#details, this.#savesSection, newSection);
    this.#root.append(card);
    container.append(this.#style, this.#root);
  }

  get visible(): boolean {
    return !this.#root.hidden;
  }

  /**
   * Shows the screen, with a notice (how the last game ended) and the text the
   * game printed as it ended, such as its high scores (`details`), if any.
   */
  show(entries: SavedEntry[], notice?: string, details?: string): void {
    this.#entries = entries;
    this.#notice.textContent = notice ?? '';
    this.#notice.hidden = !notice;
    this.#details.textContent = details ?? '';
    this.#details.hidden = !details;
    this.update(entries);
    this.#root.hidden = false;
    const first = this.#saves.querySelector('button');
    (first ?? this.#button).focus({ preventScroll: true });
  }

  /** Replaces the saved characters listed (e.g. after an import). */
  update(entries: SavedEntry[]): void {
    this.#entries = entries;
    this.#savesSection.hidden = entries.length === 0;
    this.#saves.replaceChildren(
      ...entries.map((entry) => {
        const button = element('button', 'ra-start__save');
        button.type = 'button';
        button.dataset.name = entry.name;
        button.append(element('b', '', entry.name));
        if (entry.detail) button.append(element('span', '', entry.detail));
        button.setAttribute('aria-label', `Continue ${entry.name}${entry.detail ? `, ${entry.detail}` : ''}`);
        return button;
      }),
    );
    this.#validate();
  }

  hide(): void {
    this.#root.hidden = true;
  }

  destroy(): void {
    this.#style.remove();
    this.#root.remove();
  }

  #validate(): string | null {
    const name = this.#input.value.trim();
    let problem = '';
    if (name && !this.#pattern.test(name)) problem = 'Use up to 20 letters, digits, - or _.';
    else if (name && this.#entries.some((entry) => entry.name.toLowerCase() === name.toLowerCase()))
      problem = `${name} already has a saved game: continue it above, or choose another name.`;
    this.#error.textContent = problem;
    this.#error.hidden = !problem;
    this.#button.disabled = !name || !!problem;
    return name && !problem ? name : null;
  }
}

const NAME_STARTS = [
  'Al',
  'Bran',
  'Cor',
  'Dar',
  'El',
  'Fen',
  'Gar',
  'Hal',
  'Is',
  'Jor',
  'Kel',
  'Lor',
  'Mar',
  'Nor',
  'Or',
  'Per',
  'Ros',
  'Syl',
  'Tor',
  'Ul',
  'Val',
  'Wyn',
  'Ya',
  'Zan',
];
const NAME_ENDS = ['a', 'an', 'ard', 'en', 'eth', 'ia', 'in', 'ion', 'is', 'or', 'ric', 'wen', 'wyn', 'ys'];

/** A random name (letters only, at most 9), for a new character started without typing. */
export function randomName(random: () => number = Math.random): string {
  const pick = (list: readonly string[]) => list[Math.floor(random() * list.length) % list.length]!;
  return pick(NAME_STARTS) + pick(NAME_ENDS);
}

/** "just now", "5 minutes ago", "yesterday", or a date. */
export function relativeTime(when: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - when) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(when).toLocaleDateString();
}
