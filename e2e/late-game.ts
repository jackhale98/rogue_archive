import type { Page } from '@playwright/test';

/**
 * A player who only has what the page offers: it presses the dock's buttons,
 * the dialogs' rows and buttons, the pad and the command list, at random, and
 * notes every situation it meets with what was offered there. Started late in
 * a game (each game's own debug mode gets it there), it finds the situations
 * no short game reaches.
 */
export interface Situation {
  /** What the game waits for, as the adapter calls it. */
  context: string;
  /** The question or the screen's first line, without its numbers. */
  prompt: string;
  dock: string[];
  pad: boolean;
  sheet: { title: string; rows: number; first: string[]; actions: string[]; input: boolean } | null;
  count: number;
  /** The screen when it was first met. */
  screen: string;
}

export interface Report {
  steps: number;
  situations: Situation[];
  /** Presses in a row that changed nothing at all, and where. */
  stuck: { context: string; situation: string; presses: string[] }[];
  errors: string[];
}

export interface Tester {
  /** Commands of the game's list it may use, now and then. */
  commands: readonly string[];
  /** Never pressed (they end the game). */
  avoid?: string;
  /** Milliseconds to play. */
  ms: number;
  seed: number;
  /** Questions with a set answer: what they say, and the key ("Die?" in a debug mode: no). */
  answers?: [prompt: string, key: string][];
  /** Keys sent every so many steps to stay alive and on the move. */
  care?: { every: number; keys: string[] };
}

type LateWindow = {
  __rogueArchive?: { adapter: { debug: { context: string | null }; sendInput(input: unknown): void } };
};

/** What the game waits for. */
export function contextOf(page: Page): Promise<string | null> {
  return page.evaluate(() => (window as unknown as LateWindow).__rogueArchive?.adapter.debug.context ?? null);
}

/** The dock's buttons, by name. */
export function dockOf(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('.action-dock .dock-button')].map((button) =>
      (button.getAttribute('aria-label') ?? button.textContent ?? '').replace(/\s+/g, ' ').trim(),
    ),
  );
}

/** Keys for the game, one after the other; "^A" is Ctrl+A. */
export async function sendKeys(page: Page, ...keys: string[]): Promise<void> {
  for (const name of keys) {
    await page.evaluate((key) => {
      const ctrl = key.startsWith('^') && key.length > 1;
      const value = ctrl ? key.slice(1).toLowerCase() : key;
      (window as unknown as LateWindow).__rogueArchive!.adapter.sendInput({
        type: 'key',
        key: value,
        code: /^[a-z]$/i.test(value) ? `Key${value.toUpperCase()}` : value,
        modifiers: { ctrl, alt: false, shift: /^[A-Z]$/.test(value), meta: false },
      });
    }, name);
    await page.waitForTimeout(50);
  }
}

export async function playWithButtons(page: Page, tester: Tester): Promise<Report> {
  return page.evaluate(async (options) => {
    type Debug = Record<string, unknown> & {
      context: string | null;
      screenText?(): string;
      text?(): string;
      rowText?(y: number): string;
      ask?: { prompt?: string; func?: string } | null;
      prompt?: string | null;
    };
    const adapter = () =>
      (
        window as unknown as {
          __rogueArchive: { adapter: { debug: Debug; sendInput(input: unknown): void } };
        }
      ).__rogueArchive.adapter;
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    let seed = options.seed;
    const random = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    };
    const avoid = options.avoid ? new RegExp(options.avoid, 'i') : null;
    const label = (element: Element) =>
      (element.getAttribute('aria-label') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim();
    const press = (element: HTMLElement) =>
      element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const key = (name: string) => {
      const ctrl = name.startsWith('^');
      const value = ctrl ? name.slice(1).toLowerCase() : name;
      adapter().sendInput({
        type: 'key',
        key: value,
        code: /^[a-z]$/i.test(value) ? `Key${value.toUpperCase()}` : value,
        modifiers: { ctrl, alt: false, shift: /^[A-Z]$/.test(value), meta: false },
      });
    };
    const look = () => {
      const { debug } = adapter();
      const dialog = document.querySelector<HTMLDialogElement>('dialog.game-sheet[open]');
      const dock = [...document.querySelectorAll<HTMLElement>('.action-dock .dock-button')];
      const rows = dialog ? [...dialog.querySelectorAll<HTMLElement>('button.sheet-row__main')] : [];
      const actions = dialog
        ? [...dialog.querySelectorAll<HTMLElement>('.game-sheet__actions button, .sheet-input button')]
        : [];
      const field = dialog?.querySelector<HTMLInputElement>('.sheet-input__field') ?? null;
      const directions = [...document.querySelectorAll<HTMLElement>('.thumb-pad button')];
      return {
        debug,
        dialog,
        dock,
        rows,
        actions,
        field,
        directions,
        text: debug.screenText?.() ?? debug.text?.() ?? '',
      };
    };
    type Seen = ReturnType<typeof look>;
    const same = (seen: Seen) =>
      [seen.debug.context, seen.text, seen.dialog?.textContent ?? '', seen.dock.map(label).join('|')].join(
        '\n',
      );

    const situations = new Map<string, Record<string, unknown> & { count: number }>();
    const errors: string[] = [];
    const stuck: { context: string; situation: string; presses: string[] }[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.message);
    window.addEventListener('error', onError);
    const note = (seen: Seen): string => {
      const { debug } = seen;
      const top = (debug.rowText?.(0) ?? '').trim();
      const prompt = String(debug.ask?.prompt || debug.prompt || top)
        .replace(/\d+/g, '#')
        .replace(/\s+/g, ' ')
        .slice(0, 110);
      const dock = seen.dock.map(label);
      const title = seen.dialog ? (seen.dialog.querySelector('h2')?.textContent ?? '') : '';
      const id = [
        debug.context,
        debug.context === 'map' ? '' : prompt.slice(0, 40),
        debug.context === 'map' ? dock.filter((name) => !/^(Attack|Fire)/.test(name)).join('|') : dock.length,
        title.replace(/\d+/g, '#').slice(0, 40),
      ].join(' ~ ');
      const known = situations.get(id);
      if (known) known.count++;
      else
        situations.set(id, {
          context: String(debug.context),
          prompt,
          dock,
          pad: seen.directions.length > 0,
          sheet: seen.dialog
            ? {
                title,
                rows: seen.rows.length,
                first: seen.rows.slice(0, 3).map((row) => label(row).slice(0, 60)),
                actions: seen.actions.map(label),
                input: !!seen.field,
              }
            : null,
          count: 1,
          screen: seen.text,
        });
      return id;
    };

    const until = performance.now() + options.ms;
    let steps = 0;
    let idle: string[] = [];
    while (performance.now() < until) {
      for (let i = 0; i < 40 && adapter().debug.context === 'busy'; i++) await wait(50);
      const seen = look();
      const before = same(seen);
      const id = note(seen);
      steps++;
      if (options.care && steps % options.care.every === 0 && seen.debug.context === 'map') {
        for (const name of options.care.keys) {
          key(name);
          await wait(60);
        }
        continue;
      }
      const known = options.answers?.find(([prompt]) =>
        new RegExp(prompt).test(`${seen.debug.ask?.prompt ?? ''}\n${seen.debug.prompt ?? ''}\n${seen.text}`),
      );
      if (known) {
        key(known[1]);
        await wait(80);
        continue;
      }
      const choices: [string, () => void][] = [];
      const offer = (elements: HTMLElement[], times: number, act: (element: HTMLElement) => void) => {
        for (const element of elements)
          if (!avoid?.test(label(element)))
            for (let i = 0; i < times; i++) choices.push([label(element), () => act(element)]);
      };
      const click = (element: HTMLElement) => element.click();
      if (seen.dialog) {
        const rows = seen.rows.filter((row) => row.getAttribute('aria-disabled') !== 'true');
        offer(rows.slice(0, 40), 2, click);
        // As likely as all rows together, so that it does not go in circles in one menu.
        offer(seen.actions, Math.max(1, Math.ceil(rows.length / Math.max(1, seen.actions.length))), click);
        if (seen.field && random(2)) {
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
          set.call(seen.field, String(1 + random(9)));
          seen.field.dispatchEvent(new Event('input', { bubbles: true }));
        }
      } else {
        offer(
          seen.dock.filter((button) => !/^(More|Type|Keyboard)/.test(label(button))),
          4,
          press,
        );
        for (const direction of seen.directions) choices.push([label(direction), () => press(direction)]);
        if (seen.debug.context === 'map')
          for (let i = 0; i < 12; i++) {
            const id = options.commands[random(options.commands.length)]!;
            choices.push([id, () => adapter().sendInput({ type: 'command', commandId: id })]);
          }
      }
      if (choices.length === 0) {
        idle.push('(nothing offered)');
        await wait(150);
      } else {
        const [name, act] = choices[random(choices.length)]!;
        // (In a trace, the way to a page that hangs.)
        console.log(
          `LATE ${steps} ${seen.debug.context} | ${seen.text.split('\n')[0]!.trim().slice(0, 80)} | ${name}`,
        );
        act();
        idle.push(name);
        for (let i = 0; i < 8; i++) {
          await wait(15);
          if (same(look()) !== before) break;
        }
      }
      if (same(look()) !== before) idle = [];
      if (idle.length === 25) {
        stuck.push({ context: String(seen.debug.context), situation: id, presses: idle });
        key('Escape');
        idle = [];
        await wait(100);
      }
    }
    window.removeEventListener('error', onError);
    return { steps, situations: [...situations.values()], stuck, errors } as unknown as Report;
  }, tester);
}
