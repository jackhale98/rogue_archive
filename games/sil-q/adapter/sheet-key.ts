// SPDX-License-Identifier: GPL-2.0-only
import type { GameSheetAction } from '@rogue-archive/game-api';

/** The id of a sheet's button that sends one key: this, then the key's code. */
export const KEY = 'key:';

/** A button that sends one of the game's own keys. A letter is shown on it, a number (Enter, Space) is not. */
export const keyAction = (
  code: number | string,
  label: string,
  extra: Partial<GameSheetAction> = {},
): GameSheetAction => ({
  id: `${KEY}${typeof code === 'string' ? code.charCodeAt(0) : code}`,
  label,
  ...(typeof code === 'string' ? { key: code } : {}),
  ...extra,
});
