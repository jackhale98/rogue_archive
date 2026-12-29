import { expect, test, type Page } from '@playwright/test';
import { ANGBAND_COMMANDS } from '../games/angband/adapter/input.ts';
import { BROGUE_COMMANDS } from '../games/brogue-ce/adapter/input.ts';
import { CDDA_COMMANDS } from '../games/cataclysm-dda/adapter/input.ts';
import { NETHACK_COMMANDS } from '../games/nethack/adapter/input.ts';
import { SIL_COMMANDS } from '../games/sil-q/adapter/input.ts';
import { TABLE as NLARN_COMMANDS } from '../games/nlarn/adapter/input.ts';
import { TABLE as UMORIA_COMMANDS } from '../games/umoria/adapter/input.ts';
import * as angband from './angband-helpers.ts';
import { backToMap, openCataclysm, playNow } from './cataclysm-dda-helpers.ts';
import { gameContext, openBrogue, screenText, waitInGame } from './helpers.ts';
import { contextOf, dockOf, playWithButtons, sendKeys, type Report, type Tester } from './late-game.ts';
import { nethack } from './nethack-helpers.ts';
import * as nlarn from './nlarn-helpers.ts';
import * as sil from './sil-q-helpers.ts';
import * as umoria from './umoria-helpers.ts';

/**
 * The buttons late in a game, where no short test game gets: each game's own
 * debug mode takes a strong character there, the buttons for that situation
 * are checked, and then a tester plays on with only what the page offers.
 * docs/contributing/late-game-testing.md says how, also for the games whose
 * debug mode is not in the builds we ship.
 */

// The NetHack test changes the worker's script on its way to the page.
test.use({ serviceWorkers: 'block', actionTimeout: 10_000 });
test.describe.configure({ mode: 'parallel', timeout: 120_000 });

const PLAY_MS = 10_000;

const commandsBut = (list: readonly { id: string }[], not: RegExp) =>
  list.map(({ id }) => id).filter((id) => !not.test(id));

async function play(page: Page, tester: Omit<Tester, 'ms' | 'seed'>): Promise<Report> {
  const report = await playWithButtons(page, { ...tester, ms: PLAY_MS, seed: 7 });
  expect(report.errors, 'errors on the page').toEqual([]);
  // (Dead, the game is back at its start screen, which has other buttons.)
  expect(
    report.stuck.filter(({ context }) => context !== 'start' && context !== 'title'),
    'places where nothing offered did anything',
  ).toEqual([]);
  expect(report.steps, 'presses').toBeGreaterThan(20);
  return report;
}

/** Presses the keys until the game waits on the map. */
async function toMap(page: Page, ...keys: string[]): Promise<void> {
  for (let i = 0; i < 60 && (await contextOf(page)) !== 'map'; i++)
    await sendKeys(page, keys[i % keys.length]!);
  expect(await contextOf(page)).toBe('map');
}

test('Angband: a mage at 2000 feet', async ({ page }) => {
  await angband.createByTaps(page, 'Late', 'High-Elf', 'Mage');
  const clear = () => toMap(page, 'Escape');
  const debug = async (...keys: string[]) => {
    await sendKeys(page, '^A', ...keys);
    await clear();
  };
  // The first use asks whether you are sure; then: advance to level 50, know everything.
  await debug('A', 'Escape', 'Escape', 'y');
  await debug('A');
  await debug('l');
  await debug('a');
  for (let i = 0; i < 6; i++) {
    await sendKeys(page, 'G', 'Enter', 'Enter');
    await clear();
  }
  await sendKeys(page, '^A', 'j', 'Backspace', '4', '0', 'Enter', 'y');
  await clear();
  expect(await angband.screenText(page)).toContain("2000' (L40)");
  expect(await dockOf(page)).toEqual(
    expect.arrayContaining([expect.stringMatching(/^Cast/), expect.stringMatching(/^Pack/)]),
  );
  await play(page, {
    commands: commandsBut(
      ANGBAND_COMMANDS,
      /save|quit|retire|suicide|new-game|pad|walk|move|north|south|east|west/,
    ),
    avoid: 'retire|quit|start over|new game|new character',
    answers: [['Die\\? ', 'n']],
    care: { every: 40, keys: ['Escape', 'Escape', '^A', 'a'] },
  });
});

test("Sil-Q: Morgoth's throne room", async ({ page }) => {
  await sil.openSil(page);
  await sil.createByTaps(page, 'Late');
  const clear = () => toMap(page, 'Escape');
  await sendKeys(page, '^A', ' ', ' ', 'y', ...'Gondolin', 'Enter');
  await clear();
  await sendKeys(page, '^A', 'e');
  for (let i = 0; i < 16 && (await contextOf(page)) === 'text'; i++)
    await sendKeys(page, 'Backspace', 'Backspace', 'Backspace', '9', 'Enter');
  await clear();
  await sendKeys(page, '^A', 'j', 'Backspace', 'Backspace', '2', '0', 'Enter');
  await clear();
  expect(await sil.screenText(page)).toContain('1000 ft');
  // Down here the way on is up.
  expect((await dockOf(page)).some((name) => /^Down/.test(name))).toBe(false);
  await play(page, {
    commands: commandsBut(SIL_COMMANDS, /save|quit|retire|suicide|new-game|^move/),
    avoid: 'quit|suicide|abandon|new character',
    answers: [['Die\\? ', 'n']],
    care: { every: 25, keys: ['Escape', 'Escape', '^A', 'a'] },
  });
});

test('Brogue: depth 26 with the Amulet of Yendor', async ({ page }) => {
  await openBrogue(page);
  const dialog = page.locator('dialog.game-sheet[open]');
  const answer = (name: RegExp) => dialog.getByRole('button', { name }).first().tap();
  const title = page.locator('.brogue-title');
  await title.getByRole('button', { name: 'Change mode' }).tap();
  await answer(/^Wizard/);
  await expect(dialog).toHaveCount(0);
  await title.getByRole('button', { name: 'New game', exact: true }).tap();
  await waitInGame(page);
  const depth = async () => Number(/Depth:\s*(\d+)/.exec(await screenText(page))?.[1] ?? 0);
  const settle = async () => {
    for (let i = 0; i < 25 && (await gameContext(page)) !== 'map'; i++) {
      await page.keyboard.press(i % 3 === 2 ? 'Escape' : 'Space');
      await page.waitForTimeout(80);
    }
  };
  for (let last = 0, i = 0; i < 90 && (await depth()) < 26; i++) {
    await settle();
    await page.keyboard.press('Shift+>');
    await page.waitForTimeout(350);
    await settle();
    // Travelling stops when a monster comes into view; "explore" fights it.
    if ((await depth()) === last) await page.keyboard.press('x');
    last = await depth();
  }
  expect(await depth()).toBe(26);
  await page.keyboard.press('Shift+C');
  await answer(/item/i);
  await answer(/amulet/i);
  await answer(/./);
  await settle();
  // With the Amulet the way on is up.
  await expect.poll(async () => (await dockOf(page)).some((name) => /^(Stairs|Go) ↑/.test(name))).toBe(true);
  await play(page, {
    commands: commandsBut(BROGUE_COMMANDS, /save|quit|new|seed|travel-stairs/i),
    avoid: 'save|quit|abandon',
  });
});

test.describe('NetHack', () => {
  const places = [
    {
      name: 'the Valley of the Dead',
      role: 'Priest',
      level: 'valley',
      status: /Dlvl:(2[6-9]|3\d) /,
      wishes: [],
    },
    {
      name: 'the Astral Plane',
      role: 'Samurai',
      level: 'astral',
      status: /Astral Plane/,
      wishes: ['Amulet of Yendor'],
    },
  ];
  for (const { name, role, level, status, wishes } of places)
    test(name, async ({ page }) => {
      // The game's debug mode, for this test only: no build of ours has a way into it.
      let debugMode = false;
      await page.route(/assets\/worker-.*\.js$/, async (route) => {
        const response = await route.fetch();
        const script = await response.text();
        const body = script
          .replace(
            '!perm_invent,color',
            `!perm_invent,color,playmode:debug,role:${role},race:human,!legacy,!tutorial`,
          )
          .replace(
            /\/\^MAXPLAYERS=\.\*\$\/m,(``|""|'')/,
            '/^(MAXPLAYERS|WIZARDS)=.*$/gm,(line)=>line[0]==="W"?"WIZARDS=*":""',
          );
        debugMode ||= script.includes('!perm_invent,color') && body.includes('WIZARDS=*');
        await route.fulfill({ response, body });
      });
      const context = () => contextOf(page);
      const command = (id: string) =>
        page.evaluate(
          (commandId) =>
            (
              window as unknown as { __rogueArchive: { adapter: { sendInput(input: unknown): void } } }
            ).__rogueArchive.adapter.sendInput({ type: 'command', commandId }),
          id,
        );
      const settle = async () => {
        for (let i = 0; i < 80 && (await context()) !== 'map'; i++) {
          const now = await context();
          await sendKeys(
            page,
            now === 'yn' ? 'y' : /menu|item|getlin|direction|position/.test(now ?? '') ? 'Escape' : 'Enter',
          );
        }
        expect(await context()).toBe('map');
      };
      const answer = async (key: string, text: string) => {
        await sendKeys(page, key);
        await expect.poll(context).toBe('getlin');
        await command(`text:${text}`);
        await page.waitForTimeout(60);
        if ((await context()) === 'getlin') await sendKeys(page, 'Enter');
        await settle();
      };

      await page.goto('?debug=1#/play/nethack');
      await page.locator('.ra-start').getByLabel('New character').fill('wizard');
      await page.locator('.ra-start').getByRole('button', { name: 'Start' }).click();
      await expect.poll(context, { timeout: 60_000 }).not.toBeNull();
      for (let i = 0; i < 60 && (await context()) !== 'map'; i++) {
        const now = await nethack(page);
        await sendKeys(page, now?.context === 'menu' && now.menu?.how === 1 ? 'y' : 'Enter');
        await page.waitForTimeout(80);
      }
      expect(debugMode, "the worker's options were found and changed").toBe(true);
      for (const wish of [
        'blessed greased +4 gray dragon scale mail',
        'wand of create monster',
        'blessed amulet of life saving',
        ...wishes,
      ])
        await answer('^W', wish);
      await answer('^V', level);
      await page.waitForTimeout(300);
      await settle();

      expect((await nethack(page))!.text).toMatch(status);

      // No god hears a prayer in Gehennom, nor in the endgame.
      await play(page, {
        commands: commandsBut(
          NETHACK_COMMANDS,
          /save|quit|explore-mode|shell|suspend|^(move|n|s|e|w|north|south)-?/,
        ),
        avoid: 'save|quit|die\\?',
        answers: [['Die\\?', 'n']],
      }).then(({ situations }) => {
        const map = situations.filter((met) => met.context === 'map' && !met.sheet);
        expect(map.length).toBeGreaterThan(1);
        if (level === 'valley')
          expect(map.flatMap(({ dock }) => dock).filter((name) => /^Pray/.test(name))).toEqual([]);
      });
    });
});

test.describe('Cataclysm', () => {
  const debugMenu = async (page: Page) => {
    await openCataclysm(page);
    // The debug menu is complete only if it has a key.
    await page.evaluate(() =>
      (
        window as unknown as {
          __rogueArchive: { adapter: { importSaves(files: unknown[]): Promise<void> } };
        }
      ).__rogueArchive.adapter.importSaves([
        {
          path: 'config/keybindings.json',
          modifiedAt: Date.now(),
          bytes: new TextEncoder().encode(
            JSON.stringify([
              {
                type: 'keybinding',
                id: 'debug',
                category: 'DEFAULTMODE',
                bindings: [{ input_method: 'keyboard_any', key: 'F9' }],
              },
            ]),
          ),
        },
      ]),
    );
    await page.reload();
    await openCataclysm(page);
    await playNow(page);
    await page.keyboard.press('F9');
    await page.waitForTimeout(500);
  };
  const press = async (page: Page, ...keys: string[]) => {
    for (const key of keys) {
      await page.keyboard.press(key);
      await page.waitForTimeout(350);
    }
  };
  const tester = {
    commands: commandsBut(
      CDDA_COMMANDS,
      /save|quit|suicide|LEFT|RIGHT|UP|DOWN|TAB|PAGE|debug|main_menu|options/i,
    ),
    avoid: 'save|quit|suicide|main menu',
  };

  test('bleeding', async ({ page }) => {
    await debugMenu(page);
    // Player… → Bleed self → Torso
    await press(page, 'p', 'b', 'q');
    await page.keyboard.type('30', { delay: 60 });
    await press(page, 'Enter');
    await backToMap(page);
    await expect.poll(() => dockOf(page)).toContainEqual(expect.stringMatching(/^Treat wound/));
    // What can be done with the things carried: only the rows, no button for
    // every action an item of the game could have.
    await page.keyboard.press('%');
    const sheet = page.locator('dialog.game-sheet[open]');
    await expect(sheet).toContainText('Execute which action?');
    // (Find is for lists of more than twelve; how much there is to do depends on
    // what the survivor, who is a different one each time, happens to carry.)
    const rows = await sheet.getByRole('listitem').count();
    expect(rows).toBeGreaterThan(0);
    await expect(sheet.locator('.game-sheet__actions button')).toHaveText(
      rows > 12 ? [/^Back/, /^Find/] : [/^Back/],
    );
    await backToMap(page);
    await play(page, tester);
  });

  test('a horde of zombie soldiers', async ({ page }) => {
    await debugMenu(page);
    // Spawning… → Spawn monster
    await press(page, 's', 'm', '/');
    await page.keyboard.type('zombie soldier', { delay: 40 });
    await press(page, 'Enter', 'i', 'i', 'Enter', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'Enter');
    await backToMap(page);
    await expect.poll(() => dockOf(page)).toContainEqual(expect.stringMatching(/^Run/));
    await play(page, tester);
  });
});

test.describe('Umoria', () => {
  const tester = {
    commands: commandsBut(
      UMORIA_COMMANDS,
      /quit|save|wizard|^(stay|no-pickup|up|down|name|version|licence|escape|enter|space|recall)$/,
    ),
    avoid: 'quit|write|give up',
    // Everything cured.
    care: { every: 30, keys: ['Escape', 'Escape', '^A'] },
  };
  const tapDock = (page: Page, name: RegExp) =>
    page.getByRole('group', { name: 'Actions' }).getByRole('button', { name }).first().tap();

  /** Company, until something stands beside the character. */
  const meet = async (page: Page) => {
    for (let i = 0; i < 12 && !(await dockOf(page)).some((name) => /^Attack/.test(name)); i++) {
      await sendKeys(page, '^U');
      await toMap(page, 'Escape');
    }
    expect(await dockOf(page)).toContainEqual(expect.stringMatching(/^Attack/));
  };

  const places = [
    {
      name: 'a mage at 2500 feet, where the Balrog is',
      race: 'Half-Elf',
      role: 'Mage',
      // Phase Door, Word-of-Recall, Cure Critical Wounds, Healing, Haste Self, wands of Teleport Away
      // and Fire Bolts, a staff of Teleportation, the other three books (src/data_treasure.cpp).
      carries: [185, 220, 241, 242, 249, 285, 272, 298, 319, 320, 321],
      depth: 50,
      offered: [/^(Cast|Magic|Fire|Frost|Acid|Lightning|Stinking)/, /Phase Door|Teleport/],
    },
    {
      name: 'a priest at 1500 feet',
      race: 'Human',
      role: 'Priest',
      // Phase Door, Word-of-Recall, two of Cure Serious Wounds, a wand of Lightning Bolts, the other books.
      carries: [185, 220, 240, 240, 270, 323, 324, 325],
      depth: 30,
      offered: [/^Pray/, /Phase Door|Teleport|Portal/],
    },
  ];
  for (const { name, race, role, carries, depth, offered } of places)
    test(name, async ({ page }) => {
      await umoria.createByTaps(page, 'Late', { race, class: role, seed: 5 });
      await umoria.carry(page, ...carries);
      await umoria.wizard(page, { experience: 28, hp: 30_000, mana: 500 });
      await tapDock(page, /^Light/);
      await toMap(page, 'Escape');
      const learns = async () => (await umoria.umoria(page))!.ask!.status!.is.includes('study');
      for (let i = 0; i < 40 && (await learns()); i++) {
        await sendKeys(page, 'G', 'a', 'Escape');
        await toMap(page, 'Escape');
      }
      const { ask } = await umoria.wizard(page, { depth });
      expect(ask!.scene!.books.flatMap(({ spells }) => spells).length).toBeGreaterThan(12);
      await meet(page);
      const dock = await dockOf(page);
      for (const wanted of offered) expect(dock).toContainEqual(expect.stringMatching(wanted));
      await page.screenshot({ path: test.info().outputPath('deep.png') });
      await play(page, tester);
    });
});

test.describe('NLarn', () => {
  const tester = {
    commands: commandsBut(
      NLARN_COMMANDS,
      /quit|save|wizard|settings|^(stay|version|redraw|escape|enter|help|taxes|account)$/,
    ),
    avoid: 'quit|give up|settings',
    // Who has the wizard's help is asked: no, not yet.
    answers: [['Really die', 'n']] as [string, string][],
    // Everything cured.
    care: { every: 30, keys: ['Escape', 'Escape', '&'] },
  };
  const places = [
    {
      name: 'a mage among the dragons of the volcano',
      build: 'Smart',
      level: 20,
      buys: ['SP_MLE', 'SP_HEL', 'SP_PRO', 'SP_SLE', 'ST_TELEPORT'],
      map: 12,
      meets: [['platinum dragon', 3]],
      offered: [/^Magic missile/, /^Teleport/, /^(Up|To stairs)/],
    },
    {
      name: 'an archer at the bottom of the caverns',
      build: 'Strong',
      level: 12,
      buys: ['WT_BOW', 'AMT_ARROW', 'ST_TELEPORT', 'WT_SPEAR'],
      map: 10,
      meets: [
        ['rothe', 1],
        ['troll', 4],
      ],
      offered: [/^Attack/, /^Fire/, /^Throw spear/],
    },
  ] as const;
  for (const { name, build, level, buys, map, meets, offered } of places)
    test(name, async ({ page }) => {
      await nlarn.createByTaps(page, 'Late', { build, seed: 1 });
      await nlarn.wizard(page, { gold: 20 });
      await nlarn.buy(page, ...buys);
      for (const what of buys)
        if (what.startsWith('SP_')) await nlarn.use(page, 'read', what);
        else if (/^(WT_BOW|AMT)/.test(what)) await nlarn.use(page, 'equip', what);
      await nlarn.wizard(page, { level, map });
      for (const [monster, steps] of meets) await nlarn.meet(page, monster, steps);
      const dock = await dockOf(page);
      for (const wanted of offered) expect(dock).toContainEqual(expect.stringMatching(wanted));
      await page.screenshot({ path: test.info().outputPath('deep.png') });
      await play(page, tester);
    });
});
