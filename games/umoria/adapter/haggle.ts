// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Sensible offers for a bargain, from what the shopkeeper says and nothing else.
 *
 * The game has no option to turn haggling off. How it works (src/store.cpp, and
 * Mike Marcelais' spoilers, https://beej.us/moria/mmspoilers/dungeon.html): each
 * side comes closer in turn. A raise of less than some hundredths of what is
 * still between the two is an insult, and one of more than about a fifth gives
 * money away. At some price the shopkeeper makes a final offer: a little more
 * than half of what was asked first, and three or four times what was first
 * offered for something the player sells.
 */
import type { Asking } from './ask.ts';

export interface Offer {
  amount: number;
  label: string;
  detail: string;
}

/** Of the gap between both prices. */
const SMALL_STEP = 0.2;
const LARGE_STEP = 0.5;

export function offers({ selling, says, price, last }: Asking<'haggle'>): Offer[] {
  const found: Offer[] = [];
  const add = (amount: number, detail: string) => {
    const whole = Math.max(1, Math.round(amount));
    const between = selling ? whole > price && !(last! <= whole) : whole < price && !(last! >= whole);
    if (between && !found.some((offer) => offer.amount === whole))
      found.push({ amount: whole, label: selling ? `Ask ${whole}` : `Offer ${whole}`, detail });
  };
  const accept: Offer = {
    amount: price,
    label: selling ? `Take ${price}` : `Pay ${price}`,
    detail: final(says) ? 'the final offer' : selling ? 'what is offered' : 'what is asked',
  };
  // The shopkeeper does not move any more, and loses patience.
  if (final(says)) return [accept];
  if (last !== undefined) {
    const gap = price - last;
    // At least one more than the last time.
    add(last + (selling ? Math.floor(gap * SMALL_STEP) : Math.ceil(gap * SMALL_STEP)), 'a small step closer');
    add(last + gap * LARGE_STEP, 'meet in the middle');
  } else if (selling) {
    add(price * 4, 'four times as much');
    add(price * 6, 'six times as much');
    add(price * 2, 'twice as much');
  } else {
    add(price * 0.4, 'two fifths of it');
    add(price * 0.55, 'a little more than half');
  }
  return [...found, accept];
}

export const final = (says: string): boolean => /^final/i.test(says);
