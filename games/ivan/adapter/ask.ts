// SPDX-License-Identifier: GPL-2.0-or-later
/** What the game shows and asks each time it waits, as port/ask.cpp writes it. */

/** An answer for each kind goes back as an event (input.ts) with the wait's number. */
export type Question =
  /** The player's turn on the map. */
  | { kind: 'command' }
  | { kind: 'menu'; topic: string[]; items: string[] }
  | {
      kind: 'list';
      selectable: boolean;
      selected: number;
      title: { text: string; color: string }[];
      entries: ListEntry[];
      /** Codes of the keys the list takes besides choosing. */
      keys?: number[];
    }
  | ({ kind: 'yesno' } & Keys)
  | ({ kind: 'keys' } & Keys)
  | {
      kind: 'direction';
      topic: string;
      /** There is no way out without a direction. */
      required: boolean;
      /** `.` stands for the player's own square. */
      self: boolean;
      /** The code of the key that means the same direction as last time, and which that is. */
      again?: number;
      last?: number;
    }
  | { kind: 'position'; topic: string; look: boolean; moreKeys: boolean }
  | { kind: 'text'; topic: string; value: string; min: number; max: number; cancel: boolean }
  | { kind: 'number'; topic: string }
  | { kind: 'range'; topic: string; value: number; step: number; min: number; max: number }
  | { kind: 'page'; text: string }
  | { kind: 'alert'; text: string; confirm: boolean; lines: string[] }
  | { kind: 'help'; lines: string[] }
  /** Any key goes on. */
  | { kind: 'any'; topic: string }
  | { kind: 'key'; topic: string }
  /** The game waits for a key in a place the port has no name for. */
  | { kind: 'unknown' };

/** One key out of some (codes); any other key is as `otherwise`. With `yesno` these are y and n. */
interface Keys {
  topic: string;
  keys: number[];
  otherwise: number;
  /** The picture shows the whole level with the player's notes meanwhile. */
  overview?: boolean;
}

export interface ListEntry {
  text: string;
  color: string;
  indent?: number;
  image?: number;
  help?: string;
  /** Can be chosen, with this number. */
  pick?: number;
}

export interface Status {
  /** The name the player gave, and what the character is ("neutral human"). */
  name: string;
  title: string;
  hp: number;
  maxHp: number;
  bad: boolean;
  condition?: string;
  attributes: { name: string; value: number; base?: number; color: string }[];
  height: number;
  weight: number;
  gold: number;
  place: string;
  day: number;
  hour: number;
  minute: number;
  turn: number;
  /** A limb that is lost has no health. */
  body: { name: string; hp?: number; maxHp?: number; usable?: boolean; vital: boolean }[];
  notes: { text: string; color: string }[];
  running: boolean;
}

/** Someone else, as Look tells of them. */
export interface Someone {
  name: string;
  /** In steps. */
  distance: number;
  at: [number, number];
  /** Only for a character wise enough to see it. */
  health?: string;
}

/** What lies around the character, as far as the game shows it (port/scene.cpp). */
export interface Scene {
  here: {
    /** On the world map: what the character stands on. */
    place?: string;
    /** How many things lie here; `item` names them if they are all the same. */
    items?: number;
    item?: string;
    edible?: boolean;
    shop?: boolean;
    terrain?: string;
    up?: boolean;
    down?: boolean;
    altar?: boolean;
    fountain?: boolean;
    throne?: boolean;
    bed?: boolean;
  };
  /** Next to the character: doors, chests, something to dip into, people who are not hostile. */
  near?: {
    shut?: number;
    open?: number;
    chest?: number;
    water?: boolean;
    people?: { name: string; team: boolean }[];
  };
  /** Enemies in view, the nearest first. */
  foes: Someone[];
  /** The game said "You sense danger!" of one of them. */
  danger?: boolean;
  /** How many of the character's team are in view. */
  team?: number;
  carried: {
    items: number;
    eat?: boolean;
    drink?: boolean;
    read?: boolean;
    zap?: boolean;
    apply?: boolean;
    /** A weapon that is not in hand. */
    weapon?: boolean;
    /** Something carried is on fire. */
    burning?: boolean;
    /** Things that get the character away from a fight, and the command for each. */
    escape?: { how: 'read' | 'zap' | 'apply'; name: string }[];
  };
  /** The gods the character knows: minutes since the last prayer, and the god's mood then (4 to -4). */
  gods: { name: string; prayed?: number; mood?: number }[];
  burning?: boolean;
  panicked?: boolean;
  /** Below 0 hungry, very hungry, starving; above 0 satiated and more. */
  hunger: number;
  /** 1 burdened, 2 stressed, 3 overloaded. */
  load: number;
  /** 1 exhausted, 2 fainting. */
  tired: number;
  /** Weapons are chosen for the command `x`. */
  pairs?: boolean;
  /**
   * Where the game's own walk can go: stairs that were seen, on to where it was
   * going, and to what has not been seen yet (exploring).
   */
  ways: { down?: boolean; up?: boolean; on?: boolean; unknown?: boolean };
}

/** Where the map is in the game's window. */
export interface MapView {
  /** The first square's corner, in pixels. */
  at: [number, number];
  /** How many squares are shown, and which is the first. */
  squares: [number, number];
  camera: [number, number];
  /** The size of the whole level. */
  area: [number, number];
  player: [number, number];
  cursor?: [number, number];
  wilderness: boolean;
}

export interface Ask {
  wait: number;
  ask: Question;
  /** Since the last wait. `n` grows; a message said again keeps its number. */
  messages: { n: number; times: number; text: string }[];
  /** Null outside a game. */
  status: Status | null;
  scene: Scene | null;
  view: MapView | null;
}
