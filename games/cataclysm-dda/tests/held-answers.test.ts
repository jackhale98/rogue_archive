import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HeldAnswers } from '../adapter/held-answers.ts';
import type { CddaUi } from '../adapter/ui.ts';

const list = (id: number) => ({ context: 'UILIST', screen: { id } }) as unknown as CddaUi;

describe('Cataclysm: DDA answers', () => {
  /** What the game waits for; null while it redraws. */
  let now: CddaUi | null;
  let taken: string[];
  let answers: HeldAnswers;
  /** The game reads one answer per wait. */
  const say = (text: string) => () => {
    taken.push(text);
    now = null;
    return true;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    taken = [];
    now = list(1);
    answers = new HeldAnswers(() => (now ? JSON.stringify(now) : ''));
  });
  afterEach(() => vi.useRealTimers());

  it('go to the game at once while it waits', () => {
    answers.give(list(1), say('a'));
    expect(taken).toEqual(['a']);
  });

  it('given while it redraws, go at its next waits, in order', () => {
    now = null;
    answers.give(list(1), say('a'));
    answers.give(list(1), say('b'));
    expect(taken).toEqual([]);
    now = list(1);
    answers.deliver();
    expect(taken).toEqual(['a']);
    now = list(1);
    answers.deliver();
    expect(taken).toEqual(['a', 'b']);
  });

  it('are dropped when another screen has opened', () => {
    now = null;
    answers.give(list(1), say('a'));
    now = list(2);
    answers.deliver();
    expect(taken).toEqual([]);
    answers.give(list(2), say('b'));
    expect(taken).toEqual(['b']);
  });

  it('are dropped when the game took too long, or does not want them', () => {
    now = null;
    answers.give(list(1), say('late'));
    vi.advanceTimersByTime(2500);
    now = list(1);
    answers.deliver();
    expect(taken).toEqual([]);
    answers.give(list(1), () => false);
    answers.give(list(1), say('b'));
    expect(taken).toEqual(['b']);
  });
});
