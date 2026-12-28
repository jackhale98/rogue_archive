// @vitest-environment jsdom
import '../../testing/dom.ts';
import type { GameAdapter, TouchControlLayout } from '@rogue-archive/game-api';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionDock, ThumbPad } from './TouchControls.tsx';

type Pad = NonNullable<TouchControlLayout['directionPad']>;
const padOf = (prefix: string): Pad =>
  Object.fromEntries(
    ['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se', 'center'].map((slot) => [slot, `${prefix}-${slot}`]),
  ) as unknown as Pad;
const MAP = padOf('move');
const MENU = padOf('menu');
/** Where the pad (200 by 200, at the top left) is touched. */
const NORTH = { clientX: 100, clientY: 20 };
const EAST = { clientX: 180, clientY: 100 };
const CENTER = { clientX: 100, clientY: 100 };

let container: HTMLElement;
let root: Root;
let sent: string[];
let adapter: GameAdapter;

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  sent = [];
  adapter = {
    commands: [],
    sendInput: (input: { commandId?: string }) => sent.push(input.commandId ?? ''),
  } as unknown as GameAdapter;
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.querySelectorAll('dialog').forEach((dialog) => dialog.remove());
  vi.useRealTimers();
});

const showPad = (pad: Pad = MAP) => {
  act(() => root.render(<ThumbPad adapter={adapter} pad={pad} hapticsEnabled={false} />));
  const element = container.querySelector<HTMLElement>('.thumb-pad')!;
  element.getBoundingClientRect = () => new DOMRect(0, 0, 200, 200);
  return element;
};
const pointer = (element: Element, type: string, pointerId: number, at = NORTH) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...at });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  act(() => void element.dispatchEvent(event));
};
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
/** What is sent in the next three seconds. */
const later = () => {
  const before = sent.length;
  wait(3000);
  return sent.slice(before);
};

describe('the direction pad', () => {
  it('repeats a direction while it is held, and stops when it is let go', () => {
    const pad = showPad();
    pointer(pad, 'pointerdown', 1);
    expect(sent).toEqual(['move-n']);
    wait(380 + 150 * 2);
    expect(sent).toEqual(['move-n', 'move-n', 'move-n', 'move-n']);
    pointer(pad, 'pointerup', 1);
    expect(later()).toEqual([]);
    expect(pad.dataset.active).toBeUndefined();
  });

  it('stops when two fingers were on it, whichever leaves first', () => {
    for (const order of [
      [1, 2],
      [2, 1],
    ]) {
      const pad = showPad();
      pointer(pad, 'pointerdown', 1);
      wait(1000);
      pointer(pad, 'pointerdown', 2, EAST);
      wait(1000);
      expect(sent.at(-1)).toBe('move-e');
      for (const id of order) pointer(pad, 'pointerup', id);
      expect(later()).toEqual([]);
    }
  });

  it('a new touch ends one whose end was never told', () => {
    const pad = showPad();
    pointer(pad, 'pointerdown', 1);
    wait(1000);
    pointer(pad, 'pointerdown', 2, CENTER);
    pointer(pad, 'pointerup', 2, CENTER);
    expect(sent.at(-1)).toBe('move-center');
    expect(later()).toEqual([]);
  });

  it.each([
    ['the browser takes the touch away', (pad: Element) => pointer(pad, 'pointercancel', 1)],
    ['the capture is lost', (pad: Element) => pointer(pad, 'lostpointercapture', 1)],
    ['another app comes to the front', () => act(() => void window.dispatchEvent(new Event('blur')))],
    [
      'the page is hidden',
      () => act(() => void document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))),
    ],
    [
      'the last finger leaves the screen and the pad does not hear of it',
      () => {
        const event = new Event('touchend', { bubbles: true });
        Object.defineProperty(event, 'touches', { value: [] });
        act(() => void document.body.dispatchEvent(event));
      },
    ],
    [
      'a dialog opens over it',
      () => {
        const dialog = document.createElement('dialog');
        dialog.setAttribute('open', '');
        document.body.append(dialog);
      },
    ],
  ])('stops when %s', (_, happens) => {
    const pad = showPad();
    pointer(pad, 'pointerdown', 1);
    wait(1000);
    happens(pad);
    expect(later()).toEqual([]);
    // The finger may still be down: moving it starts nothing.
    pointer(pad, 'pointermove', 1, EAST);
    expect(later()).toEqual([]);
  });

  it('a direction held into another screen of the game stops there', () => {
    const pad = showPad(MENU);
    pointer(pad, 'pointerdown', 1);
    wait(1000);
    expect(new Set(sent)).toEqual(new Set(['menu-n']));
    showPad(MAP);
    expect(later()).toEqual([]);
    // The same commands in a new layout (its buttons changed): walking goes on.
    pointer(pad, 'pointerup', 1);
    pointer(pad, 'pointerdown', 2);
    wait(500);
    showPad({ ...MAP });
    expect(later().length).toBeGreaterThan(10);
    pointer(pad, 'pointerup', 2);
    expect(later()).toEqual([]);
  });
});

describe('the dock', () => {
  it('two thumbs in turn: no tap is lost and no long press is left behind', () => {
    act(() =>
      root.render(
        <ActionDock
          adapter={adapter}
          actions={[{ command: 'pack', alternates: ['equipment'] }, 'rest']}
          context="map"
          hapticsEnabled={false}
          onShellCommand={() => false}
          orientation="vertical"
        />,
      ),
    );
    const [pack, rest] = [...container.querySelectorAll('.dock-button')];
    pointer(pack!, 'pointerdown', 1);
    pointer(rest!, 'pointerdown', 2);
    pointer(pack!, 'pointerup', 1);
    pointer(rest!, 'pointerup', 2);
    expect(sent).toEqual(['pack', 'rest']);
    wait(1000);
    expect(container.querySelector('.action-fan')).toBeNull();
  });
});
