import { expect, type Locator, type Page } from '@playwright/test';

/** The game's own menu, question or text, shown as the site's dialog (GameSheet). */
export const gameSheet = (page: Page): Locator => page.locator('dialog.game-sheet[open]');

/** Taps a line of the dialog's list (or one of its buttons). */
export async function tapInSheet(page: Page, name: string | RegExp): Promise<void> {
  const sheet = gameSheet(page);
  // (Lines of a choose-several list are checkboxes.)
  await sheet.getByRole('button', { name }).or(sheet.getByRole('checkbox', { name })).first().tap();
  // (The next dialog, or the map, takes a moment.)
  await page.waitForTimeout(300);
}

/** The game's menus and questions as the game draws them, on a phone too. */
export async function menusAsDrawn(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const setting = page.getByRole('combobox', { name: /^Menus/ });
  await setting.selectOption({ label: 'As the game draws them' });
  await page.keyboard.press('Escape');
  await expect(setting).toBeHidden();
}
