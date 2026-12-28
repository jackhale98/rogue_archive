// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { leaveTo, navigate, parseRoute, setNavigationBlocker } from './router.ts';

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('parseRoute', () => {
  it('knows the pages', () => {
    expect(parseRoute('')).toEqual({ name: 'library' });
    expect(parseRoute('#/games/rogue')).toEqual({ name: 'game', id: 'rogue' });
    expect(parseRoute('#/play/rogue')).toEqual({ name: 'play', id: 'rogue' });
    expect(parseRoute('#/nowhere/at/all')).toEqual({ name: 'not-found', path: '/nowhere/at/all' });
  });
  it('does not throw on a malformed address', () => {
    expect(parseRoute('#/games/100%')).toEqual({ name: 'not-found', path: '/games/100%' });
  });
});

describe('leaving a game', () => {
  let release: (() => void) | undefined;
  afterEach(() => release?.());

  it('stays when asked to, and leaves no way back into the finished game', async () => {
    navigate('/');
    await settled();
    navigate('/games/rogue');
    await settled();
    navigate('/play/rogue');
    await settled();
    const stay = vi.fn(() => true);
    release = setNavigationBlocker(stay);
    window.history.back();
    await settled();
    expect(stay).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe('#/play/rogue');
    window.history.back();
    await settled();
    expect(stay).toHaveBeenCalledTimes(2);
    expect(window.location.hash).toBe('#/play/rogue');

    leaveTo('/games/rogue');
    await settled();
    expect(window.location.hash).toBe('#/games/rogue');
    window.history.back();
    await settled();
    expect(window.location.hash).toBe('#/');
  });

  it("takes the game's place when the player came from elsewhere", async () => {
    navigate('/settings');
    await settled();
    navigate('/play/rogue');
    await settled();
    leaveTo('/games/rogue');
    await settled();
    expect(window.location.hash).toBe('#/games/rogue');
    window.history.back();
    await settled();
    expect(window.location.hash).toBe('#/settings');
  });
});
