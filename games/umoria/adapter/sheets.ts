// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The game's lists, questions, texts and shops as native dialogs, and a few
 * pages of the adapter's own (the pack, spells, the character), which need no
 * question of the game: it says with every wait what they hold. What is asked
 * comes as data (ask.ts); each dialog here says what its answers do.
 */
import type {
  GameSheet,
  GameSheetAction,
  GameSheetAnswer,
  GameSheetFacts,
  GameSheetItem,
} from '@rogue-archive/game-api';
import {
  isStore,
  type Ask,
  type Asking,
  type ClassChoice,
  type Item,
  type Person,
  type RaceChoice,
  type Scene,
  type Spell,
  type Status,
  type StoreQuestion,
} from './ask.ts';
import { CLASSES } from './files.ts';
import { final, offers } from './haggle.ts';
import {
  BACKSPACE,
  code,
  codes,
  ESCAPE,
  keyOf,
  plan,
  RETURN,
  SPACE,
  textCodes,
  type Plan,
  type Step,
} from './input.ts';
import { cast, leaving, letter, doWith, verbsFor, verbsForWorn, type Verb } from './items.ts';
import { capital, count, feet, paragraphs, pounds, question, shopkeeper, signed } from './text.ts';

/** A page of the adapter's own, over the player's turn or a shop. */
export type Page =
  | { kind: 'bag' }
  | { kind: 'item'; worn: boolean; index: number }
  | { kind: 'spells' }
  | { kind: 'character' }
  | { kind: 'shops' }
  /** A price of the player's own, so that a phone's keyboard does not cover the others. */
  | { kind: 'price' };

/** What an answer does. */
export type Reply =
  /** The answer to this question. */
  | { keys: readonly number[] }
  /** A command, and answers to what it asks. */
  | { plan: Plan }
  | { page: Page | null }
  /** Walk to the nearest square with this symbol. */
  | { walk: string };

export interface View {
  /** The same as long as the dialog stays open while the game goes on. */
  id: string;
  sheet: Omit<GameSheet, 'id'>;
  /** What each of the rows and buttons does, by its id. */
  replies: Record<string, Reply>;
  text?(text: string): Reply | null;
  cancel: Reply | null;
}

const keys = (...given: readonly (string | number)[]): Reply => ({
  keys: given.flatMap((key) => (typeof key === 'number' ? [key] : codes(key))),
});
const BACK: Reply = { keys: [ESCAPE] };
const CONTINUE: GameSheetAction = { id: 'continue', label: 'Continue', key: 'Space', primary: true };
const GO_ON: Record<string, Reply> = { continue: keys(SPACE) };
const STATS = ['Strength', 'Intelligence', 'Wisdom', 'Dexterity', 'Constitution', 'Charisma'];

// ---------------------------------------------------------------------------
// A new character

/** After the manual's sections 3.4 and 3.5 (historical/manual.md). */
const ABOUT: Record<string, string> = {
  Human: 'Average in everything, and quick to gain levels',
  'Half-Elf': 'A little smarter, faster and stealthier than humans, not as strong',
  Elf: 'Better at magic than humans, not as good with hand weapons',
  Halfling: 'Very good with bows, at throwing and at hiding; much weaker than humans',
  Gnome: 'Excellent mages who resist magic well; not very good with hand weapons',
  Dwarf: 'Strong, tough and good at resisting magic; much too loud',
  'Half-Orc': 'Excellent warriors, terrible at magic, and ugly: goods cost more',
  'Half-Troll': 'Incredibly strong with the most hit points; very stupid',
  Warrior: 'Solves most problems by cutting them to pieces',
  Mage: 'Lives by wits and spells, and cannot simply hack through the dungeon',
  Priest: 'Heals and protects by prayer; prefers blunt weapons to edged ones',
  Rogue: 'Master of traps, locks and stealth, who learns a few spells',
  Ranger: 'A good fighter, the best with a bow, who learns spells slowly',
  Paladin: 'Second only to the warrior in a fight, and learns prayers slowly',
};

const changes = (stats: readonly number[]): string =>
  stats
    .map((change, i) => (change === 0 ? '' : `${STATS[i]!.slice(0, 3)} ${signed(change)}`))
    .filter(Boolean)
    .join(', ');

const describe = (parts: readonly (string | false | undefined)[]): string =>
  parts.filter(Boolean).join(' · ');

const raceDetail = ({ name, stats, exp, infra, classes }: RaceChoice): string =>
  describe([
    ABOUT[name],
    changes(stats),
    exp !== 100 && `needs ${exp}% of the experience`,
    infra > 0 && `infra-vision ${infra} feet`,
    classes.length < CLASSES.length &&
      `cannot be a ${CLASSES.filter((name) => !classes.includes(name)).join(' or ')}`,
  ]);

const classDetail = ({ name, stats, exp, casts, casterLevel }: ClassChoice): string =>
  describe([
    ABOUT[name],
    changes(stats),
    exp > 0 && `needs ${exp}% more experience`,
    casts && `${casts} from level ${casterLevel}`,
  ]);

const creationView = (ask: Asking<'create'>): View => {
  const base = { id: 'create', cancel: null };
  switch (ask.step) {
    case 'race':
    case 'class': {
      const items = ask.choices.map((choice): GameSheetItem => ({
        id: choice.key,
        key: choice.key,
        label: choice.name,
        detail: 'classes' in choice ? raceDetail(choice) : classDetail(choice),
      }));
      return {
        ...base,
        id: ask.step,
        sheet: {
          title: ask.step === 'race' ? 'Choose a race' : 'Choose a class',
          ...(ask.step === 'class'
            ? { subtitle: `${ask.person.race}, ${ask.person.stats.map(({ now }) => now).join(' · ')}` }
            : {}),
          items,
          cancel: null,
          size: 'full',
        },
        replies: Object.fromEntries(items.map(({ id }) => [id, keys(id)])),
      };
    }
    case 'sex':
      return {
        ...base,
        id: 'sex',
        sheet: {
          title: 'Male or female?',
          items: [
            { id: 'f', key: 'f', label: 'Female' },
            { id: 'm', key: 'm', label: 'Male' },
          ],
          cancel: null,
          size: 'question',
        },
        replies: { f: keys('f'), m: keys('m') },
      };
    case 'roll':
      return {
        ...base,
        id: 'roll',
        sheet: {
          title: 'The dice have fallen',
          subtitle: `${ask.person.race}, ${ask.person.sex.toLowerCase()}`,
          text: [ask.person.history.join(' ')],
          facts: personFacts(ask.person),
          actions: [
            { id: 'again', label: 'Roll again', key: 'Space' },
            { id: 'keep', label: 'Keep these', key: 'Esc', primary: true },
          ],
          cancel: null,
          size: 'full',
        },
        replies: { again: keys(SPACE), keep: BACK },
      };
    case 'ready':
      return {
        ...base,
        id: 'ready',
        sheet: {
          title: ask.person.name ?? 'Your character',
          text: [ask.person.history.join(' ')],
          facts: personFacts(ask.person),
          actions: [
            { id: 'quit', label: 'Start over', key: 'Q' },
            { id: 'play', label: 'Play', key: 'Space', primary: true },
          ],
          cancel: null,
          size: 'full',
        },
        replies: { quit: keys('Q'), play: keys(SPACE) },
      };
  }
};

function personFacts(person: Person): GameSheetFacts[] {
  const fact = (label: string, value: string | number | undefined) =>
    value === undefined ? [] : [{ label, value: String(value) }];
  return [
    {
      heading: 'Attributes',
      facts: person.stats.map(({ now, max }, i) => ({
        label: STATS[i]!,
        value: max === undefined ? now : `${now} (${max} before)`,
      })),
    },
    ...(person.abilities
      ? [
          {
            heading: 'Abilities',
            facts: [
              ...person.abilities.map(({ name, rating }) => ({ label: name, value: rating })),
              ...(person.infra ? [{ label: 'Infra-vision', value: `${person.infra} feet` }] : []),
            ],
          },
        ]
      : []),
    {
      heading: 'Fighting',
      facts: [
        // (Whoever plays has them among the things that change.)
        ...('hp' in person ? [] : fact('Hit points', person.maxHp)),
        ...fact('To hit', signed(person.toHit)),
        ...fact('To damage', signed(person.toDamage)),
        ...fact('To armour', signed(person.toAc)),
        ...fact('Armour class', person.ac),
      ],
    },
    {
      heading: 'Person',
      facts: [
        ...fact('Race', person.race),
        ...fact('Sex', person.sex),
        ...fact('Class', person.class),
        ...fact('Age', person.age),
        ...fact('Height', `${person.height} inches`),
        ...fact('Weight', `${person.bodyWeight} pounds`),
        ...fact('Social class', person.socialClass),
        ...fact('Gold', person.gold),
      ],
    },
  ];
}

/** Words for what the game shows of the character's state. */
export const STATE_WORDS: Record<Status['is'][number], string> = {
  weak: 'Weak from hunger',
  hungry: 'Hungry',
  blind: 'Blind',
  confused: 'Confused',
  afraid: 'Afraid',
  poisoned: 'Poisoned',
  paralysed: 'Paralysed',
  hallucinating: 'Hallucinating',
  searching: 'Searching',
  resting: 'Resting',
  study: 'Can learn a spell',
  recall: 'Word of recall at work',
  heroic: 'Heroic',
  berserk: 'Berserk',
  blessed: 'Blessed',
  invulnerable: 'Invulnerable',
  protected: 'Protected from evil',
  fireproof: 'Resists heat',
  coldproof: 'Resists cold',
  seeing: 'Sees the invisible',
  infravision: 'Sees warmth',
  glowing: 'Hands glow',
};

export function characterSheet(status: Status, scene: Scene | null): Omit<GameSheet, 'id'> {
  const states = [...status.is.map((state) => STATE_WORDS[state]), ...(status.speed ? [status.speed] : [])];
  const now: GameSheetFacts = {
    heading: 'Now',
    facts: [
      { label: 'Hit points', value: `${status.hp} of ${status.maxHp}` },
      ...(status.maxMana > 0 ? [{ label: 'Mana', value: `${status.mana} of ${status.maxMana}` }] : []),
      {
        label: 'Experience',
        value: status.exp < status.maxExp ? `${status.exp} (${status.maxExp} before)` : `${status.exp}`,
      },
      ...(status.nextExp === undefined ? [] : [{ label: 'Next level at', value: `${status.nextExp}` }]),
      { label: 'Gold', value: `${status.gold}` },
      { label: 'Carries', value: `${pounds(status.weight)} of ${pounds(status.limit)} pounds` },
      { label: 'Depth', value: capital(feet(status.depth)) },
      { label: 'Deepest', value: capital(feet(status.deepest)) },
      ...(scene ? [{ label: 'Light', value: scene.light > 0 ? count(scene.light, 'turn') : 'none' }] : []),
      ...(states.length > 0 ? [{ label: 'State', value: states.join(', ') }] : []),
    ],
  };
  const [stats, abilities, fighting, person] = personFacts({ ...status, gold: undefined });
  return {
    title: status.name,
    subtitle: `Level ${status.level} ${status.race} ${status.class}, ${status.title}`,
    text: [status.history.join(' ')],
    facts: [now, stats!, abilities!, fighting!, person!],
    cancel: 'Close',
    size: 'full',
  };
}

// ---------------------------------------------------------------------------
// The pack

const itemDetail = ({ weight, count: many, note }: Item): string =>
  describe([`${weight} pounds${many > 1 ? ' together' : ''}`, note && `inscribed “${note}”`]);

const load = (status: Status): string =>
  `${pounds(status.weight)} of ${pounds(status.limit)} pounds, ${status.gold} gold`;

/** Commands for things, as far as a shop has them. */
const IN_SHOPS = new Set(['wear', 'take-off', 'exchange']);

function bagView(status: Status, scene: Scene, open: (page: Page) => Reply, cancel: Reply): View {
  const row = (item: Item, i: number, worn: boolean): GameSheetItem => ({
    id: `${worn ? 'worn' : 'pack'}:${i}`,
    key: String.fromCharCode(letter(i)),
    label: capital(item.text),
    detail: describe([worn && (item as Scene['worn'][number]).where, itemDetail(item)]),
    group: worn ? 'Worn' : 'Pack',
  });
  const items = [
    ...scene.pack.map((item, i) => row(item, i, false)),
    ...scene.worn.map((item, i) => row(item, i, true)),
  ];
  return {
    id: 'bag',
    sheet: {
      title: 'What you carry',
      subtitle: load(status),
      ...(items.length === 0 ? { text: ['Nothing at all.'] } : { items }),
      cancel: 'Close',
      size: 'list',
    },
    replies: Object.fromEntries(
      items.map(({ id }) => {
        const [list, index] = id.split(':');
        return [id, open({ kind: 'item', worn: list === 'worn', index: Number(index) })];
      }),
    ),
    cancel,
  };
}

/** One thing, and what can be done with it. */
function itemView(
  { ask, status, scene }: { ask: Ask['ask']; status: Status; scene: Scene },
  { worn, index }: Extract<Page, { kind: 'item' }>,
): View | null {
  const item = worn ? scene.worn[index] : scene.pack[index];
  if (!item) return null;
  const roguelike = status.roguelike ?? false;
  const verbs: Verb[] = worn ? verbsForWorn(scene.worn[index]!) : verbsFor(item, scene, status);
  const shop = isStore(ask) ? ask : null;
  const offered = shop ? verbs.filter(({ id }) => IN_SHOPS.has(id)) : verbs;
  const replies: Record<string, Reply> = {};
  const items: GameSheetItem[] = offered.map(({ id, label }) => {
    const command = doWith(id, index, worn, roguelike);
    replies[id] = { plan: ask.kind === 'gear' ? leaving(command) : command };
    const key = keyOf(id, roguelike)!;
    return { id, label, ...(key > 32 ? { key: String.fromCharCode(key) } : {}) };
  });
  if (shop?.buys.includes(index) && !worn) {
    items.unshift({ id: 'sell', key: 's', label: 'Sell' });
    replies.sell = { plan: sell(index) };
  }
  return {
    id: 'item',
    sheet: {
      title: capital(item.text),
      subtitle: describe([worn && scene.worn[index]!.where, itemDetail(item)]),
      ...(items.length > 0 ? { items } : { text: ['This shop does not buy it.'] }),
      cancel: 'Back',
      size: 'question',
    },
    replies,
    cancel: { page: { kind: 'bag' } },
  };
}

// ---------------------------------------------------------------------------
// Spells

const NOTES: Record<NonNullable<Spell['note']>, string> = {
  forgotten: 'forgotten',
  unknown: 'not learnt',
  untried: 'never tried',
};

const spellRow = (spell: Spell, mana?: number): GameSheetItem => ({
  id: spell.key,
  key: spell.key,
  label: spell.name,
  detail: describe([
    `${spell.mana} mana`,
    `${spell.fail}% to fail`,
    `level ${spell.level}`,
    spell.note && NOTES[spell.note],
    mana !== undefined && spell.mana > mana && 'more mana than you have',
  ]),
});

function spellsView(status: Status, scene: Scene): View | null {
  if (!status.casts) return null;
  const replies: Record<string, Reply> = {};
  const items = scene.books.flatMap(({ item, spells }) =>
    spells.map((spell): GameSheetItem => {
      const id = `${item}:${spell.key}`;
      replies[id] = { plan: cast(item, spell, status) };
      return { ...spellRow(spell, status.mana), id, group: capital(scene.pack[item]!.text) };
    }),
  );
  return {
    id: 'spells',
    sheet: {
      title: status.casts === 'prayers' ? 'Pray for' : 'Cast',
      subtitle: `${status.mana} of ${status.maxMana} mana`,
      ...(items.length > 0
        ? { items }
        : { text: [`You know no ${status.casts} that are in the books you carry.`] }),
      cancel: 'Close',
      size: 'list',
    },
    replies,
    cancel: { page: null },
  };
}

function spellQuestion({ kind, prompt, spells }: Asking<'spell'>, status: Status | null): View {
  return {
    id: kind,
    sheet: {
      title: question(prompt),
      ...(status && kind === 'spell' ? { subtitle: `${status.mana} of ${status.maxMana} mana` } : {}),
      ...(spells.length > 0
        ? { items: spells.map((spell) => spellRow(spell, kind === 'spell' ? status?.mana : undefined)) }
        : { text: ['There is nothing in this book that you know.'] }),
      cancel: 'Back',
      size: 'list',
    },
    replies: Object.fromEntries(spells.map(({ key }) => [key, keys(key)])),
    cancel: BACK,
  };
}

// ---------------------------------------------------------------------------
// Shops

/** Wares on one page of the game's list. */
const PAGE = 12;

/** From the shop's counter: another page if the ware is there, then "purchase" and its letter. */
function buy(ware: number, page: number): Plan {
  const there = Math.floor(ware / PAGE);
  const step: Step = { on: ['ware'], keys: [letter(ware % PAGE)] };
  return there === page ? plan(code('p'), step) : plan(code('b'), { on: ['store'], keys: [code('p')] }, step);
}

const sell = (index: number): Plan => plan(code('s'), { on: ['item'], keys: [letter(index)] });

function storeView(ask: StoreQuestion, status: Status, scene: Scene): View {
  const { name, race, shop } = shopkeeper(ask.owner);
  const replies: Record<string, Reply> = { pack: { page: { kind: 'bag' } } };
  const wares = ask.wares.map(({ text, price, fixed }, i): GameSheetItem => {
    const id = `buy:${i}`;
    replies[id] = ask.kind === 'store' ? { plan: buy(i, ask.page) } : { keys: [letter(i % PAGE)] };
    return {
      id,
      key: String.fromCharCode(letter(i % PAGE)),
      label: capital(text),
      detail: describe([
        `${price} gold`,
        fixed && 'fixed price',
        // About half of what is asked is as low as it goes (haggle.ts).
        price * (fixed ? 1 : 0.5) > status.gold && 'more than you have',
      ]),
      group: 'For sale',
    };
  });
  const own = ask.buys.map((index): GameSheetItem => {
    const id = `sell:${index}`;
    replies[id] = { plan: sell(index) };
    return {
      id,
      key: 's',
      label: capital(scene.pack[index]!.text),
      detail: itemDetail(scene.pack[index]!),
      group: 'Sell from your pack',
    };
  });
  return {
    // Buying one thing after another is one visit.
    id: ask.kind,
    sheet: {
      title: shop || 'Shop',
      subtitle: `${name} (${race}) · you have ${status.gold} gold`,
      ...(wares.length === 0 ? { text: ['There is nothing for sale.'] } : {}),
      items:
        ask.kind === 'store' ? [...wares, ...own] : wares.filter((_, i) => Math.floor(i / PAGE) === ask.page),
      actions: ask.kind === 'store' ? [{ id: 'pack', label: 'Pack' }] : [],
      cancel: ask.kind === 'store' ? 'Leave' : 'Back',
      size: 'full',
    },
    replies,
    cancel: BACK,
  };
}

function haggleView(ask: Asking<'haggle'>, status: Status): View {
  const { selling, item, says, price, last } = ask;
  const items = offers(ask).map(({ amount, label, detail }): GameSheetItem => ({
    id: `offer:${amount}`,
    label,
    detail,
  }));
  items.push({ id: 'own', label: 'Another price' });
  return {
    id: 'haggle',
    sheet: {
      title: capital(item),
      subtitle: `${final(says) ? 'Final offer' : selling ? 'Offered' : 'Asked'}: ${price} gold${
        last === undefined ? '' : ` · ${selling ? 'you asked' : 'you offered'} ${last}`
      }${selling ? '' : ` · you have ${status.gold}`}`,
      items,
      cancel: 'No deal',
      size: 'question',
    },
    replies: {
      ...Object.fromEntries(items.map(({ id }) => [id, keys(id.slice('offer:'.length), RETURN)])),
      own: { page: { kind: 'price' } },
    },
    cancel: BACK,
  };
}

function priceView({ selling, item, price }: Asking<'haggle'>): View {
  return {
    id: 'price',
    sheet: {
      title: selling ? 'What do you ask?' : 'What do you offer?',
      subtitle: `${capital(item)}: ${selling ? 'offered' : 'asked'} ${price} gold`,
      input: { label: 'Gold', numeric: true, maxLength: 7, submit: selling ? 'Ask' : 'Offer' },
      cancel: 'Back',
      size: 'question',
    },
    replies: {},
    text: (text) => (/^\d+$/.test(text.trim()) ? keys(text.trim(), RETURN) : null),
    cancel: { page: null },
  };
}

/** As the shopkeepers' signs have them (src/data_store_owners.cpp), and what they deal in (src/data_stores.cpp). */
export const SHOPS = ['General Store', 'Armory', 'Weaponsmith', 'Temple', 'Alchemist', 'Magic Shop'];
const SOLD = [
  'food, torches, lanterns, oil, spikes, digging tools, cloaks',
  'body armour, shields, caps, gloves, boots',
  'weapons, bows and what they shoot',
  'cures, prayer books, maces and hammers, Word-of-Recall',
  'scrolls, among them Phase Door, Identify and Word-of-Recall',
  'magic books, wands, staffs, rings, amulets',
];

/** Where one can walk to in the town. */
function shopsView(known: (symbol: string) => boolean): View {
  const items = SHOPS.map((label, i): GameSheetItem => ({
    id: String(i + 1),
    key: String(i + 1),
    label,
    detail: SOLD[i]!,
    ...(known(String(i + 1)) ? {} : { disabled: 'You have not seen it yet' }),
  }));
  if (known('>')) items.push({ id: '>', key: '>', label: 'The stairs down', detail: 'into the mines' });
  return {
    id: 'shops',
    sheet: { title: 'Walk to', items, cancel: 'Close', size: 'list' },
    replies: Object.fromEntries(items.map(({ id }) => [id, { walk: id }])),
    cancel: { page: null },
  };
}

// ---------------------------------------------------------------------------
// Questions and texts

function yesNoView({ prompt, abort, before }: Asking<'yesno'>, subject: string | null): View {
  const all = abort && /all/i.test(prompt);
  return {
    id: 'yesno',
    sheet: {
      // (The game's own words for this one are garbled: patches/README.md.)
      title: all ? `Drop all of them?` : question(prompt),
      ...(all && subject ? { subtitle: capital(subject) } : {}),
      ...(before ? { text: [before] } : {}),
      actions: [
        { id: 'n', label: all ? 'Only one' : 'No', key: 'n' },
        {
          id: 'y',
          label: all ? 'All' : 'Yes',
          key: 'y',
          primary: true,
          ...(/quit|commit suicide|retire/i.test(prompt) ? { destructive: true } : {}),
        },
      ],
      cancel: all ? 'Drop nothing' : 'Back',
      size: 'question',
    },
    replies: { y: keys('y'), n: keys('n') },
    cancel: all ? BACK : keys('n'),
  };
}

function textView(ask: Asking<'text'>, status: Status | null): View {
  const base = {
    id: 'text',
    text: (text: string): Reply => keys(...textCodes(text.replace(/\n/g, ' ')), RETURN),
    cancel: BACK,
  };
  const { prompt, max } = ask;
  if (ask.about === 'record')
    return {
      ...base,
      sheet: {
        title: ask.winner ? 'A legend retires' : 'Rest in peace',
        text: [
          [
            `${status?.name ?? 'The hero'}, ${status?.title ?? ''},`,
            `level ${status?.level} ${status?.race} ${status?.class}.`,
          ].join(' '),
          ask.died === 'Ripe Old Age' || ask.winner
            ? 'Died of ripe old age.'
            : ask.died === 'Quitting'
              ? 'Gave up.'
              : `Killed on level ${status?.depth} by ${ask.died}.`,
          `${count(status?.exp ?? 0, 'point')} of experience and ${status?.gold} gold.`,
        ],
        input: { label: 'Write the character to a file', maxLength: Math.min(max, 60), submit: 'Write' },
        actions: [{ id: 'show', label: 'See the character', key: 'Enter', primary: true }],
        cancel: 'Go on',
        size: 'full',
      },
      replies: { show: keys(RETURN) },
    };
  if (ask.about === 'name')
    return {
      ...base,
      sheet: {
        title: 'What is your name?',
        input: { label: 'Name', value: ask.value ?? '', maxLength: max },
        cancel: 'Back',
        size: 'question',
      },
      replies: {},
    };
  if (/^Rest/.test(prompt))
    return {
      ...base,
      sheet: {
        title: prompt.replace(/:$/, ''),
        items: [
          { id: 'whole', key: '*', label: 'Until you are whole again', detail: 'or something happens' },
        ],
        input: { label: 'Turns', numeric: true, maxLength: max, submit: 'Rest' },
        cancel: 'Back',
        size: 'question',
      },
      replies: { whole: keys('*', RETURN) },
    };
  return {
    ...base,
    sheet: {
      title: question(prompt),
      input: { label: 'Answer', maxLength: max },
      cancel: 'Back',
      size: 'question',
    },
    replies: {},
  };
}

function itemQuestion(ask: Asking<'item'>, scene: Scene | null): View {
  const worn = ask.list === 'worn';
  const list: readonly Item[] = (worn ? scene?.worn : scene?.pack) ?? [];
  const items = ask.choices.map((index): GameSheetItem => {
    const key = String.fromCharCode(letter(index));
    const item = list[index]!;
    return { id: key, key, label: capital(item.text), detail: itemDetail(item) };
  });
  return {
    id: 'which',
    sheet: {
      title: question(ask.prompt),
      ...(items.length > 0 ? { items } : { text: ['There is nothing here.'] }),
      ...(ask.both
        ? { actions: [{ id: 'other', label: worn ? 'The pack' : 'What you wear', key: '/' }] }
        : {}),
      cancel: 'Back',
      size: 'list',
    },
    replies: { ...Object.fromEntries(items.map(({ id }) => [id, keys(id)])), other: keys('/') },
    cancel: BACK,
  };
}

const FILES: Record<string, string> = {
  'data/help.txt': 'Keys',
  'data/rl_help.txt': 'Keys',
  'data/help_wizard.txt': 'Wizard’s keys',
  'data/rl_help_wizard.txt': 'Wizard’s keys',
  'data/versions.txt': 'Umoria',
  LICENSE: 'Licence',
};

/** The help's tables have two columns: "@ f ~   Force (bash)  |  F   Fill lamp"; the wizard's has one: "^T - Teleport". */
function helpRows(lines: readonly string[]): GameSheetItem[] {
  const table = lines.filter((line) => line.includes('|'));
  const cells = [0, 1].flatMap((column) => table.map((line) => line.split('|')[column]?.trim() ?? ''));
  const single = lines.filter((line) => /^\S+\s+- /.test(line)).map((line) => line.replace(/\s+- /, '   '));
  return [...cells, ...single].flatMap((cell, i) => {
    // (`@` says that a count can come first.)
    const [, key, label] = /^(?:@ +)?(.*?\S)\s{2,}(\S.*)$/.exec(cell) ?? [];
    return key && label ? [{ id: String(i), key: key.replace(/\s+/g, ' '), label }] : [];
  });
}

/** The keys of the eight directions, as they lie: the rows after "Directions:". */
function helpPad(lines: readonly string[]): string[] {
  const at = lines.findIndex((line) => line.startsWith('Directions:'));
  if (at < 0) return [];
  const rows = lines.slice(at, at + 3).map((line) => line.replace('Directions:', ' '.repeat(11)));
  const indent = Math.min(...rows.map((row) => row.search(/\S/)));
  return rows.map((row) => row.slice(indent));
}

function fileView({ name, lines }: Asking<'file'>): View {
  const help = name.includes('help');
  const rows = help ? helpRows(lines) : [];
  const pad = help ? helpPad(lines) : [];
  const from = lines.findIndex((line) => line.startsWith('Directions:'));
  const text =
    rows.length === 0
      ? lines
      : lines.filter(
          (line, i) =>
            !line.includes('|') && !/^\S+\s+- /.test(line) && (from < 0 || i < from || i > from + 2),
        );
  const table = !help && text.some((line) => /\S {4,}\S|^ {8,}\S/.test(line));
  return {
    id: 'file',
    sheet: {
      title: FILES[name] ?? 'Umoria',
      ...(table ? { text, preformatted: true } : { text: paragraphs(text) }),
      ...(pad.length > 0 ? { facts: [{ heading: 'Directions', facts: [{ value: pad.join('\n') }] }] } : {}),
      ...(rows.length > 0 ? { items: rows, select: 'none' as const } : {}),
      cancel: 'Close',
      size: 'full',
    },
    replies: {},
    cancel: BACK,
  };
}

const page = (
  id: string,
  title: string,
  text: readonly string[],
  size: GameSheet['size'] = 'full',
): View => ({
  id,
  sheet: { title, text, actions: [CONTINUE], cancel: 'Close', size },
  replies: GO_ON,
  cancel: BACK,
});

/** The game's list of what someone wore or carried: "a) a Cloak [1,+0].      1.0 lb". */
function listView(title: string, lines: readonly string[]): View {
  const items = lines.flatMap((line, i): GameSheetItem[] => {
    const [, key, what, pounds] = /^\s*(\w)\) (.*?)(?:\s{2,}([\d.]+ lb))?$/.exec(line.trimEnd()) ?? [];
    if (!what) return [];
    const [, where, thing] = /^(.*?\S)\s*: (.*)$/.exec(what) ?? [];
    return [
      {
        id: String(i),
        key: key!,
        label: capital((thing ?? what).replace(/\.$/, '')),
        detail: describe([where, pounds]),
      },
    ];
  });
  return {
    id: 'more',
    sheet: {
      title: title.replace(/:$/, ''),
      ...(items.length > 0
        ? { items, select: 'none' }
        : { text: lines.map((line) => line.trim()).filter(Boolean) }),
      actions: [CONTINUE],
      cancel: 'Close',
      size: 'full',
    },
    replies: GO_ON,
    cancel: BACK,
  };
}

function scoresView({ saved, scores }: Asking<'scores'>): View {
  return {
    id: 'scores',
    sheet: {
      title: saved ? 'The game is saved' : 'Scores',
      ...(scores.length === 0 ? { text: ['Nobody yet.'] } : {}),
      items: scores.map((score) => ({
        id: String(score.rank),
        key: String(score.rank),
        label: `${score.name}: ${count(score.points, 'point')}`,
        detail: describe([
          `level ${score.level} ${score.race} ${score.class}`,
          score.died === '(saved)' ? 'saved' : score.died,
          `deepest level ${score.deepest}`,
        ]),
      })),
      select: 'none',
      actions: [CONTINUE],
      cancel: 'Close',
      size: 'full',
    },
    replies: GO_ON,
    cancel: BACK,
  };
}

function optionsView({ options, at }: Asking<'options'>): View {
  return {
    id: 'options',
    sheet: {
      title: 'Options',
      items: options.map(({ name, on }, i) => ({ id: String(i), label: name, detail: on ? 'Yes' : 'No' })),
      cancel: 'Close',
      size: 'full',
    },
    // The game's cursor goes from one line to the next, and at the end to the first.
    replies: Object.fromEntries(
      options.map(({ on }, i) => [
        String(i),
        {
          keys: [
            ...Array<number>((i - at + options.length) % options.length).fill(RETURN),
            code(on ? 'n' : 'y'),
          ],
        },
      ]),
    ),
    cancel: BACK,
  };
}

function ringView({ prompt }: Asking<'ring'>, scene: Scene | null): View {
  const on = (where: string) => scene?.worn.find((item) => item.where === where)?.text ?? 'no ring';
  return {
    id: 'ring',
    sheet: {
      title: question(prompt),
      items: [
        { id: 'l', key: 'l', label: 'Left hand', detail: on('On left hand') },
        { id: 'r', key: 'r', label: 'Right hand', detail: on('On right hand') },
      ],
      cancel: 'Back',
      size: 'question',
    },
    replies: { l: keys('l'), r: keys('r') },
    cancel: BACK,
  };
}

/** One character, without Return. */
const oneKey = (text: string): Reply | null => (text.length > 0 ? keys(textCodes(text)[0] ?? ESCAPE) : null);

/** The crown and the tomb are drawings around a few words. */
const words = (lines: readonly string[]): string[] =>
  lines.map((line) => line.replace(/[^\w\s!?'.,-]/g, '').trim()).filter((line) => /[A-Za-z]{3}/.test(line));

/** What came before the question. */
export interface Before {
  /** The thing it is about. */
  subject: string | null;
  /** The game's screen shows no map, but a shop or a list. */
  covered: boolean;
}

/** The dialog for what the game asks; null where the map stays, with the dock. */
export function viewOf({ ask, status, scene }: Ask, { subject, covered }: Before): View | null {
  switch (ask.kind) {
    case 'create':
      return creationView(ask);
    case 'more':
      // In a shop, and what the dead carried; on the map it is in the band.
      if (!covered) return null;
      return ask.lines ? listView(ask.text, ask.lines) : page('more', question(ask.text), [], 'question');
    case 'yesno':
      return yesNoView(ask, subject);
    case 'text':
      return textView(ask, status);
    case 'haggle':
      return status && haggleView(ask, status);
    case 'splash':
      return page('splash', 'Umoria', paragraphs(ask.lines));
    case 'crown':
      return page('crown', 'All hail', words(ask.lines));
    case 'messages': {
      const said = ask.lines.filter(Boolean);
      return page('messages', 'Last messages', said.length > 0 ? said : ['Nothing yet.'], 'list');
    }
    case 'recall':
      return page('recall', 'What you know of it', paragraphs(ask.lines), 'list');
    case 'file':
      return fileView(ask);
    case 'book':
      return {
        id: 'book',
        sheet: {
          title: 'In this book',
          items: ask.spells.map((spell) => spellRow(spell)),
          select: 'none',
          cancel: 'Close',
          size: 'list',
        },
        replies: {},
        cancel: BACK,
      };
    case 'options':
      return optionsView(ask);
    case 'scores':
      return scoresView(ask);
    case 'character':
    case 'record': {
      if (!status) return null;
      const record = ask.kind === 'record';
      return {
        id: ask.kind,
        sheet: {
          ...characterSheet(status, scene),
          actions: record
            ? [{ ...CONTINUE, label: 'What they carried' }]
            : [
                { id: 'name', label: 'Change the name', key: 'c' },
                { id: 'file', label: 'Write to a file', key: 'f' },
              ],
        },
        replies: { ...GO_ON, name: keys('c'), file: keys('f') },
        cancel: BACK,
      };
    }
    case 'gear':
      return status && scene && bagView(status, scene, (page) => ({ page }), BACK);
    case 'item':
      return itemQuestion(ask, scene);
    case 'ring':
      return ringView(ask, scene);
    case 'spell':
    case 'learn':
      return spellQuestion(ask as Asking<'spell'>, status);
    case 'store':
    case 'ware':
      return status && scene && storeView(ask, status, scene);
    case 'symbol': {
      const seen = [...new Set((scene?.monsters ?? []).flatMap(({ symbol }) => symbol ?? []))];
      return {
        id: 'symbol',
        sheet: {
          title: question(ask.prompt),
          input: {
            label: 'A letter or sign on the map',
            maxLength: 1,
            ...(seen.length > 0 ? { suggestions: seen } : {}),
          },
          cancel: 'Back',
          size: 'question',
        },
        replies: {},
        text: oneKey,
        cancel: BACK,
      };
    }
    case 'count':
      return ask.command
        ? null
        : {
            id: 'count',
            sheet: {
              title: 'How many times?',
              text: ['The command you choose next is repeated until it works or something happens.'],
              input: {
                label: 'Times',
                numeric: true,
                maxLength: 3,
                value: ask.value || '10',
                submit: 'Go on',
              },
              cancel: 'Back',
              size: 'question',
            },
            replies: {},
            text: (text) =>
              /^\d+$/.test(text)
                ? keys(...Array<number>(ask.value.length).fill(BACKSPACE), text, SPACE)
                : null,
            cancel: BACK,
          };
    case 'key':
      return {
        id: 'key',
        sheet: {
          title: question(ask.prompt) || 'The game waits for a key',
          input: { label: 'A key', maxLength: 1 },
          actions: [CONTINUE],
          cancel: 'Back',
          size: 'question',
        },
        replies: GO_ON,
        text: oneKey,
        cancel: BACK,
      };
    case 'command':
    case 'look':
    case 'map':
    case 'notice':
    case 'direction':
      return null;
  }
}

/** One of the adapter's own pages; null if there is nothing for it now. */
export function pageView(
  open: Page,
  { ask, status, scene }: Ask,
  known: (symbol: string) => boolean,
): View | null {
  if (!status || !scene) return null;
  if (open.kind === 'price') return ask.kind === 'haggle' ? priceView(ask) : null;
  const counter = isStore(ask);
  if (ask.kind !== 'command' && ask.kind !== 'store' && ask.kind !== 'gear') return null;
  switch (open.kind) {
    case 'bag':
      return bagView(status, scene, (page) => ({ page }), ask.kind === 'gear' ? BACK : { page: null });
    case 'item':
      return itemView({ ask, status, scene }, open);
    case 'spells':
      return counter ? null : spellsView(status, scene);
    case 'shops':
      return counter ? null : shopsView(known);
    case 'character': {
      const roguelike = status.roguelike ?? false;
      const first = keyOf('character', roguelike)!;
      const then = (key: string): Reply => ({ plan: plan(first, { on: ['character'], keys: codes(key) }) });
      return {
        id: 'character',
        sheet: {
          ...characterSheet(status, scene),
          actions: [
            { id: 'name', label: 'Change the name', key: 'c' },
            { id: 'file', label: 'Write to a file', key: 'f' },
          ],
        },
        replies: { name: then('c'), file: then('f') },
        cancel: { page: null },
      };
    }
  }
}

/** What an answer from the shell means for this dialog; null: it cannot be used, ask again. */
export function replyTo(view: View, answer: GameSheetAnswer): Reply | null {
  switch (answer.type) {
    case 'cancel':
      return view.cancel;
    case 'text':
      return view.text?.(answer.text) ?? null;
    default:
      return view.replies[answer.id] ?? null;
  }
}
