// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
import type { HandCards } from './protocol';

export const CATEGORY = {
  HIGH: 1,
  PAIR: 2,
  STRAIGHT: 3,
  FLUSH: 4,
  STRAIGHT_FLUSH: 5,
  TRIPLE: 6,
} as const;

export type Evaluation = { category: number; ranks: number[] };

/** `ranks` is ordered so that lexicographic comparison within a category is correct. */
export function evaluate(cards: HandCards): Evaluation {
  const [a, b, c] = cards.map((card) => card.rank).sort((x, y) => y - x);
  const flush = cards[0].suit === cards[1].suit && cards[1].suit === cards[2].suit;

  if (a === c) return { category: CATEGORY.TRIPLE, ranks: [a] };

  const a23 = a === 14 && b === 3 && c === 2;
  if (a23 || (a - b === 1 && b - c === 1)) {
    return { category: flush ? CATEGORY.STRAIGHT_FLUSH : CATEGORY.STRAIGHT, ranks: [a23 ? 3 : a] };
  }
  if (flush) return { category: CATEGORY.FLUSH, ranks: [a, b, c] };
  if (a === b) return { category: CATEGORY.PAIR, ranks: [a, c] };
  if (b === c) return { category: CATEGORY.PAIR, ranks: [b, a] };
  return { category: CATEGORY.HIGH, ranks: [a, b, c] };
}

/** 2-3-5 of mixed suits. */
export function is235(cards: HandCards): boolean {
  const { category, ranks } = evaluate(cards);
  return category === CATEGORY.HIGH && ranks[0] === 5 && ranks[1] === 3 && ranks[2] === 2;
}
