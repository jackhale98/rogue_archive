// @vitest-environment jsdom
import '../testing/dom.ts';
import type { ArchiveStore } from '@rogue-archive/game-storage';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SettingsProvider, useSettings, type PlatformSettings } from './settings.tsx';
import { getStore } from './store.ts';

vi.mock('./store.ts', () => ({ getStore: vi.fn() }));

let root: Root;
let shown: ReturnType<typeof useSettings>;
/** Answers the question for the stored settings. */
let stored: (settings: Partial<PlatformSettings>) => void;
const setSetting = vi.fn();

function Probe() {
  const value = useSettings();
  useEffect(() => {
    shown = value;
  }, [value]);
  return null;
}

beforeEach(() => {
  localStorage.clear();
  setSetting.mockClear();
  delete document.documentElement.dataset.theme;
  const answer = new Promise<Partial<PlatformSettings>>((resolve) => (stored = resolve));
  vi.mocked(getStore).mockResolvedValue({ getSettings: () => answer, setSetting } as unknown as ArchiveStore);
  root = createRoot(document.createElement('div'));
  act(() =>
    root.render(
      <SettingsProvider>
        <Probe />
      </SettingsProvider>,
    ),
  );
});
afterEach(() => act(() => root.unmount()));

it('shows the stored settings and keeps the copies the first paint reads', async () => {
  await act(async () => stored({ theme: 'light', textSize: 'large' }));
  expect(shown.settings).toMatchObject({ theme: 'light', textSize: 'large', haptics: 'off' });
  expect(localStorage.getItem('rogue-archive:theme')).toBe('light');
  expect(localStorage.getItem('rogue-archive:text-size')).toBe('large');
});

it('keeps what is chosen before the stored settings have arrived', async () => {
  await act(async () => shown.update('theme', 'dark'));
  expect(localStorage.getItem('rogue-archive:theme')).toBe('dark');
  // Not known yet, so the copy from the last visit stays.
  expect(localStorage.getItem('rogue-archive:text-size')).toBeNull();

  await act(async () => stored({ theme: 'light', textSize: 'large' }));
  expect(shown.settings).toMatchObject({ theme: 'dark', textSize: 'large' });
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(localStorage.getItem('rogue-archive:theme')).toBe('dark');
  expect(setSetting).toHaveBeenCalledWith('platform', 'theme', 'dark');
});
