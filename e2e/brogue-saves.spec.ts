/**
 * Losing the page must not lose a Brogue game. Brogue's save is a recording that it
 * plays back, so it must only ever be cut at the end of a turn. These tests hide or
 * close the page in the awkward places: a --MORE-- in the middle of a turn, a question
 * whose key Brogue may still take back, and no warning at all.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { gameContext, openBrogue, player, screenText, waitForScreenText, waitInGame } from './helpers.ts';

const FIXTURES = join(import.meta.dirname, '../games/brogue-ce/tests');

interface Saves {
  __rogueArchive: {
    adapter: {
      persist(): Promise<void>;
      setVisible(visible: boolean): void;
      importSaves(files: { path: string; bytes: Uint8Array; modifiedAt: number }[]): Promise<void>;
      exportSaves(): Promise<{ path: string; bytes: Uint8Array }[]>;
    };
  };
}

/** Puts a fixture among the player's saves and loads it from the title screen. */
async function loadFixture(page: Page, file: string): Promise<void> {
  const bytes = [...readFileSync(join(FIXTURES, file))];
  await openBrogue(page);
  await page.evaluate(async (content) => {
    const { adapter } = (window as unknown as Saves).__rogueArchive;
    await adapter.importSaves([
      { path: 'Fixture.broguesave', bytes: new Uint8Array(content), modifiedAt: Date.now() },
    ]);
  }, bytes);
  await loadGame(page, 'Fixture');
}

async function loadGame(page: Page, name: string): Promise<void> {
  await page.keyboard.press('p');
  await page.keyboard.press('l');
  await waitForScreenText(page, name);
  await page.keyboard.press('a');
  await waitInGame(page);
  expect(await screenText(page)).not.toContain('out of sync');
}

/**
 * Turns in the header of the game in progress, as stored in IndexedDB (what a reload
 * finds). Brogue calls it LastGame, or "LastGame 2" when it was itself loaded from LastGame.
 */
function storedTurns(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const open = indexedDB.open('/brogue');
        open.onsuccess = () => {
          const db = open.result;
          const all = db
            .transaction('FILE_DATA')
            .objectStore('FILE_DATA')
            .getAll(IDBKeyRange.bound('/brogue/LastGame', '/brogue/LastGame~')) as IDBRequest<
            { contents: Uint8Array }[]
          >;
          all.onsuccess = () => {
            db.close();
            const turns = all.result.map(({ contents }) =>
              new DataView(contents.buffer, contents.byteOffset).getUint32(24),
            );
            resolve(Math.max(-1, ...turns));
          };
        };
      }),
  );
}

/** What the browser does when the tab goes to the background, and waits for the write to finish. */
async function hidePage(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { adapter } = (window as unknown as Saves).__rogueArchive;
    adapter.setVisible(false);
    await adapter.persist();
  });
}

test('hiding the page at a --MORE-- in the middle of a turn keeps the save loadable', async ({ page }) => {
  await loadFixture(page, 'recordings/before-weak-with-hunger.broguesave');
  // Resting on (and fighting off a rat), hunger interrupts a turn with a message to acknowledge.
  await expect(async () => {
    if ((await gameContext(page)) === 'map')
      await page.keyboard.press((await screenText(page)).includes('(Hunting)') ? 'x' : 'Shift+Z');
    expect(await screenText(page)).toMatch(/weak.with.hunger.*--MORE--/);
  }).toPass({ timeout: 30_000, intervals: [200] });
  await hidePage(page);
  const stored = await storedTurns(page);
  expect(stored).toBeGreaterThan(1900);

  // Hidden and back: the game goes on where it was.
  await page.keyboard.press(' ');
  await expect.poll(() => gameContext(page)).toBe('map');

  // Hidden and gone: the save loads, with the turns up to the message, or one more
  // where the closing page still had the time to write the turn just finished.
  await page.reload();
  await waitForScreenText(page, 'New Game');
  const kept = await storedTurns(page);
  expect([stored, stored + 1]).toContain(kept);
  await loadGame(page, 'LastGame');
  // One turn more. (The turn the message interrupted is played again, and hunger interrupts it again.)
  await page.keyboard.press('s');
  await waitForScreenText(page, 'weak with hunger');
  if (kept === stored) await expect.poll(() => gameContext(page)).toBe('more');
  await expect(async () => {
    if ((await gameContext(page)) === 'more') await page.keyboard.press(' ');
    expect(await gameContext(page)).toBe('map');
  }).toPass();
  await hidePage(page);
  expect(await storedTurns(page)).toBe(kept + 1);
});

test('hiding the page at a question, then answering No, changes nothing', async ({ page }) => {
  await loadFixture(page, 'recordings/beside-flames.broguesave');
  const before = await player(page);
  await page.keyboard.press('l');
  await waitForScreenText(page, 'Venture into flame?');
  await hidePage(page);
  await page.keyboard.press('n');
  await expect.poll(() => gameContext(page)).toBe('map');
  expect(await player(page)).toMatchObject({ x: before.x, y: before.y });
  // Brogue still takes commands and still saves.
  await page.keyboard.press('h');
  await expect.poll(async () => (await player(page)).x).toBe(before.x - 1);
  await hidePage(page);
  await page.reload();
  await waitForScreenText(page, 'New Game');
  await loadGame(page, 'LastGame');
  expect(await player(page)).toMatchObject({ x: before.x - 1, y: before.y });
});

test('a save cut in the middle of a turn by an earlier version loads completely', async ({ page }) => {
  await loadFixture(page, 'damaged/mid-turn.broguesave');
  await waitForScreenText(page, 'You feel weak with hunger');
  // All 2000 turns of it, and one more.
  await page.keyboard.press('s');
  await hidePage(page);
  expect(await storedTurns(page)).toBe(2001);
  // Its new recording is whole again.
  await page.reload();
  await waitForScreenText(page, 'New Game');
  await loadGame(page, 'LastGame');
});

test('a tab that vanishes without warning loses only the last moments', async ({ page }) => {
  await openBrogue(page);
  await page.keyboard.press('n');
  await waitInGame(page);
  for (let i = 0; i < 12; i++) await page.keyboard.press('z');
  await expect.poll(() => storedTurns(page)).toBeGreaterThanOrEqual(10);
  // And once the player pauses, everything.
  await page.keyboard.press('z');
  await expect.poll(() => storedTurns(page)).toBe(13);
});
