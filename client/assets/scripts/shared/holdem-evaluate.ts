// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
import type { Evaluation } from './evaluate';
import type { Card } from './protocol';

export const HOLDEM_CATEGORY = {
  HIGH: 1,
  PAIR: 2,
  TWO_PAIR: 3,
  TRIPS: 4,
  STRAIGHT: 5,
  FLUSH: 6,
  FULL_HOUSE: 7,
  QUADS: 8,
  STRAIGHT_FLUSH: 9,
} as const;

const WHEEL_MASK = (1 << 14) | (0xf << 2);

// Reused scratch buffers avoid per-call allocations during exhaustive evaluation.
const rankCounts = new Uint8Array(15);
const suitCounts = new Uint8Array(4);
const suitMasks = new Uint32Array(4);

function topStraight(mask: number): number {
  for (let high = 14; high >= 6; high--) {
    const bits = 0x1f << (high - 4);
    if ((mask & bits) === bits) return high;
  }
  return (mask & WHEEL_MASK) === WHEEL_MASK ? 5 : 0;
}

function topBits(mask: number, count: number): number[] {
  const out: number[] = [];
  for (let r = 14; r >= 2 && out.length < count; r--) {
    if (mask & (1 << r)) out.push(r);
  }
  return out;
}

/** Evaluates the best 5-card Texas Hold'em hand from 5 to 7 cards. */
export function evaluateHoldem(cards: readonly Card[]): Evaluation {
  if (cards.length < 5 || cards.length > 7) {
    throw new Error(`evaluateHoldem expects 5-7 cards, got ${cards.length}`);
  }
  rankCounts.fill(0);
  suitCounts.fill(0);
  suitMasks.fill(0);

  let rankMask = 0;
  for (let i = 0; i < cards.length; i++) {
    const { suit, rank } = cards[i];
    rankCounts[rank]++;
    const bit = 1 << rank;
    rankMask |= bit;
    suitCounts[suit]++;
    suitMasks[suit] |= bit;
  }

  let flushSuit = -1;
  for (let s = 0; s < 4; s++) {
    if (suitCounts[s] >= 5) {
      flushSuit = s;
      break;
    }
  }

  if (flushSuit !== -1) {
    const sf = topStraight(suitMasks[flushSuit]);
    if (sf) return { category: HOLDEM_CATEGORY.STRAIGHT_FLUSH, ranks: [sf] };
  }

  let quad = 0;
  let trip1 = 0;
  let trip2 = 0;
  let pair1 = 0;
  let pair2 = 0;
  for (let r = 14; r >= 2; r--) {
    const c = rankCounts[r];
    if (c === 4) {
      quad = r;
    } else if (c === 3) {
      if (!trip1) trip1 = r;
      else trip2 = r;
    } else if (c === 2) {
      if (!pair1) pair1 = r;
      else if (!pair2) pair2 = r;
    }
  }

  if (quad) {
    let kicker = 0;
    for (let r = 14; r >= 2; r--) {
      if (r !== quad && rankCounts[r] > 0) {
        kicker = r;
        break;
      }
    }
    return { category: HOLDEM_CATEGORY.QUADS, ranks: [quad, kicker] };
  }

  if (trip1 && (trip2 || pair1)) {
    return {
      category: HOLDEM_CATEGORY.FULL_HOUSE,
      ranks: [trip1, trip2 > pair1 ? trip2 : pair1],
    };
  }

  if (flushSuit !== -1) {
    return { category: HOLDEM_CATEGORY.FLUSH, ranks: topBits(suitMasks[flushSuit], 5) };
  }

  const straight = topStraight(rankMask);
  if (straight) {
    return { category: HOLDEM_CATEGORY.STRAIGHT, ranks: [straight] };
  }

  if (trip1) {
    const ranks = [trip1];
    for (let r = 14; r >= 2 && ranks.length < 3; r--) {
      if (r !== trip1 && rankCounts[r] > 0) ranks.push(r);
    }
    return { category: HOLDEM_CATEGORY.TRIPS, ranks };
  }

  if (pair1 && pair2) {
    let kicker = 0;
    for (let r = 14; r >= 2; r--) {
      if (r !== pair1 && r !== pair2 && rankCounts[r] > 0) {
        kicker = r;
        break;
      }
    }
    return { category: HOLDEM_CATEGORY.TWO_PAIR, ranks: [pair1, pair2, kicker] };
  }

  if (pair1) {
    const ranks = [pair1];
    for (let r = 14; r >= 2 && ranks.length < 4; r--) {
      if (r !== pair1 && rankCounts[r] > 0) ranks.push(r);
    }
    return { category: HOLDEM_CATEGORY.PAIR, ranks };
  }

  return { category: HOLDEM_CATEGORY.HIGH, ranks: topBits(rankMask, 5) };
}

/** Returns five original cards in input order. Pass board first to prefer it on ties. */
export function bestFiveHoldem(cards: readonly Card[]): Card[] {
  const target = evaluateHoldem(cards);
  const best = cards.slice();
  // A card is dispensable if the remaining cards still make the same hand.
  for (let i = best.length - 1; best.length > 5 && i >= 0; i--) {
    const rest = best.filter((_, j) => j !== i);
    if (compareHoldem(evaluateHoldem(rest), target) === 0) best.splice(i, 1);
  }
  return best;
}

export function compareHoldem(a: Evaluation, b: Evaluation): number {
  if (a.category !== b.category) return a.category - b.category;
  for (let i = 0; i < a.ranks.length; i++) {
    if (a.ranks[i] !== b.ranks[i]) return a.ranks[i] - b.ranks[i];
  }
  return 0;
}
