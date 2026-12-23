// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
import { cardWeight, groupByWeight, sortClimbingCards } from './climbing';
import { encodeCard, type Card } from './protocol';

export type DdzPatternType =
  | 'SINGLE'
  | 'PAIR'
  | 'TRIPLE'
  | 'TRIPLE_ONE'
  | 'TRIPLE_PAIR'
  | 'STRAIGHT'
  | 'STRAIGHT_PAIR'
  | 'AIRPLANE'
  | 'AIRPLANE_SINGLE'
  | 'AIRPLANE_PAIR'
  | 'FOUR_TWO_SINGLE'
  | 'FOUR_TWO_PAIR'
  | 'BOMB'
  | 'ROCKET';

export interface DdzPattern {
  type: DdzPatternType;
  mainWeight: number;
  length: number;
  cardCount: number;
}

export const DDZ_PATTERN_NAMES: Record<DdzPatternType, string> = {
  SINGLE: '单张',
  PAIR: '对子',
  TRIPLE: '三张',
  TRIPLE_ONE: '三带一',
  TRIPLE_PAIR: '三带二',
  STRAIGHT: '顺子',
  STRAIGHT_PAIR: '连对',
  AIRPLANE: '飞机',
  AIRPLANE_SINGLE: '飞机带单',
  AIRPLANE_PAIR: '飞机带对',
  FOUR_TWO_SINGLE: '四带二',
  FOUR_TWO_PAIR: '四带两对',
  BOMB: '炸弹',
  ROCKET: '王炸',
};

const LEAD_PRIORITY: Record<DdzPatternType, number> = {
  ROCKET: 14,
  BOMB: 13,
  AIRPLANE: 12,
  AIRPLANE_SINGLE: 11,
  AIRPLANE_PAIR: 10,
  FOUR_TWO_PAIR: 9,
  FOUR_TWO_SINGLE: 8,
  STRAIGHT_PAIR: 7,
  STRAIGHT: 6,
  TRIPLE_PAIR: 5,
  TRIPLE_ONE: 4,
  TRIPLE: 3,
  PAIR: 2,
  SINGLE: 1,
};

function countMap(cards: readonly Card[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (let i = 0; i < cards.length; i++) {
    const w = cardWeight(cards[i].rank);
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return counts;
}

function isConsecutive(sortedAsc: number[]): boolean {
  for (let i = 1; i < sortedAsc.length; i++) {
    if (sortedAsc[i] !== sortedAsc[i - 1] + 1) return false;
  }
  return true;
}

/** Returns all legal Dou Dizhu pattern interpretations for `cards`. */
export function analyzeDdzCandidates(cards: readonly Card[]): DdzPattern[] {
  const n = cards.length;
  if (n === 0) return [];
  const counts = countMap(cards);
  const weights = Array.from(counts.keys()).sort((a, b) => a - b);
  const out: DdzPattern[] = [];

  if (n === 1) {
    out.push({ type: 'SINGLE', mainWeight: weights[0], length: 1, cardCount: 1 });
    return out;
  }

  if (n === 2) {
    if (counts.has(16) && counts.has(17)) {
      out.push({ type: 'ROCKET', mainWeight: 17, length: 1, cardCount: 2 });
    } else if (weights.length === 1) {
      out.push({ type: 'PAIR', mainWeight: weights[0], length: 1, cardCount: 2 });
    }
    return out;
  }

  if (n === 3 && weights.length === 1) {
    out.push({ type: 'TRIPLE', mainWeight: weights[0], length: 1, cardCount: 3 });
    return out;
  }

  if (n === 4) {
    if (weights.length === 1) {
      out.push({ type: 'BOMB', mainWeight: weights[0], length: 1, cardCount: 4 });
      return out;
    }
    for (let i = 0; i < weights.length; i++) {
      if (counts.get(weights[i]) === 3) {
        out.push({ type: 'TRIPLE_ONE', mainWeight: weights[i], length: 1, cardCount: 4 });
      }
    }
    return out;
  }

  if (n === 5 && weights.length === 2) {
    let trip = 0;
    let hasPair = false;
    for (let i = 0; i < weights.length; i++) {
      const c = counts.get(weights[i])!;
      if (c === 3) trip = weights[i];
      else if (c === 2) hasPair = true;
    }
    if (trip && hasPair) {
      out.push({ type: 'TRIPLE_PAIR', mainWeight: trip, length: 1, cardCount: 5 });
    }
  }

  // Straight: >= 5 consecutive singles up to A (weight 14).
  if (n >= 5 && weights.length === n && weights[weights.length - 1] <= 14 && isConsecutive(weights)) {
    out.push({ type: 'STRAIGHT', mainWeight: weights[weights.length - 1], length: n, cardCount: n });
  }

  // Straight pairs: >= 3 consecutive pairs up to A (weight 14).
  if (n >= 6 && n % 2 === 0 && weights.length === n / 2 && weights[weights.length - 1] <= 14) {
    let allPairs = true;
    for (let i = 0; i < weights.length; i++) {
      if (counts.get(weights[i]) !== 2) {
        allPairs = false;
        break;
      }
    }
    if (allPairs && isConsecutive(weights)) {
      out.push({
        type: 'STRAIGHT_PAIR',
        mainWeight: weights[weights.length - 1],
        length: weights.length,
        cardCount: n,
      });
    }
  }

  // Four with two singles (6 cards) or two pairs (8 cards).
  if (n === 6) {
    for (let i = 0; i < weights.length; i++) {
      if (counts.get(weights[i]) === 4) {
        out.push({ type: 'FOUR_TWO_SINGLE', mainWeight: weights[i], length: 1, cardCount: 6 });
      }
    }
  }
  if (n === 8) {
    for (let i = 0; i < weights.length; i++) {
      const w = weights[i];
      if (counts.get(w) !== 4) continue;
      let allEven = true;
      for (let j = 0; j < weights.length; j++) {
        if (weights[j] !== w && counts.get(weights[j])! % 2 !== 0) {
          allEven = false;
          break;
        }
      }
      if (allEven) {
        out.push({ type: 'FOUR_TWO_PAIR', mainWeight: w, length: 1, cardCount: 8 });
      }
    }
  }

  // Airplane family: enumerate every consecutive run of length k >= 2 from weights <= 14 with count >= 3.
  const triples: number[] = [];
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i];
    if (w <= 14 && counts.get(w)! >= 3) triples.push(w);
  }
  for (let start = 0; start < triples.length; start++) {
    let end = start;
    while (end + 1 < triples.length && triples[end + 1] === triples[end] + 1) {
      end++;
    }
    // Check all sub-runs [i..j] inside this maximal consecutive segment.
    for (let i = start; i <= end; i++) {
      for (let j = i + 1; j <= end; j++) {
        const k = j - i + 1;
        const mainWeight = triples[j];
        if (n === 3 * k) {
          out.push({ type: 'AIRPLANE', mainWeight, length: k, cardCount: n });
        } else if (n === 4 * k) {
          out.push({ type: 'AIRPLANE_SINGLE', mainWeight, length: k, cardCount: n });
        } else if (n === 5 * k) {
          let allEven = true;
          for (let m = 0; m < weights.length; m++) {
            const mw = weights[m];
            const rem = mw >= triples[i] && mw <= mainWeight ? counts.get(mw)! - 3 : counts.get(mw)!;
            if (rem % 2 !== 0) {
              allEven = false;
              break;
            }
          }
          if (allEven) {
            out.push({ type: 'AIRPLANE_PAIR', mainWeight, length: k, cardCount: n });
          }
        }
      }
    }
    start = end;
  }

  return out;
}

export function canBeatDdz(play: DdzPattern, target: DdzPattern): boolean {
  if (target.type === 'ROCKET') return false;
  if (play.type === 'ROCKET') return true;
  if (play.type === 'BOMB') {
    return target.type !== 'BOMB' || play.mainWeight > target.mainWeight;
  }
  return (
    play.type === target.type &&
    play.length === target.length &&
    play.cardCount === target.cardCount &&
    play.mainWeight > target.mainWeight
  );
}

/** Picks the best legal pattern for `cards`, optionally constrained to beat `target`. */
export function analyzeDdzPlay(
  cards: readonly Card[],
  target?: DdzPattern | null,
): DdzPattern | null {
  const candidates = analyzeDdzCandidates(cards);
  if (candidates.length === 0) return null;
  if (target) {
    let best: DdzPattern | null = null;
    for (let i = 0; i < candidates.length; i++) {
      const p = candidates[i];
      if (!canBeatDdz(p, target)) continue;
      if (
        !best ||
        LEAD_PRIORITY[p.type] > LEAD_PRIORITY[best.type] ||
        (p.type === best.type && p.mainWeight > best.mainWeight)
      ) {
        best = p;
      }
    }
    return best;
  }
  let best = candidates[0];
  for (let i = 1; i < candidates.length; i++) {
    const p = candidates[i];
    if (
      LEAD_PRIORITY[p.type] > LEAD_PRIORITY[best.type] ||
      (p.type === best.type && p.mainWeight > best.mainWeight)
    ) {
      best = p;
    }
  }
  return best;
}

function playKey(cards: readonly Card[]): string {
  const codes = cards.map(encodeCard).sort((a, b) => a - b);
  return codes.join(',');
}

function pickSingles(
  groups: Map<number, Card[]>,
  weightsAsc: number[],
  exclude: Set<number>,
  needed: number,
  avoidBombs = true,
): Card[] | null {
  const picked: Card[] = [];
  // Prefer pure singles, then pairs, then triples, then bombs (if allowed).
  const orders = avoidBombs ? [1, 2, 3] : [1, 2, 3, 4];
  for (let o = 0; o < orders.length && picked.length < needed; o++) {
    const targetCount = orders[o];
    for (let i = 0; i < weightsAsc.length && picked.length < needed; i++) {
      const w = weightsAsc[i];
      if (exclude.has(w)) continue;
      const bucket = groups.get(w)!;
      if (bucket.length !== targetCount) continue;
      for (let j = 0; j < bucket.length && picked.length < needed; j++) {
        picked.push(bucket[j]);
      }
    }
  }
  return picked.length === needed ? picked : null;
}

function pickPairs(
  groups: Map<number, Card[]>,
  weightsAsc: number[],
  exclude: Set<number>,
  needed: number,
  avoidBombs = true,
): Card[] | null {
  const picked: Card[] = [];
  const orders = avoidBombs ? [2, 3] : [2, 3, 4];
  for (let o = 0; o < orders.length && picked.length < needed * 2; o++) {
    const targetCount = orders[o];
    for (let i = 0; i < weightsAsc.length && picked.length < needed * 2; i++) {
      const w = weightsAsc[i];
      if (exclude.has(w)) continue;
      const bucket = groups.get(w)!;
      if (bucket.length !== targetCount) continue;
      const pairsHere = Math.floor(bucket.length / 2);
      for (let p = 0; p < pairsHere && picked.length < needed * 2; p++) {
        picked.push(bucket[p * 2], bucket[p * 2 + 1]);
      }
    }
  }
  return picked.length === needed * 2 ? picked : null;
}

function buildWings(
  groups: Map<number, Card[]>,
  weightsAsc: number[],
  exclude: Set<number>,
  count: number,
  asPairs: boolean,
): Card[] | null {
  if (count === 0) return [];
  const soft = asPairs
    ? pickPairs(groups, weightsAsc, exclude, count, true)
    : pickSingles(groups, weightsAsc, exclude, count, true);
  if (soft) return soft;
  return asPairs
    ? pickPairs(groups, weightsAsc, exclude, count, false)
    : pickSingles(groups, weightsAsc, exclude, count, false);
}

/** Finds legal beating plays (or helpful leading suggestions when `target` is null). */
export function findDdzBeatingPlays(
  hand: readonly Card[],
  target: DdzPattern | null,
): Card[][] {
  if (hand.length === 0) return [];
  const sorted = sortClimbingCards(hand);
  const groups = groupByWeight(sorted);
  const weightsAsc = Array.from(groups.keys()).sort((a, b) => a - b);
  const results: Card[][] = [];
  const seen = new Set<string>();
  const add = (cards: Card[]) => {
    const k = playKey(cards);
    if (!seen.has(k)) {
      seen.add(k);
      results.push(sortClimbingCards(cards));
    }
  };

  if (!target) {
    // Lead hints: natural low-to-high singles, pairs, triples, straights, bombs, rocket.
    const singleTier = weightsAsc.filter((w) => groups.get(w)!.length === 1);
    const pairTier = weightsAsc.filter((w) => groups.get(w)!.length === 2);
    const tripleTier = weightsAsc.filter((w) => groups.get(w)!.length === 3);
    const bombTier = weightsAsc.filter((w) => groups.get(w)!.length === 4);

    // Try finding a natural straight (length >= 5)
    const seqWeights = weightsAsc.filter((w) => w <= 14 && groups.get(w)!.length < 4);
    for (let s = 0; s < seqWeights.length; s++) {
      let e = s;
      while (e + 1 < seqWeights.length && seqWeights[e + 1] === seqWeights[e] + 1) e++;
      if (e - s + 1 >= 5) {
        add(seqWeights.slice(s, e + 1).map((w) => groups.get(w)![0]));
      }
      s = e;
    }

    for (let i = 0; i < singleTier.length; i++) {
      const w = singleTier[i];
      add([groups.get(w)![0]]);
    }
    for (let i = 0; i < pairTier.length; i++) {
      const w = pairTier[i];
      add(groups.get(w)!.slice(0, 2));
    }
    for (let i = 0; i < tripleTier.length; i++) {
      const w = tripleTier[i];
      const exclude = new Set([w]);
      const single = pickSingles(groups, weightsAsc, exclude, 1, true);
      if (single) add([...groups.get(w)!.slice(0, 3), ...single]);
      const pair = pickPairs(groups, weightsAsc, exclude, 1, true);
      if (pair) add([...groups.get(w)!.slice(0, 3), ...pair]);
      add(groups.get(w)!.slice(0, 3));
    }
    for (let i = 0; i < bombTier.length; i++) {
      add(groups.get(bombTier[i])!.slice(0, 4));
    }
    if (groups.has(16) && groups.has(17)) {
      add([groups.get(16)![0], groups.get(17)![0]]);
    }
    if (results.length === 0) {
      add([sorted[sorted.length - 1]]);
    }
    return results;
  }

  if (target.type === 'ROCKET') return [];

  const minMain = target.mainWeight + 1;
  const pushRuns = (len: number, minCount: number, wingCount: number, wingPair: boolean) => {
    for (let start = 3; start + len - 1 <= 14; start++) {
      const end = start + len - 1;
      if (end < minMain) continue;
      let ok = true;
      for (let w = start; w <= end; w++) {
        if ((groups.get(w)?.length ?? 0) < minCount) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      const body: Card[] = [];
      const exclude = new Set<number>();
      for (let w = start; w <= end; w++) {
        exclude.add(w);
        const bucket = groups.get(w)!;
        for (let i = 0; i < minCount; i++) body.push(bucket[i]);
      }
      const wings = buildWings(groups, weightsAsc, exclude, wingCount, wingPair);
      if (wings) add([...body, ...wings]);
    }
  };

  switch (target.type) {
    case 'SINGLE': {
      // Exact singles first, then break pairs, triples, bombs.
      for (const size of [1, 2, 3, 4]) {
        for (let i = 0; i < weightsAsc.length; i++) {
          const w = weightsAsc[i];
          if (w < minMain || groups.get(w)!.length !== size) continue;
          add([groups.get(w)![0]]);
        }
      }
      break;
    }
    case 'PAIR': {
      for (const size of [2, 3, 4]) {
        for (let i = 0; i < weightsAsc.length; i++) {
          const w = weightsAsc[i];
          if (w < minMain || groups.get(w)!.length !== size) continue;
          add(groups.get(w)!.slice(0, 2));
        }
      }
      break;
    }
    case 'TRIPLE': {
      for (const size of [3, 4]) {
        for (let i = 0; i < weightsAsc.length; i++) {
          const w = weightsAsc[i];
          if (w < minMain || groups.get(w)!.length !== size) continue;
          add(groups.get(w)!.slice(0, 3));
        }
      }
      break;
    }
    case 'TRIPLE_ONE': {
      for (const size of [3, 4]) {
        for (let i = 0; i < weightsAsc.length; i++) {
          const w = weightsAsc[i];
          if (w < minMain || groups.get(w)!.length !== size) continue;
          const wings = buildWings(groups, weightsAsc, new Set([w]), 1, false);
          if (wings) add([...groups.get(w)!.slice(0, 3), ...wings]);
        }
      }
      break;
    }
    case 'TRIPLE_PAIR': {
      for (const size of [3, 4]) {
        for (let i = 0; i < weightsAsc.length; i++) {
          const w = weightsAsc[i];
          if (w < minMain || groups.get(w)!.length !== size) continue;
          const wings = buildWings(groups, weightsAsc, new Set([w]), 1, true);
          if (wings) add([...groups.get(w)!.slice(0, 3), ...wings]);
        }
      }
      break;
    }
    case 'STRAIGHT':
      pushRuns(target.length, 1, 0, false);
      break;
    case 'STRAIGHT_PAIR':
      pushRuns(target.length, 2, 0, false);
      break;
    case 'AIRPLANE':
      pushRuns(target.length, 3, 0, false);
      break;
    case 'AIRPLANE_SINGLE':
      pushRuns(target.length, 3, target.length, false);
      break;
    case 'AIRPLANE_PAIR':
      pushRuns(target.length, 3, target.length, true);
      break;
    case 'FOUR_TWO_SINGLE': {
      for (let i = 0; i < weightsAsc.length; i++) {
        const w = weightsAsc[i];
        if (w < minMain || groups.get(w)!.length !== 4) continue;
        const wings = buildWings(groups, weightsAsc, new Set([w]), 2, false);
        if (wings) add([...groups.get(w)!.slice(0, 4), ...wings]);
      }
      break;
    }
    case 'FOUR_TWO_PAIR': {
      for (let i = 0; i < weightsAsc.length; i++) {
        const w = weightsAsc[i];
        if (w < minMain || groups.get(w)!.length !== 4) continue;
        const wings = buildWings(groups, weightsAsc, new Set([w]), 2, true);
        if (wings) add([...groups.get(w)!.slice(0, 4), ...wings]);
      }
      break;
    }
    case 'BOMB':
      break;
  }

  // Bombs beating target.
  for (let i = 0; i < weightsAsc.length; i++) {
    const w = weightsAsc[i];
    if (groups.get(w)!.length !== 4) continue;
    if (target.type === 'BOMB' && w <= target.mainWeight) continue;
    add(groups.get(w)!.slice(0, 4));
  }

  // Rocket beats everything except another rocket.
  if (groups.has(16) && groups.has(17)) {
    add([groups.get(16)![0], groups.get(17)![0]]);
  }

  return results;
}
