// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
import type { Card, Rank } from './protocol';

export const SMALL_JOKER: Card = { suit: 0, rank: 15 };
export const BIG_JOKER: Card = { suit: 1, rank: 16 };
export const SPADE_3: Card = { suit: 0, rank: 3 };

/** Climbing game rank ordering: 3..A -> 3..14, 2 -> 15, Small Joker -> 16, Big Joker -> 17. */
export function cardWeight(rank: Rank): number {
  if (rank === 2) return 15;
  if (rank === 15) return 16;
  if (rank === 16) return 17;
  return rank;
}

export function sameCard(a: Card, b: Card): boolean {
  return a.suit === b.suit && a.rank === b.rank;
}

/** Sorts cards descending by climbing weight, then suit ascending. */
export function sortClimbingCards(cards: readonly Card[]): Card[] {
  return cards
    .slice()
    .sort((a, b) => cardWeight(b.rank) - cardWeight(a.rank) || a.suit - b.suit);
}

export function groupByWeight(cards: readonly Card[]): Map<number, Card[]> {
  const groups = new Map<number, Card[]>();
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    const w = cardWeight(card.rank);
    let bucket = groups.get(w);
    if (!bucket) {
      bucket = [];
      groups.set(w, bucket);
    }
    bucket.push(card);
  }
  return groups;
}

/** Checks that every card in `subset` exists in `hand` with exact multiplicity (no duplicates forged). */
export function hasExactCards(hand: readonly Card[], subset: readonly Card[]): boolean {
  if (subset.length === 0 || subset.length > hand.length) return false;
  const used = new Array<boolean>(hand.length).fill(false);
  for (let i = 0; i < subset.length; i++) {
    const target = subset[i];
    let found = false;
    for (let j = 0; j < hand.length; j++) {
      if (!used[j] && sameCard(hand[j], target)) {
        used[j] = true;
        found = true;
        break;
      }
    }
    if (!found) return false;
  }
  return true;
}

/** Removes one exact copy of each card in `subset` from `hand` and returns a new array. */
export function removeExactCards(hand: readonly Card[], subset: readonly Card[]): Card[] {
  const used = new Array<boolean>(hand.length).fill(false);
  for (let i = 0; i < subset.length; i++) {
    const target = subset[i];
    for (let j = 0; j < hand.length; j++) {
      if (!used[j] && sameCard(hand[j], target)) {
        used[j] = true;
        break;
      }
    }
  }
  const rest: Card[] = [];
  for (let j = 0; j < hand.length; j++) {
    if (!used[j]) rest.push(hand[j]);
  }
  return rest;
}
