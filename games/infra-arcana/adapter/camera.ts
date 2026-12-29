// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Which part of the map the game's map panel shows, as upstream's
 * viewport::show decides it: around the character at all times if the player
 * wants that (an option of the game), else moving only when the character
 * comes near an edge. A map that fits is shown whole.
 */

/** g_fov_radi_int + 1: how far the character sees, and one more. */
const EDGE = 9;

export class Camera {
  #x = 0;
  #y = 0;

  /** The map square in the panel's corner. */
  show(
    panel: { width: number; height: number },
    map: { width: number; height: number },
    [x, y]: readonly [number, number],
    centre: boolean,
  ): { x: number; y: number } {
    this.#x = axis(this.#x, panel.width, map.width, x, centre);
    this.#y = axis(this.#y, panel.height, map.height, y, centre);
    return { x: this.#x, y: this.#y };
  }
}

function axis(origin: number, panel: number, map: number, focus: number, centre: boolean): number {
  if (map <= panel) return -Math.floor((panel - map) / 2);
  const isNearEdge = focus - origin < EDGE || origin + panel - 1 - focus < EDGE;
  return centre || isNearEdge ? focus - Math.floor(panel / 2) : origin;
}
