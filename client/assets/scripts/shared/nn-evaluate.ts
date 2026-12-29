// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
import type { Card, NnMode } from './protocol';

export const NN_ROB_CHOICES = [0, 1, 2, 3, 4] as const;
export const NN_BET_CHOICES = [1, 2, 3, 5] as const;

export type NnRob = (typeof NN_ROB_CHOICES)[number];
export type NnBet = (typeof NN_BET_CHOICES)[number];
export type NnType = 'niu' | 'wuhua' | 'bomb' | 'wuxiao';

export interface NnHand {
  /** 'niu' covers 无牛 (niu 0) through 牛牛 (niu 10). */
  type: NnType;
  niu: number;
  multiplier: number;
  split: [Card[], Card[]];
  top: Card;
}

export const NN_NIU_NAMES = [
  '无牛', '牛一', '牛二', '牛三', '牛四', '牛五', '牛六', '牛七', '牛八', '牛九', '牛牛',
];
export const NN_SPECIAL_NAMES = { wuhua: '五花牛', bomb: '炸弹牛', wuxiao: '五小牛' };
export const NN_SPECIAL_MULTIPLIERS = {
  classic: { wuhua: 5, bomb: 6, wuxiao: 8 },
  crazy: { wuhua: 12, bomb: 15, wuxiao: 20 },
} as const;

export function nnName(hand: { type: NnType; niu: number }): string {
  return hand.type === 'niu' ? NN_NIU_NAMES[hand.niu] : NN_SPECIAL_NAMES[hand.type];
}

export function nnNiuMultiplier(niu: number, mode: NnMode): number {
  if (mode === 'crazy') return niu || 1;
  if (niu === 10) return 4;
  if (niu === 9) return 3;
  return niu >= 7 ? 2 : 1;
}

/** A counts as the lowest card. */
const order = (card: Card) => (card.rank === 14 ? 1 : card.rank);
const points = (card: Card) => Math.min(order(card), 10);
/** Higher rank first; for equal ranks ♠ (0) > ♥ > ♣ > ♦ (3). */
const byStrength = (a: Card, b: Card) => order(b) - order(a) || a.suit - b.suit;

const sum = (cards: Card[]) => cards.reduce((total, card) => total + points(card), 0);

function findSplit(cards: Card[]): { niu: number; split: [Card[], Card[]] } {
  for (let i = 0; i < 3; i++) {
    for (let j = i + 1; j < 4; j++) {
      for (let k = j + 1; k < 5; k++) {
        const three = [cards[i], cards[j], cards[k]];
        if (sum(three) % 10) continue;
        const two = cards.filter((card) => !three.includes(card));
        // Every valid split leaves the same remainder, so the first one is the best.
        return { niu: sum(two) % 10 || 10, split: [three, two] };
      }
    }
  }
  return { niu: 0, split: [cards.slice(0, 3), cards.slice(3)] };
}

export function evaluateNn(cards: readonly Card[], mode: NnMode): NnHand {
  const sorted = cards.slice().sort(byStrength);
  const top = sorted[0];
  const { niu, split } = findSplit(sorted);
  const quad = sorted.filter((card) => card.rank === sorted[2].rank);
  const type: NnType =
    sorted.every((card) => order(card) < 5) && sum(sorted) <= 10
      ? 'wuxiao'
      : quad.length === 4
        ? 'bomb'
        : sorted.every((card) => card.rank >= 11 && card.rank <= 13)
          ? 'wuhua'
          : 'niu';
  return {
    type,
    niu,
    multiplier: type === 'niu' ? nnNiuMultiplier(niu, mode) : NN_SPECIAL_MULTIPLIERS[mode][type],
    split: type === 'bomb' ? [quad, sorted.filter((card) => !quad.includes(card))] : split,
    top,
  };
}

const strength = (hand: NnHand) =>
  hand.type === 'niu' ? hand.niu : 10 + { wuhua: 1, bomb: 2, wuxiao: 3 }[hand.type];

/** Positive when `a` beats `b`. Hands dealt from one deck never tie. */
export function compareNn(a: NnHand, b: NnHand): number {
  return (
    strength(a) - strength(b) ||
    (a.type === 'bomb' ? order(a.split[0][0]) - order(b.split[0][0]) : 0) ||
    -byStrength(a.top, b.top)
  );
}
