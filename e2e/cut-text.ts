import { expect, type Page } from '@playwright/test';

/**
 * Text the player cannot read whole: shortened with "…" by the browser, cut by
 * the edge of its box, or past the side of the screen. (Text that a list
 * scrolls to, up and down, is not cut.) The game's own drawings are not text.
 */
export async function cutText(page: Page): Promise<string[]> {
  const found = await Promise.all(
    page.frames().map((frame) =>
      frame.evaluate(() => {
        const cut: string[] = [];
        const range = document.createRange();
        const modal = document.querySelector('dialog[open]');
        const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node; (node = texts.nextNode());) {
          const text = node.textContent!.trim();
          const parent = node.parentElement!;
          // (A line drawn across with characters is as long as fits.)
          if (
            !/[^\s\-=_~*#+|.]/.test(text) ||
            (modal && !modal.contains(parent)) ||
            parent.closest('script, style, option')
          )
            continue;
          const own = getComputedStyle(parent);
          if (own.visibility !== 'visible' || own.opacity === '0') continue;
          range.selectNodeContents(node);
          const r = range.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          // (The space a line breaks at hangs past the edge of its box.)
          const slack = own.whiteSpace === 'pre-wrap' ? parseFloat(own.fontSize) * 0.7 : 1.5;
          let { top, bottom } = r;
          let why = r.right > innerWidth + slack || r.left < -1.5 ? 'off the screen' : '';
          // (A dialog lies on top of the page: what is around it there does not cut it.)
          for (let e: HTMLElement | null = parent; e; e = e === modal ? null : e.parentElement) {
            const { overflowX, overflowY } = getComputedStyle(e);
            const box = e.getBoundingClientRect();
            // Read aloud only (a visually hidden label).
            const hidden = overflowY !== 'visible' && (box.width <= 2 || box.height <= 2);
            const past = r.bottom <= box.top || r.top >= box.bottom;
            if (hidden || (/auto|scroll/.test(overflowY) && past)) {
              why = '';
              break;
            }
            if (overflowX !== 'visible' && (r.right > box.right + slack || r.left < box.left - 1.5))
              why = 'cut at the side';
            // What a list scrolls to is not cut there.
            if (/auto|scroll/.test(overflowY)) {
              top = Math.max(top, box.top);
              bottom = Math.min(bottom, box.bottom);
            } else if (overflowY !== 'visible' && (bottom > box.bottom + 3 || top < box.top - 3))
              why = 'cut above or below';
          }
          if (why) cut.push(`${why}: ${text.slice(0, 80)}`);
        }
        return cut;
      }),
    ),
  );
  return found.flat();
}

export async function expectNothingCut(page: Page, where = ''): Promise<void> {
  await expect
    .poll(() => cutText(page), { message: `text cut off ${where}`.trim(), timeout: 5000 })
    .toEqual([]);
}
