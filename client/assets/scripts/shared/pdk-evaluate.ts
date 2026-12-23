// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
import { cardWeight, groupByWeight, sameCard, sortClimbingCards } from './climbing';
import { encodeCard, type Card } from './protocol';

export type PdkPatternType =
  | 'SINGLE'
  | 'PAIR'
  | 'STRAIGHT'
  | 'STRAIGHT_PAIR'
  | 'TRIPLE_TWO'
  | 'AIRPLANE_TWO'
  | 'BOMB';

export interface PdkPattern {
  type: PdkPatternType;
  mainWeight: number;
  length: number;
  cardCount: number;
}

export const PDK_PATTERN_NAMES: Record<PdkPatternType, string> = {
  SINGLE: '单张',
  PAIR: '对子',
  STRAIGHT: '顺子',
  STRAIGHT_PAIR: '连对',
  TRIPLE_TWO: '三带二',
  AIRPLANE_TWO: '飞机',
  BOMB: '炸弹',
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

/** Evaluates a 16-card Paodekuai play. `isLastHand` allows short wings when leading out all remaining cards. */
export function analyzePdkPlay(cards: readonly Card[], isLastHand = false): PdkPattern | null {
  const n = cards.length;
  if (n === 0) return null;
  const counts = countMap(cards);
  const weights = Array.from(counts.keys()).sort((a, b) => a - b);

  if (n === 1) {
    return { type: 'SINGLE', mainWeight: weights[0], length: 1, cardCount: 1 };
  }

  if (n === 2) {
    if (weights.length === 1) {
      return { type: 'PAIR', mainWeight: weights[0], length: 1, cardCount: 2 };
    }
    return null;
  }

  if (n === 4 && weights.length === 1) {
    return { type: 'BOMB', mainWeight: weights[0], length: 1, cardCount: 4 };
  }

  // Last-hand short triple (3 cards or 3+1).
  if (isLastHand && (n === 3 || n === 4)) {
    for (let i = 0; i < weights.length; i++) {
      if (counts.get(weights[i])! >= 3) {
        return { type: 'TRIPLE_TWO', mainWeight: weights[i], length: 1, cardCount: n };
      }
    }
  }

  // Triple with two arbitrary cards (including 4+1 treated as 3+2).
  if (n === 5) {
    for (let i = weights.length - 1; i >= 0; i--) {
      if (counts.get(weights[i])! >= 3) {
        return { type: 'TRIPLE_TWO', mainWeight: weights[i], length: 1, cardCount: 5 };
      }
    }
  }

  // Straight: >= 5 consecutive singles up to A (weight 14).
  if (n >= 5 && weights.length === n && weights[weights.length - 1] <= 14 && isConsecutive(weights)) {
    return { type: 'STRAIGHT', mainWeight: weights[weights.length - 1], length: n, cardCount: n };
  }

  // Straight pairs: >= 2 consecutive pairs up to A (weight 14).
  if (n >= 4 && n % 2 === 0 && weights.length === n / 2 && weights[weights.length - 1] <= 14) {
    let allPairs = true;
    for (let i = 0; i < weights.length; i++) {
      if (counts.get(weights[i]) !== 2) {
        allPairs = false;
        break;
      }
    }
    if (allPairs && isConsecutive(weights)) {
      return {
        type: 'STRAIGHT_PAIR',
        mainWeight: weights[weights.length - 1],
        length: weights.length,
        cardCount: n,
      };
    }
  }

  // Airplane with wings: k >= 2 consecutive triples (<= A) + 2k arbitrary wings (or <= 2k when leading last hand).
  const triples: number[] = [];
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i];
    if (w <= 14 && counts.get(w)! >= 3) triples.push(w);
  }
  let bestPlane: PdkPattern | null = null;
  for (let start = 0; start < triples.length; start++) {
    let end = start;
    while (end + 1 < triples.length && triples[end + 1] === triples[end] + 1) {
      end++;
    }
    for (let i = start; i <= end; i++) {
      for (let j = i + 1; j <= end; j++) {
        const k = j - i + 1;
        const ok = isLastHand ? n >= 3 * k && n <= 5 * k : n === 5 * k;
        if (!ok) continue;
        const cand: PdkPattern = {
          type: 'AIRPLANE_TWO',
          mainWeight: triples[j],
          length: k,
          cardCount: n,
        };
        if (
          !bestPlane ||
          cand.length > bestPlane.length ||
          (cand.length === bestPlane.length && cand.mainWeight > bestPlane.mainWeight)
        ) {
          bestPlane = cand;
        }
      }
    }
    start = end;
  }

  return bestPlane;
}

export function canBeatPdk(play: PdkPattern, target: PdkPattern): boolean {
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

function playKey(cards: readonly Card[]): string {
  return cards.map(encodeCard).sort((a, b) => a - b).join(',');
}

function pickAnyCards(
  groups: Map<number, Card[]>,
  weightsAsc: number[],
  used: Map<number, number>,
  needed: number,
  mustInclude?: Card,
): Card[] | null {
  const picked: Card[] = [];
  if (mustInclude) {
    const mw = cardWeight(mustInclude.rank);
    const bucket = groups.get(mw) ?? [];
    if (bucket.some((c) => sameCard(c, mustInclude))) {
      picked.push(mustInclude);
      used.set(mw, (used.get(mw) ?? 0) + 1);
    }
  }
  // Prefer smaller cards from non-bomb groups first, then bombs only if still short.
  for (const targetLen of [1, 2, 3, 4]) {
    for (let i = 0; i < weightsAsc.length && picked.length < needed; i++) {
      const w = weightsAsc[i];
      const bucket = groups.get(w)!;
      if (bucket.length !== targetLen) continue;
      // Skip cards already used by the body (and exclude `mustInclude` explicitly if picked above).
      let remainingSkip = used.get(w) ?? 0;
      const mw = mustInclude ? cardWeight(mustInclude.rank) : -1;
      const pickedMustHere = w === mw && picked.length > 0 && sameCard(picked[0], mustInclude!);
      if (pickedMustHere && remainingSkip > 0) remainingSkip--;
      for (let j = 0; j < bucket.length && picked.length < needed; j++) {
        const card = bucket[j];
        if (pickedMustHere && sameCard(card, mustInclude!)) continue;
        if (remainingSkip > 0) {
          remainingSkip--;
          continue;
        }
        picked.push(card);
      }
    }
    if (picked.length >= needed) break;
  }
  return picked.length === needed ? picked : null;
}

export interface PdkHintOptions {
  mustContain?: Card;
  nextPlayerSingle: boolean;
}

/** Finds all legal beating plays (or lead suggestions) respecting ♠3 and single-card top rule. */
export function findPdkBeatingPlays(
  hand: readonly Card[],
  target: PdkPattern | null,
  opts: PdkHintOptions,
): Card[][] {
  if (hand.length === 0) return [];
  const sorted = sortClimbingCards(hand);
  const groups = groupByWeight(sorted);
  const weightsAsc = Array.from(groups.keys()).sort((a, b) => a - b);
  const maxHandWeight = weightsAsc[weightsAsc.length - 1];
  const results: Card[][] = [];
  const seen = new Set<string>();

  const add = (cards: Card[], patternType: PdkPatternType) => {
    if (opts.mustContain && !cards.some((c) => sameCard(c, opts.mustContain!))) return;
    if (opts.nextPlayerSingle && patternType === 'SINGLE') {
      if (cardWeight(cards[0].rank) !== maxHandWeight) return;
    }
    const k = playKey(cards);
    if (!seen.has(k)) {
      seen.add(k);
      results.push(sortClimbingCards(cards));
    }
  };

  if (!target) {
    // Check if entire hand can be played in one go (including short wings).
    const allPat = analyzePdkPlay(sorted, true);
    if (allPat) add(sorted, allPat.type);

    if (opts.mustContain) {
      const m = opts.mustContain;
      const mw = cardWeight(m.rank);
      const bucket = groups.get(mw)!;
      // Single with mustContain
      add([m], 'SINGLE');
      // Pair with mustContain
      if (bucket.length >= 2) {
        const other = bucket.find((c) => !sameCard(c, m))!;
        add([m, other], 'PAIR');
      }
      // Straights containing mw
      const seqWeights = weightsAsc.filter((w) => w <= 14);
      for (let i = 0; i < seqWeights.length; i++) {
        for (let len = 5; i + len - 1 < seqWeights.length; len++) {
          const slice = seqWeights.slice(i, i + len);
          if (!isConsecutive(slice) || slice.indexOf(mw) === -1) continue;
          const cards = slice.map((w) => (w === mw ? m : groups.get(w)![0]));
          add(cards, 'STRAIGHT');
          break;
        }
      }
      // Straight pairs (>= 2) containing mw
      const pairWeights = weightsAsc.filter((w) => w <= 14 && groups.get(w)!.length >= 2);
      for (let i = 0; i < pairWeights.length; i++) {
        if (i + 1 >= pairWeights.length || pairWeights[i + 1] !== pairWeights[i] + 1) continue;
        if (pairWeights[i] !== mw && pairWeights[i + 1] !== mw) continue;
        const pickPair = (w: number) => {
          const b = groups.get(w)!;
          if (w !== mw) return b.slice(0, 2);
          return [m, b.find((c) => !sameCard(c, m))!];
        };
        add([...pickPair(pairWeights[i]), ...pickPair(pairWeights[i + 1])], 'STRAIGHT_PAIR');
      }
      // Triple with 2 wings (using mw either in body or as wing)
      for (let i = 0; i < weightsAsc.length; i++) {
        const w = weightsAsc[i];
        const b = groups.get(w)!;
        if (b.length < 3) continue;
        const body = w === mw ? [m, ...b.filter((c) => !sameCard(c, m)).slice(0, 2)] : b.slice(0, 3);
        const used = new Map<number, number>([[w, 3]]);
        const wings = pickAnyCards(groups, weightsAsc, used, 2, w === mw ? undefined : m);
        if (wings) add([...body, ...wings], 'TRIPLE_TWO');
      }
      // Bomb containing mw
      if (bucket.length === 4) {
        add(bucket.slice(0, 4), 'BOMB');
      }
      return results;
    }

    if (opts.nextPlayerSingle) {
      // Offer non-single plays first, then the required highest single.
      for (let i = 0; i < weightsAsc.length; i++) {
        const w = weightsAsc[i];
        if (groups.get(w)!.length === 2) add(groups.get(w)!.slice(0, 2), 'PAIR');
      }
      for (let i = 0; i < weightsAsc.length; i++) {
        const w = weightsAsc[i];
        if (groups.get(w)!.length === 3) {
          const used = new Map<number, number>([[w, 3]]);
          const wings = pickAnyCards(groups, weightsAsc, used, 2);
          if (wings) add([...groups.get(w)!.slice(0, 3), ...wings], 'TRIPLE_TWO');
        }
      }
      for (let i = 0; i < weightsAsc.length; i++) {
        const w = weightsAsc[i];
        if (groups.get(w)!.length === 4) add(groups.get(w)!.slice(0, 4), 'BOMB');
      }
      add([groups.get(maxHandWeight)![0]], 'SINGLE');
      return results;
    }

    // Standard lead hints
    for (const size of [1, 2, 3, 4]) {
      for (let i = 0; i < weightsAsc.length; i++) {
        const w = weightsAsc[i];
        if (groups.get(w)!.length !== size) continue;
        if (size === 1) add([groups.get(w)![0]], 'SINGLE');
        else if (size === 2) add(groups.get(w)!.slice(0, 2), 'PAIR');
        else if (size === 3) {
          const used = new Map<number, number>([[w, 3]]);
          const wings = pickAnyCards(groups, weightsAsc, used, 2);
          if (wings) add([...groups.get(w)!.slice(0, 3), ...wings], 'TRIPLE_TWO');
        } else {
          add(groups.get(w)!.slice(0, 4), 'BOMB');
        }
      }
    }
    if (results.length === 0) add([sorted[sorted.length - 1]], 'SINGLE');
    return results;
  }

  const minMain = target.mainWeight + 1;
  switch (target.type) {
    case 'SINGLE': {
      if (opts.nextPlayerSingle) {
        if (maxHandWeight >= minMain) {
          add([groups.get(maxHandWeight)![0]], 'SINGLE');
        }
      } else {
        for (const size of [1, 2, 3, 4]) {
          for (let i = 0; i < weightsAsc.length; i++) {
            const w = weightsAsc[i];
            if (w < minMain || groups.get(w)!.length !== size) continue;
            add([groups.get(w)![0]], 'SINGLE');
          }
        }
      }
      break;
    }
    case 'PAIR': {
      for (const size of [2, 3, 4]) {
        for (let i = 0; i < weightsAsc.length; i++) {
          const w = weightsAsc[i];
          if (w < minMain || groups.get(w)!.length !== size) continue;
          add(groups.get(w)!.slice(0, 2), 'PAIR');
        }
      }
      break;
    }
    case 'STRAIGHT': {
      const len = target.length;
      for (let start = 3; start + len - 1 <= 14; start++) {
        const end = start + len - 1;
        if (end < minMain) continue;
        let ok = true;
        for (let w = start; w <= end; w++) {
          if (!groups.has(w)) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        const cards: Card[] = [];
        for (let w = start; w <= end; w++) cards.push(groups.get(w)![0]);
        add(cards, 'STRAIGHT');
      }
      break;
    }
    case 'STRAIGHT_PAIR': {
      const len = target.length;
      for (let start = 3; start + len - 1 <= 14; start++) {
        const end = start + len - 1;
        if (end < minMain) continue;
        let ok = true;
        for (let w = start; w <= end; w++) {
          if ((groups.get(w)?.length ?? 0) < 2) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        const cards: Card[] = [];
        for (let w = start; w <= end; w++) {
          const b = groups.get(w)!;
          cards.push(b[0], b[1]);
        }
        add(cards, 'STRAIGHT_PAIR');
      }
      break;
    }
    case 'TRIPLE_TWO': {
      for (const size of [3, 4]) {
        for (let i = 0; i < weightsAsc.length; i++) {
          const w = weightsAsc[i];
          if (w < minMain || groups.get(w)!.length !== size) continue;
          const used = new Map<number, number>([[w, 3]]);
          const wings = pickAnyCards(groups, weightsAsc, used, 2);
          if (wings) add([...groups.get(w)!.slice(0, 3), ...wings], 'TRIPLE_TWO');
        }
      }
      break;
    }
    case 'AIRPLANE_TWO': {
      const len = target.length;
      for (let start = 3; start + len - 1 <= 14; start++) {
        const end = start + len - 1;
        if (end < minMain) continue;
        let ok = true;
        for (let w = start; w <= end; w++) {
          if ((groups.get(w)?.length ?? 0) < 3) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        const body: Card[] = [];
        const used = new Map<number, number>();
        for (let w = start; w <= end; w++) {
          used.set(w, 3);
          const b = groups.get(w)!;
          body.push(b[0], b[1], b[2]);
        }
        const wings = pickAnyCards(groups, weightsAsc, used, 2 * len);
        if (wings) add([...body, ...wings], 'AIRPLANE_TWO');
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
    add(groups.get(w)!.slice(0, 4), 'BOMB');
  }

  return results;
}
