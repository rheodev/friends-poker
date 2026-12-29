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

export function shuffleDeck(cards: readonly Card[], randomInt: RandomInt): Card[] {
  const deck = cards.slice();
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck;
}

export function shuffle(randomInt: RandomInt): Card[] {
  return shuffleDeck(createDeck(), randomInt);
}

/** Standard 54-card Dou Dizhu deck including Small Joker and Big Joker. */
export function createDdzDeck(): Card[] {
  return [...createDeck(), { suit: 0, rank: 15 }, { suit: 1, rank: 16 }];
}

/** Standard 48-card 16-card Paodekuai deck (removes heart/club/diamond 2 and spade A). */
export function createPdkDeck(): Card[] {
  return createDeck().filter(
    (card) => !(card.rank === 2 && card.suit !== 0) && !(card.rank === 14 && card.suit === 0),
  );
}

/** 52-card deck for Niu Niu. */
export function createNnDeck(): Card[] {
  return createDeck();
}
