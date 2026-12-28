import { expect, type Page } from '@playwright/test';

/** The sheet on show (one of a game's menus or questions as a dialog of the site's). */
export function sheet(page: Page, title: string | RegExp) {
  return page.getByRole('dialog', { name: title });
}

/**
 * Taps a row or a button of a sheet, once the sheet is ready for taps (the
 * first 180 ms are ignored). A name given as text is the whole name.
 */
export async function tapSheet(page: Page, title: string | RegExp, name: string | RegExp): Promise<void> {
  const open = sheet(page, title);
  const options = { name, exact: typeof name === 'string' };
  const button = open.getByRole('button', options).or(open.getByRole('checkbox', options)).first();
  await expect(button).toBeVisible();
  await page.waitForTimeout(250);
  await button.tap({ timeout: 30_000 });
}

/** The page is hidden, as when the phone switches to another app. */
export async function hidePage(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
  });
}

/** ... and shown again. */
export async function showPage(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
}
