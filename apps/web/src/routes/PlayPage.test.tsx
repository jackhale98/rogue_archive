// @vitest-environment jsdom
// The shell's side of the game contract, played with a game that has no engine.
import '../testing/dom.ts';
import { readFileSync } from 'node:fs';
import { decodeSaveArchive, encodeSaveArchive } from '@rogue-archive/game-storage';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAdapter } from '../testing/fake-adapter.ts';
import { AdapterLoadError, loadAdapterModule } from '../app/adapters.ts';
import { PlayPage } from './PlayPage.tsx';

vi.mock('../app/adapters.ts', async (original) => ({
  ...(await original<object>()),
  loadAdapterModule: vi.fn(),
}));
vi.mock('../features/game-shell/runtime.ts', async (original) => ({
  ...(await original<object>()),
  loadRuntime: () =>
    Promise.resolve({ baseUrl: 'http://localhost/r/', manifest: { buildId: 'b'.repeat(16), files: [] } }),
}));

const GAME = 'rogue';
let adapter: FakeAdapter;
let container: HTMLElement;
let root: Root;
/** The file last given to the player. */
let exported: Blob | null;

const flush = () => act(() => new Promise((resolve) => setTimeout(resolve, 15)));

beforeEach(async () => {
  sessionStorage.clear();
  window.history.replaceState(null, '', `#/games/${GAME}`);
  await flush();
  window.location.hash = `/play/${GAME}`;
  await flush();
  adapter = new FakeAdapter();
  vi.mocked(loadAdapterModule).mockResolvedValue({ createAdapter: () => adapter });
  exported = null;
  URL.createObjectURL = (blob) => {
    exported = blob as Blob;
    return 'blob:x';
  };
  URL.revokeObjectURL = () => undefined;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  container = document.createElement('div');
  document.body.append(container);
});
afterEach(async () => {
  act(() => root.unmount());
  await flush();
  container.remove();
  vi.restoreAllMocks();
});

async function open() {
  root = createRoot(container);
  act(() => root.render(<PlayPage gameId={GAME} />));
  // Running, or asking something first.
  for (let i = 0; i < 150 && !button('Menu') && !button('Continue') && !button('Reload'); i++) await flush();
}
const text = () => container.textContent ?? '';
/** Waits for text on the page (hashing and other real work takes its time on a busy machine). */
async function shows(expected: string) {
  for (let i = 0; i < 150 && !text().includes(expected); i++) await flush();
  expect(text()).toContain(expected);
}
const button = (name: string, within: ParentNode = container) =>
  [...within.querySelectorAll<HTMLElement>('button, a')].find(
    (element) => (element.getAttribute('aria-label') ?? element.textContent)?.trim() === name,
  );
async function click(name: string, within?: ParentNode) {
  for (let i = 0; i < 150 && !button(name, within); i++) await flush();
  const target = button(name, within);
  if (!target) throw new Error(`No button "${name}" in: ${text().slice(0, 400)}`);
  act(() => target.click());
  await flush();
}
const openDialog = () => container.querySelector('dialog[open]');
async function back() {
  // (Going back takes as long as it takes on a busy machine.)
  const gone = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
  window.history.back();
  await gone;
  await flush();
}
const hash = () => window.location.hash;

describe('leaving', () => {
  it('Back asks before leaving a game in progress, and does what the player chooses', async () => {
    await open();
    adapter.inProgress = true;
    await back();
    expect(hash()).toBe(`#/play/${GAME}`);
    expect(openDialog()?.textContent).toContain('Save first?');
    // Back again closes the question.
    await back();
    expect(openDialog()).toBeNull();
    expect(hash()).toBe(`#/play/${GAME}`);
    await back();
    await click('Save and leave');
    expect(adapter.calls).toContain('exit save');
    expect(hash()).toBe(`#/games/${GAME}`);
  });

  it('Back leaves at once when nothing is in progress', async () => {
    await open();
    await back();
    expect(hash()).toBe(`#/games/${GAME}`);
  });

  it('Back closes what is open over the game first: the menu, then its own screen', async () => {
    await open();
    adapter.inProgress = true;
    act(() =>
      adapter.show({
        id: 's1',
        title: 'Inventory',
        items: [{ id: 'a', key: 'a', label: 'a mace' }],
        cancel: 'Close',
      }),
    );
    await flush();
    expect(openDialog()?.textContent).toContain('a mace');
    await back();
    expect(adapter.inputs.at(-1)).toEqual({ type: 'sheet', sheetId: 's1', answer: { type: 'cancel' } });
    expect(hash()).toBe(`#/play/${GAME}`);
    act(() => adapter.show(null));
    await click('Menu');
    expect(container.querySelector('.shell-menu')?.hasAttribute('open')).toBe(true);
    await back();
    expect(container.querySelector('.shell-menu')?.hasAttribute('open')).toBe(false);
    expect(hash()).toBe(`#/play/${GAME}`);
  });
});

describe('after an interruption', () => {
  const marker = (state: string) =>
    sessionStorage.setItem('rogue-archive:session', JSON.stringify({ gameId: GAME, state }));

  it('asks before starting again after a crash, so that it cannot loop', async () => {
    marker('visible');
    await open();
    await shows('ended unexpectedly');
    expect(adapter.calls).toEqual([]);
    await click('Continue');
    expect(adapter.calls).toEqual(['initialize', 'start']);
  });

  it('offers the display that needs less memory, and starts with it', async () => {
    marker('visible');
    await open();
    await click('Continue with less memory (Display: Text)');
    await shows('Menu');
    expect(adapter.startedWith).toEqual({ display: 'text' });
  });

  it('starts at once after a normal reload, or in the background', async () => {
    marker('closed');
    await open();
    expect(adapter.calls).toEqual(['initialize', 'start']);
    act(() => root.unmount());
    await flush();
    adapter = new FakeAdapter();
    marker('hidden');
    await open();
    expect(adapter.calls).toEqual(['initialize', 'start']);
  });

  it('keeps the note while playing and clears it when the player leaves', async () => {
    await open();
    expect(sessionStorage.getItem('rogue-archive:session')).toContain('"visible"');
    await click('Back to library');
    act(() => root.unmount());
    expect(sessionStorage.getItem('rogue-archive:session')).toBeNull();
  });
});

describe('when it does not work', () => {
  it('offers Reload when the site was updated under an open page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(loadAdapterModule).mockRejectedValue(new AdapterLoadError('gone'));
    await open();
    await shows('The site was updated');
    expect(button('Reload')).toBeDefined();
    expect(button('Try again')).toBeUndefined();
  });

  it('hands over the saves of a game that crashed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await open();
    adapter.saves.set('hero.save', { path: 'hero.save', bytes: new Uint8Array([1, 2]), modifiedAt: 1 });
    act(() => adapter.emit({ type: 'error', error: { kind: 'crash', message: 'Oops' } }));
    await click('Export saves');
    await shows('Exported 1 file: hero.save');
    const archive = await decodeSaveArchive(new Uint8Array(await exported!.arrayBuffer()), GAME);
    expect(archive.files[0]!.path).toBe('hero.save');
  });
});

describe('the keyboard', () => {
  it('sends the game every key but those that work a focused button', async () => {
    await open();
    const press = (key: string) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      act(() => void document.activeElement!.dispatchEvent(event));
    };
    // (Where the browser puts the focus for a moment when the message log closes.)
    button('Message log')!.focus();
    for (const key of ['Enter', ' ', 'Tab', '#']) press(key);
    expect(adapter.inputs.map((input) => input.type === 'key' && input.key)).toEqual(['#']);
    // With a dialog open the keys are the dialog's.
    await click('Menu');
    button('Message log')!.focus();
    press('x');
    expect(adapter.inputs).toHaveLength(1);
  });
});

describe('the menu', () => {
  const save = (path: string, byte: number) => ({ path, bytes: new Uint8Array([byte]), modifiedAt: 1 });
  const version = JSON.parse(readFileSync('games/catalog.json', 'utf8')).games.find(
    (game: { id: string }) => game.id === GAME,
  ).version as string;

  async function choose(files: ReturnType<typeof save>[]) {
    const bytes = await encodeSaveArchive(
      { gameId: GAME, gameVersion: version, sourceRevision: 'x', portBuildId: 'y' },
      files,
    );
    const input = container.querySelector<HTMLInputElement>('input[type=file]')!;
    const file = new File([bytes as Uint8Array<ArrayBuffer>], 'x.roguearchive');
    file.arrayBuffer ??= () => Promise.resolve(bytes.buffer as ArrayBuffer);
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    act(() => void input.dispatchEvent(new Event('change', { bubbles: true })));
    await flush();
  }

  it('says when an export would leave out the game being played', async () => {
    await open();
    adapter.inProgress = true;
    adapter.saves.set('old.save', save('old.save', 1));
    await click('Menu');
    await click('Export saves');
    await shows('would not be in the export');
    expect(exported).toBeNull();
    await click('Export without it');
    await shows('Exported 1 file: old.save');
    expect(exported).not.toBeNull();
  });

  it('asks before an import replaces a save, and says so only when it does', async () => {
    await open();
    adapter.saves.set('world.sav', save('world.sav', 1));
    adapter.saves.set('same.sav', save('same.sav', 7));
    await click('Menu');
    await choose([save('world.sav', 2), save('same.sav', 7), save('new.sav', 3)]);
    await shows('This replaces 1 file you have here: world.sav');
    expect(adapter.calls.some((call) => call.startsWith('import'))).toBe(false);
    await click('Replace and import');
    await shows('Imported 3 files, replacing 1 file.');
    await choose([save('another.sav', 2)]);
    await shows('Your saves here are kept.');
  });

  it('finds commands by name or key, and Enter sends the first', async () => {
    await open();
    await click('Menu');
    const search = container.querySelector<HTMLInputElement>('.command-search')!;
    const type = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, value);
        search.dispatchEvent(new Event('input', { bubbles: true }));
      });
    const listed = () => [...container.querySelectorAll('.command-list span')].map((e) => e.textContent);
    expect(listed()).toEqual(['Inventory', 'Rest a turn']);
    type('turn');
    expect(listed()).toEqual(['Rest a turn']);
    type('i');
    expect(listed()[0]).toBe('Inventory');
    type('zzz');
    await shows('No command matches');
    type('.');
    act(
      () =>
        void search.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        ),
    );
    expect(adapter.inputs.at(-1)).toEqual({ type: 'command', commandId: 'rest' });
  });

  it('shows a setting as the game last changed it', async () => {
    await open();
    await click('Menu');
    const select = container.querySelector<HTMLSelectElement>('.shell-menu select')!;
    const other = [...select.options].find((option) => option.value !== select.value)!.value;
    act(() => adapter.emit({ type: 'setting-changed', key: adapter.settings[0]!.key, value: other }));
    expect(select.value).toBe(other);
  });
});
