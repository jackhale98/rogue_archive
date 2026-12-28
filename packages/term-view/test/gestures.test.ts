// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachGestures } from '../src/index.ts';

/** jsdom has no PointerEvent; the gestures read these fields only. */
function pointer(type: string, at: number, x = 50, y = 60): Event {
  const event = new Event(type, { bubbles: true });
  Object.assign(event, { pointerId: 1, pointerType: 'touch', clientX: x, clientY: y });
  Object.defineProperty(event, 'timeStamp', { value: at });
  return event;
}

describe('gestures', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setUp() {
    const element = document.createElement('div');
    const tap = vi.fn();
    const longPress = vi.fn();
    attachGestures(element, { tap, longPress });
    return { element, tap, longPress };
  }

  it('tells a tap from a long press', () => {
    const { element, tap, longPress } = setUp();
    element.dispatchEvent(pointer('pointerdown', 1000));
    vi.advanceTimersByTime(100);
    element.dispatchEvent(pointer('pointerup', 1100));
    expect(tap).toHaveBeenCalledTimes(1);

    element.dispatchEvent(pointer('pointerdown', 2000));
    vi.advanceTimersByTime(700);
    element.dispatchEvent(pointer('pointerup', 2700));
    expect(tap).toHaveBeenCalledTimes(1);
    expect(longPress).toHaveBeenCalledTimes(1);
  });

  it('a long press on a busy page, whose timer never got its turn, is not a tap', () => {
    const { element, tap, longPress } = setUp();
    element.dispatchEvent(pointer('pointerdown', 1000));
    element.dispatchEvent(pointer('pointerup', 1900));
    vi.runAllTimers();
    expect(tap).not.toHaveBeenCalled();
    expect(longPress).toHaveBeenCalledExactlyOnceWith(50, 60);
  });

  it('a drag is neither', () => {
    const { element, tap, longPress } = setUp();
    element.dispatchEvent(pointer('pointerdown', 1000));
    element.dispatchEvent(pointer('pointermove', 1100, 90, 60));
    element.dispatchEvent(pointer('pointerup', 1900, 90, 60));
    vi.runAllTimers();
    expect(tap).not.toHaveBeenCalled();
    expect(longPress).not.toHaveBeenCalled();
  });
});
