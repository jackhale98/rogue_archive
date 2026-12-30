// @vitest-environment jsdom
import '../testing/dom.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const IPHONE = { vendor: 'Apple Computer, Inc.', maxTouchPoints: 5, userAgent: 'Mozilla/5.0 (iPhone)' };
const MAC = { vendor: 'Apple Computer, Inc.', maxTouchPoints: 0, userAgent: 'Mozilla/5.0 (Macintosh)' };
const ANDROID = {
  vendor: '',
  maxTouchPoints: 5,
  userAgent: 'Mozilla/5.0 (Android 16; Mobile) Firefox/140.0',
};
const PC = { vendor: 'Google Inc.', maxTouchPoints: 0, userAgent: 'Mozilla/5.0 (Windows NT 10.0)' };

let root: Root;
let container: HTMLElement;
let standalone = false;

function device(properties: Record<string, unknown>) {
  for (const [key, value] of Object.entries(properties))
    Object.defineProperty(navigator, key, { configurable: true, get: () => value });
}

/** The notice as a freshly loaded page shows it: what it remembers is in localStorage. */
async function load() {
  vi.resetModules();
  const install = await import('./install.ts');
  const { InstallNotice } = await import('../features/install/InstallNotice.tsx');
  install.watchInstallPrompt();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<InstallNotice />));
  return install;
}
const unload = () => {
  act(() => root.unmount());
  container.remove();
};
const click = async (name: string) => {
  const button = [...document.querySelectorAll('button')].find(({ textContent }) => textContent === name)!;
  await act(async () => button.click());
};
const text = () => container.textContent;

beforeEach(() => {
  localStorage.clear();
  standalone = false;
  window.matchMedia = ((query: string) => ({
    matches: standalone && query.includes('standalone'),
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  vi.useRealTimers();
  unload();
});

describe('the notice to add the site to the Home Screen', () => {
  it('shows the steps on an iPhone, and that saves made in the browser stay there', async () => {
    device(IPHONE);
    await load();
    expect(text()).toContain('Add this site to your Home Screen');
    await click('Show me how');
    expect(container.querySelector('dialog')!.textContent).toContain('Open as Web App');
    expect(container.querySelector('dialog')!.textContent).toContain('Export saves');
    // Told how: that is an answer.
    await click('Done');
    expect(text()).toBe('');
  });

  it('is not shown on a computer, nor in the app itself', async () => {
    for (const properties of [MAC, PC]) {
      device(properties);
      await load();
      expect(text()).toBe('');
      unload();
    }
    device(IPHONE);
    standalone = true;
    const { installWay } = await load();
    expect(text()).toBe('');
    expect(installWay()).toBeNull();
  });

  it('stays closed for 30 days', async () => {
    device(IPHONE);
    await load();
    await click('Not now');
    expect(text()).toBe('');
    unload();
    const closed = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(closed + 29 * 24 * 60 * 60 * 1000);
    await load();
    expect(text()).toBe('');
    unload();
    vi.setSystemTime(closed + 31 * 24 * 60 * 60 * 1000);
    await load();
    expect(text()).toContain('Add this site');
  });

  it("opens the browser's own dialog where there is one", async () => {
    device(ANDROID);
    const install = await load();
    // Without the event: the browser's menu has it.
    expect(text()).toContain('Show me how');
    const offer = (outcome: string) => {
      const prompt = vi.fn(() => Promise.resolve());
      const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
        prompt,
        userChoice: Promise.resolve({ outcome }),
      });
      act(() => void window.dispatchEvent(event));
      expect(event.defaultPrevented).toBe(true);
      return prompt;
    };
    const prompt = offer('accepted');
    await click('Install');
    expect(prompt).toHaveBeenCalledOnce();
    expect(text()).toBe('');
    expect(install.installWay()).toBeNull();
  });

  it('waits for the event of a browser that has one', async () => {
    device(ANDROID);
    Object.defineProperty(window, 'onbeforeinstallprompt', { configurable: true, value: null });
    try {
      await load();
      expect(text()).toBe('');
    } finally {
      Reflect.deleteProperty(window, 'onbeforeinstallprompt');
    }
  });
});
