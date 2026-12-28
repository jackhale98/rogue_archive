import { expect, test, type Locator, type Page } from '@playwright/test';
import { keepNothingUnsaved, startRogue } from './rogue-helpers.ts';

// The shell's own controls on a phone, upright and sideways, for either hand.
// Rogue stands for every game.
test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 15_000 });

async function onScreen(page: Page, locator: Locator): Promise<void> {
  const box = (await locator.boundingBox())!;
  const { width, height } = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  expect(box.y + box.height).toBeLessThanOrEqual(height);
}

async function setting(page: Page, label: string, value: string): Promise<void> {
  await page.goto('#/settings');
  await page.getByLabel(label).selectOption(value);
  await page.waitForTimeout(200);
}

for (const hand of ['right', 'left'])
  for (const way of ['upright', 'sideways'])
    test(`long-press options stay on the screen (${hand} hand, ${way}, large text)`, async ({ page }) => {
      const { width, height } = page.viewportSize()!;
      if (way === 'sideways') await page.setViewportSize({ width: height, height: Math.min(width, 390) });
      await setting(page, 'Direction pad side', hand);
      await setting(page, 'Text size', 'large');
      await startRogue(page, 'Thumbs');
      // Every button with options, held like a finger would.
      const holders = page.locator('.dock-button').filter({ has: page.locator('.dock-button__more') });
      const count = await holders.count();
      expect(count).toBeGreaterThan(2);
      for (let i = 0; i < count; i++) {
        const box = (await holders.nth(i).boundingBox())!;
        const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
        const pointer = { pointerId: 9, pointerType: 'touch', isPrimary: true, bubbles: true, ...at };
        await holders.nth(i).dispatchEvent('pointerdown', { ...pointer, button: 0, buttons: 1 });
        const options = page.locator('.fan-option');
        await expect(options.first()).toBeVisible();
        await page.waitForTimeout(400); // they grow into place
        for (let n = 0; n < (await options.count()); n++) await onScreen(page, options.nth(n));
        await holders.nth(i).dispatchEvent('pointercancel', { ...pointer, buttons: 0 });
        // Outside, to close it.
        await page.dispatchEvent('.play__screen', 'pointerdown', { ...pointer, clientX: 1, clientY: 1 });
        await expect(options).toHaveCount(0);
      }
    });

test('sideways, every way of leaving is on the screen', async ({ page }) => {
  await page.setViewportSize({ width: 734, height: 343 });
  await setting(page, 'Text size', 'large');
  await startRogue(page, 'Thumbs');
  await keepNothingUnsaved(page);
  await page.getByRole('link', { name: 'Back to library' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Leave Rogue?' });
  for (const name of ['Save and leave', 'Leave without saving', 'Keep playing'])
    await onScreen(page, dialog.getByRole('button', { name }));
  await dialog.getByRole('button', { name: 'Keep playing' }).tap();
  await expect(dialog).toBeHidden();
});

test('More opens the menu at the commands, the gear at the preferences', async ({ page }) => {
  await startRogue(page, 'Thumbs');
  const menu = page.getByRole('dialog', { name: 'Rogue' });
  await page.getByRole('group', { name: 'Actions' }).getByRole('button', { name: 'More' }).tap();
  const search = menu.getByRole('searchbox', { name: 'Find a command' });
  await expect(search).toBeInViewport();
  // The phone's keyboard stays down until the player taps the field.
  await expect(search).not.toBeFocused();
  await search.fill('inventory');
  await expect(menu.locator('.command-list button').first()).toContainText(/inventory/i);
  await menu.getByRole('button', { name: 'Back to game' }).tap();
  await page.getByRole('button', { name: 'Menu' }).tap();
  await expect(menu.getByRole('heading', { name: 'Preferences' })).toBeInViewport();
  await expect(search).not.toBeInViewport();
  await expect(search).toHaveValue('');
  await menu.getByRole('navigation').getByRole('button', { name: 'Leave' }).tap();
  await expect(menu.getByRole('button', { name: 'Leave game' })).toBeInViewport();
});

test('the tools are 44 px to a finger, and the keyboard one stands out while typing is wanted', async ({
  page,
}) => {
  await page.goto('?debug=1#/play/rogue');
  await expect(page.locator('.ra-start')).toBeVisible({ timeout: 60_000 });
  const tools = page.locator('.play__float--tools > *');
  for (const box of await tools.evaluateAll((all) =>
    all.map((tool) => tool.getBoundingClientRect().toJSON()),
  )) {
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  const keyboard = page.getByRole('button', { name: 'Open keyboard' });
  await expect(keyboard).toHaveAttribute('data-attention', 'true');
  const [ink, paper] = await keyboard.evaluate((button) => [
    getComputedStyle(button).color,
    getComputedStyle(button, '::before').backgroundColor,
  ]);
  expect(ink).toBe('rgb(4, 19, 10)');
  expect(paper).toBe('rgb(116, 220, 156)');
});
