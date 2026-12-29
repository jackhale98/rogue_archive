// @vitest-environment jsdom
import '../../testing/dom.ts';
import type { GameInput, GameSheet, GameSheetAnswer } from '@rogue-archive/game-api';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameSheetDialog, groupItems } from './GameSheet.tsx';
import { contrast, readableColor } from './readable-color.ts';

let container: HTMLElement;
let root: Root;
let answers: [string, GameSheetAnswer][];
let keys: GameInput[];
let closed: number;

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  answers = [];
  keys = [];
  closed = 0;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

function render(sheet: GameSheet | null) {
  act(() =>
    root.render(
      <GameSheetDialog
        sheet={sheet}
        hapticsEnabled={false}
        onAnswer={(id, answer) => answers.push([id, answer])}
        onKey={(input) => keys.push(input)}
        onMenu={() => undefined}
        onClosed={() => closed++}
      />,
    ),
  );
}
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const dialog = () => container.querySelector('dialog')!;
const rows = () => [...container.querySelectorAll<HTMLButtonElement>('button.sheet-row__main')];
const button = (name: string) =>
  [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
    (b.getAttribute('aria-label') ?? b.textContent)?.trim().startsWith(name),
  )!;
const click = (element: HTMLElement) => act(() => element.click());
const press = (key: string, target: Element = document.activeElement ?? document.body) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  act(() => void target.dispatchEvent(event));
  return event;
};

const INVENTORY: GameSheet = {
  id: 'inv-1',
  title: 'Inventory',
  subtitle: '12 of 26 items',
  cancel: 'Close',
  items: [
    { id: 'a', key: 'a', label: 'a mace', detail: 'being worn', group: 'Weapons' },
    { id: 'b', key: 'b', label: 'a dagger', group: 'Weapons', current: true },
    { id: 'c', key: 'c', label: 'a scroll', group: 'Scrolls', disabled: 'You are blind' },
  ],
};

describe('GameSheetDialog', () => {
  it('opens with the sheet, answers a tap with the item, and closes only when the engine does', () => {
    render(null);
    expect(dialog().open).toBe(false);
    render(INVENTORY);
    expect(dialog().open).toBe(true);
    expect(dialog().getAttribute('aria-labelledby')).toBe(container.querySelector('h2')!.id);
    click(rows()[0]!);
    expect(answers).toEqual([['inv-1', { type: 'item', id: 'a' }]]);
    wait(500);
    expect(dialog().open).toBe(true);
    render(null);
    wait(200);
    expect(dialog().open).toBe(false);
    expect(closed).toBe(1);
  });

  it('stays open when another sheet follows at once', () => {
    render(INVENTORY);
    const element = dialog();
    const close = vi.spyOn(element, 'close');
    render(null);
    wait(40);
    render({
      id: 'q',
      title: 'Really?',
      cancel: 'No',
      size: 'question',
      actions: [{ id: 'y', label: 'Yes' }],
    });
    wait(500);
    expect(close).not.toHaveBeenCalled();
    expect(container.querySelector('h2')!.textContent).toBe('Really?');
  });

  it('drops taps on a screen the engine has closed', () => {
    render(INVENTORY);
    render(null);
    click(rows()[0]!);
    expect(answers).toEqual([]);
  });

  it("puts the focus on the game's cursor and follows it", () => {
    render(INVENTORY);
    expect(document.activeElement).toBe(rows()[1]);
    render({ ...INVENTORY, items: INVENTORY.items!.map((item) => ({ ...item, current: item.id === 'a' })) });
    expect(document.activeElement).toBe(rows()[0]);
  });

  it('shows why an item is not available and does not send it', () => {
    render(INVENTORY);
    expect(rows()[2]!.getAttribute('aria-disabled')).toBe('true');
    expect(rows()[2]!.textContent).toContain('You are blind');
    click(rows()[2]!);
    expect(answers).toEqual([]);
  });

  it('sends letters to the game, keeps arrows and Enter for the list, and Escape cancels once', () => {
    render(INVENTORY);
    expect(press('a').defaultPrevented).toBe(true);
    expect(keys).toMatchObject([{ type: 'key', key: 'a' }]);
    press('ArrowUp');
    expect(document.activeElement).toBe(rows()[0]);
    press('Enter');
    expect(keys).toHaveLength(1);
    press('Escape');
    press('Escape');
    expect(answers).toEqual([['inv-1', { type: 'cancel' }]]);
  });

  it('gives keys typed while a closed screen fades to the game, arrows too', () => {
    render(INVENTORY);
    render(null);
    expect(dialog().open).toBe(true);
    press('F');
    press('ArrowLeft');
    // (A row still has the focus, for Enter; the game's next screen is what Escape is for.)
    for (const key of ['Enter', 'Tab', 'Escape']) expect(press(key).defaultPrevented).toBe(true);
    expect(keys).toMatchObject(
      ['F', 'ArrowLeft', 'Enter', 'Tab', 'Escape'].map((key) => ({ type: 'key', key })),
    );
    expect(answers).toEqual([]);
  });

  it('gives Enter to the game when nothing in the dialog has the focus', () => {
    render({ ...INVENTORY, items: INVENTORY.items!.map((item) => ({ ...item, current: false })) });
    expect(document.activeElement).toBe(dialog());
    press('Enter');
    expect(keys).toMatchObject([{ key: 'Enter' }]);
  });

  it('ignores key events a game sends to its own element', () => {
    const own = document.createElement('div');
    document.body.append(own);
    render(INVENTORY);
    press('Escape', own);
    expect(answers).toEqual([]);
    own.remove();
  });

  it('has no way out when the engine insists on an answer, but offers the menu', () => {
    render({ id: 'race', title: 'Pick a race', cancel: null, items: [{ id: 'h', label: 'Human' }] });
    press('Escape');
    act(() => void dialog().dispatchEvent(new Event('cancel', { cancelable: true })));
    expect(answers).toEqual([]);
    expect(button('Menu')).toBeTruthy();
    expect(container.querySelector('.game-sheet__cancel')).toBeNull();
  });

  it('marks items in a choose-many menu and sends counts once they settle', () => {
    const many: GameSheet = {
      id: 'drop',
      title: 'Drop what?',
      select: 'many',
      cancel: 'Cancel',
      items: [
        { id: 'a', key: 'a', label: '12 arrows', count: 0, max: 12 },
        { id: 'b', key: 'b', label: 'a mace', selected: true },
      ],
      actions: [{ id: 'ok', label: 'Drop', primary: true }],
    };
    render(many);
    expect(rows().map((row) => row.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    click(button('More'));
    click(button('More'));
    click(button('More'));
    expect(container.querySelector<HTMLInputElement>('.sheet-row__stepper input')!.value).toBe('3');
    expect(answers).toEqual([]);
    // Confirming sends the count first.
    click(button('Drop'));
    expect(answers).toEqual([
      ['drop', { type: 'item', id: 'a', count: 3 }],
      ['drop', { type: 'action', id: 'ok' }],
    ]);
    // The engine's own count replaces it.
    render({ ...many, items: [{ ...many.items![0]!, count: 3 }, many.items![1]!] });
    expect(rows()[0]!.getAttribute('aria-checked')).toBe('true');
    click(button('Fewer'));
    wait(1000);
    expect(answers.at(-1)).toEqual(['drop', { type: 'item', id: 'a', count: 2 }]);
  });

  it('asks for typed text with suggestions, and leaves the keys to the field', () => {
    render({
      id: 'wish',
      title: 'For what do you wish?',
      cancel: 'Never mind',
      input: { label: 'Wish', value: 'blessed', suggestions: ['2 blessed scrolls'], submit: 'Wish' },
    });
    const field = container.querySelector<HTMLInputElement>('.sheet-input__field')!;
    expect(document.activeElement).toBe(field);
    expect(press('x').defaultPrevented).toBe(false);
    expect(keys).toEqual([]);
    click(button('2 blessed scrolls'));
    expect(field.value).toBe('2 blessed scrolls');
    click(button('Wish'));
    expect(answers).toEqual([['wish', { type: 'text', text: '2 blessed scrolls' }]]);
  });

  it('shows a value the engine puts in the field, and keeps what is typed otherwise', () => {
    const named = (value: string): GameSheet => ({
      id: 'name-1',
      title: 'Name',
      input: { label: 'Name', value },
      actions: [{ id: 'random', label: 'Random name' }],
      cancel: 'Back',
    });
    const field = () => container.querySelector<HTMLInputElement>('.sheet-input__field')!;
    render(named(''));
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(field(), 'Mab');
      field().dispatchEvent(new Event('input', { bubbles: true }));
    });
    render(named(''));
    expect(field().value).toBe('Mab');
    render(named('Beren'));
    expect(field().value).toBe('Beren');
  });

  it('sends a double tap once, but every mark in a choose-many menu', () => {
    render(INVENTORY);
    click(rows()[0]!);
    click(rows()[0]!);
    expect(answers).toHaveLength(1);
    render({ ...INVENTORY, id: 'inv-2', select: 'many' });
    click(rows()[0]!);
    click(rows()[0]!);
    expect(answers).toHaveLength(3);
  });

  it('takes the same answer again once the dialog shows another screen', () => {
    // As DCSS's skills: Back from "Describe which skill?" leads to the list, whose Close is a cancel too.
    const cancelButton = (name: string) =>
      [...dialog().querySelectorAll('button')].find((button) => button.textContent === name)!;
    render({ ...INVENTORY, title: 'Describe which skill?', cancel: 'Back' });
    wait(200);
    click(cancelButton('Back'));
    // Not the second touch of a double tap …
    render({ ...INVENTORY, title: 'Skills', cancel: 'Close' });
    wait(100);
    click(cancelButton('Close'));
    expect(answers).toHaveLength(1);
    // … but a deliberate one, sooner than a repeat on an unchanged screen would count.
    wait(150);
    click(cancelButton('Close'));
    expect(answers).toHaveLength(2);
  });

  it('ignores touches for a moment after a new screen', () => {
    render(INVENTORY);
    expect(dialog().dataset.settling).toBe('true');
    wait(200);
    expect(dialog().dataset.settling).toBeUndefined();
  });

  it('reopens itself when the browser closes it, and cancels', () => {
    render(INVENTORY);
    act(() => {
      dialog().removeAttribute('open');
      dialog().dispatchEvent(new Event('close'));
    });
    expect(dialog().open).toBe(true);
    expect(answers).toEqual([['inv-1', { type: 'cancel' }]]);
  });
});

describe('groupItems', () => {
  it('groups items that follow each other', () => {
    const items = ['x', 'x', 'y', 'x'].map((group, i) => ({ id: String(i), label: '', group }));
    expect(groupItems(items).map((g) => [g.group, g.items.length])).toEqual([
      ['x', 2],
      ['y', 1],
      ['x', 1],
    ]);
  });
});

describe('readableColor', () => {
  it('keeps bright colours and lightens dark ones to 4.5:1', () => {
    expect(readableColor('#ffff55')).toBe('#ffff55');
    for (const dark of ['#0000aa', '#000', 'rgb(64, 64, 64)', '#800000']) {
      const [r, g, b] = /rgb\((\d+) (\d+) (\d+)\)/.exec(readableColor(dark))!.slice(1).map(Number);
      expect(contrast([r!, g!, b!], [0x15, 0x18, 0x1a])).toBeGreaterThanOrEqual(4.5);
    }
    expect(readableColor('var(--x)')).toBe('var(--x)');
  });

  it('shows short facts by subject, a drawing in columns, and still takes the answer', () => {
    render({
      id: 'status',
      title: 'Wynell',
      facts: [
        {
          heading: 'Stats',
          facts: [
            { label: 'Str', value: '8' },
            { label: [{ text: 'Heat', color: '#ffff00' }], value: 'Comfortable, for the time being' },
          ],
        },
        { facts: [{ value: '##.\n#@.' }] },
      ],
      actions: [{ id: 'more', label: 'Skills' }],
      cancel: 'Close',
      size: 'full',
    });
    const facts = [...container.querySelectorAll<HTMLElement>('.sheet-fact')];
    expect(facts.map((fact) => fact.textContent)).toEqual([
      'Str 8',
      'Heat Comfortable, for the time being',
      '##.\n#@.',
    ]);
    expect(facts.map((fact) => fact.dataset.size)).toEqual([undefined, 'wide', 'full']);
    expect(facts[2]!.dataset.drawn).toBe('true');
    expect([...container.querySelectorAll('.sheet-facts h3')].map((h) => h.textContent)).toEqual(['Stats']);
    click(button('Skills'));
    expect(answers).toEqual([['status', { type: 'action', id: 'more' }]]);
  });
});
