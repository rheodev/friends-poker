// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
import type { Card, Rank, Suit } from './protocol';

export type RandomInt = (maxExclusive: number) => number;

export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (let suit = 0; suit < 4; suit++) {
    for (let rank = 2; rank <= 14; rank++) deck.push({ suit: suit as Suit, rank: rank as Rank });
  }
  return deck;
}

export function shuffle(randomInt: RandomInt): Card[] {
  const deck = createDeck();
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}
