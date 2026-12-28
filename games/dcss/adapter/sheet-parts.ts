// SPDX-License-Identifier: GPL-2.0-or-later
/** What DCSS's dialogs (sheets.ts, pages.ts) are made with: its colours, columns and keys. */
import type { GameSheetAction, TextRun } from '@rogue-archive/game-api';
import { hintLabel, isNavigation, keyFor, type KeyHint } from './keyhelp.ts';
import { PALETTE, type Run } from './messages.ts';

export const LIGHTGREY = 7;
export const ENTER = 13;
export const ESCAPE = 27;

/** The key code DCSS reads for a named key, or null. */
export function keyCode(name: string): number | null {
  const key = keyFor(name);
  if (!key) return null;
  if (key.ctrl) return key.key.toUpperCase().charCodeAt(0) - 64;
  if (key.key.length === 1) return key.key.codePointAt(0)!;
  return { Enter: ENTER, Escape: ESCAPE, Tab: 9, Backspace: 8 }[key.key] ?? null;
}

/** "K" + a key code: an action or an item that sends that key. */
export const press = (code: number) => `K${code}`;

/** The key hints of a menu as the sheet's buttons. */
export function hintActions(hints: readonly KeyHint[]): GameSheetAction[] {
  const actions: GameSheetAction[] = [];
  for (const hint of hints) {
    const code = keyCode(hint.key);
    if (code === null || isNavigation(hint) || code === ENTER) continue;
    actions.push({ id: press(code), label: hintLabel(hint), key: hint.key });
  }
  return actions;
}

/** The runs between two offsets of their joined text. */
export function slice(runs: readonly Run[], from: number, to: number): Run[] {
  const out: Run[] = [];
  let at = 0;
  for (const run of runs) {
    const text = run.text.slice(Math.max(0, from - at), Math.max(0, to - at));
    if (text) out.push({ ...run, text });
    at += run.text.length;
  }
  return out;
}

export const textOf = (runs: readonly Run[]) => runs.map((run) => run.text).join('');

/** Coloured unless it is the game's plain light grey. */
export function label(runs: readonly Run[], colour: number | undefined): string | TextRun[] {
  const fallback = colour !== undefined && colour !== LIGHTGREY ? PALETTE[colour] : undefined;
  const coloured = runs.map((run) => {
    const color = run.color ?? fallback;
    return color && color !== PALETTE[LIGHTGREY] ? { text: run.text, color } : { text: run.text };
  });
  return coloured.some((run) => 'color' in run) ? coloured : textOf(runs);
}
