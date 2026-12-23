// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
import { cardWeight, hasExactCards, removeExactCards, sameCard, sortClimbingCards, SPADE_3 } from './climbing';
import { nextSeat } from './hand';
import { analyzePdkPlay, canBeatPdk, findPdkBeatingPlays, type PdkPattern } from './pdk-evaluate';
import { GameError, type Card } from './protocol';

export const PDK = {
  bombBonus: 10,
  fullShutCards: 16,
} as const;

export interface PdkPlayer {
  seat: number;
  cards: Card[];
  playCount: number;
  bombCount: number;
  passed: boolean;
  lastPlayed: Card[];
}

export interface PdkResult {
  winner: number;
  winners: number[];
  bombCounts: Record<number, number>;
  fullShutSeats: number[];
  deltas: Record<number, number>;
  revealed: Record<number, Card[]>;
}

export interface PdkState {
  players: PdkPlayer[];
  firstSeat: number;
  firstPlayDone: boolean;
  turnSeat: number;
  turnSeq: number;
  lastPlay: { seat: number; cards: Card[]; pattern: PdkPattern } | null;
  result: PdkResult | null;
}

export type PdkEvent =
  | { type: 'play'; seat: number; cards: Card[]; pattern: PdkPattern; bombCount: number }
  | { type: 'pass'; seat: number }
  | { type: 'end'; result: PdkResult };

export interface PdkApplied {
  state: PdkState;
  events: PdkEvent[];
}

function clone(state: PdkState): PdkState {
  return {
    ...state,
    players: state.players.map((p) => ({
      ...p,
      cards: p.cards.slice(),
      lastPlayed: p.lastPlayed.slice(),
    })),
    lastPlay: state.lastPlay
      ? {
          seat: state.lastPlay.seat,
          cards: state.lastPlay.cards.slice(),
          pattern: { ...state.lastPlay.pattern },
        }
      : null,
  };
}

function seatsOf(state: PdkState): number[] {
  return state.players.map((p) => p.seat);
}

function nextPlayerIsSingle(state: PdkState, seat: number): boolean {
  const next = nextSeat(seatsOf(state), seat);
  return state.players.find((p) => p.seat === next)!.cards.length === 1;
}

function maxWeight(cards: readonly Card[]): number {
  let max = 0;
  for (let i = 0; i < cards.length; i++) {
    const w = cardWeight(cards[i].rank);
    if (w > max) max = w;
  }
  return max;
}

export function createPdk(options: {
  seats: number[];
  deck: Card[];
  turnSeq?: number;
}): PdkApplied {
  const { seats, deck, turnSeq = 1 } = options;
  if (seats.length !== 3) throw new Error(`Paodekuai requires 3 seats, got ${seats.length}`);
  if (deck.length !== 48) throw new Error(`Paodekuai requires 48 cards, got ${deck.length}`);
  const sortedSeats = seats.slice().sort((a, b) => a - b);
  const players: PdkPlayer[] = sortedSeats.map((seat, i) => ({
    seat,
    cards: sortClimbingCards(deck.slice(i * 16, (i + 1) * 16)),
    playCount: 0,
    bombCount: 0,
    passed: false,
    lastPlayed: [],
  }));
  const starter = players.find((p) => p.cards.some((c) => sameCard(c, SPADE_3)));
  if (!starter) throw new Error('Paodekuai deck must contain Spade 3');
  const state: PdkState = {
    players,
    firstSeat: starter.seat,
    firstPlayDone: false,
    turnSeat: starter.seat,
    turnSeq,
    lastPlay: null,
    result: null,
  };
  return { state, events: [] };
}

export function pdkOptions(
  state: PdkState,
  seat: number,
): {
  isLead: boolean;
  mustPlay: boolean;
  mustContainSpade3: boolean;
  mustPlayMaxSingle: boolean;
  hints: Card[][];
} {
  const player = state.players.find((p) => p.seat === seat);
  const isLead = !state.lastPlay || state.lastPlay.seat === seat;
  const mustContainSpade3 = !state.firstPlayDone && seat === state.firstSeat;
  const mustPlayMaxSingle = nextPlayerIsSingle(state, seat);
  if (!player || state.result) {
    return { isLead, mustPlay: false, mustContainSpade3, mustPlayMaxSingle, hints: [] };
  }
  const hints = findPdkBeatingPlays(
    player.cards,
    isLead ? null : state.lastPlay!.pattern,
    {
      mustContain: mustContainSpade3 ? SPADE_3 : undefined,
      nextPlayerSingle: mustPlayMaxSingle,
    },
  );
  return {
    isLead,
    mustPlay: isLead || hints.length > 0,
    mustContainSpade3,
    mustPlayMaxSingle,
    hints,
  };
}

export function applyPdkPlay(
  current: PdkState,
  seat: number,
  cards: readonly Card[],
): PdkApplied {
  if (current.result) throw new GameError('INVALID_ACTION');
  if (current.turnSeat !== seat) throw new GameError('NOT_YOUR_TURN');

  const playerOrig = current.players.find((p) => p.seat === seat);
  if (!playerOrig || !hasExactCards(playerOrig.cards, cards)) {
    throw new GameError('INVALID_PLAY');
  }

  if (!current.firstPlayDone && !cards.some((c) => sameCard(c, SPADE_3))) {
    throw new GameError('INVALID_PLAY');
  }

  const activeTarget =
    current.lastPlay && current.lastPlay.seat !== seat ? current.lastPlay.pattern : null;
  const isLastHand = cards.length === playerOrig.cards.length;
  const pattern = analyzePdkPlay(cards, !activeTarget && isLastHand);
  if (!pattern) throw new GameError('INVALID_PLAY');
  if (activeTarget && !canBeatPdk(pattern, activeTarget)) {
    throw new GameError('INVALID_PLAY');
  }

  if (pattern.type === 'SINGLE' && nextPlayerIsSingle(current, seat)) {
    if (cardWeight(cards[0].rank) !== maxWeight(playerOrig.cards)) {
      throw new GameError('INVALID_PLAY');
    }
  }

  const state = clone(current);
  const player = state.players.find((p) => p.seat === seat)!;
  const sortedCards = sortClimbingCards(cards);

  if (!activeTarget) {
    for (let i = 0; i < state.players.length; i++) {
      state.players[i].passed = false;
      state.players[i].lastPlayed = [];
    }
  }
  player.passed = false;
  player.lastPlayed = sortedCards;
  player.cards = removeExactCards(player.cards, sortedCards);
  player.playCount++;
  state.firstPlayDone = true;
  state.lastPlay = { seat, cards: sortedCards, pattern };

  if (pattern.type === 'BOMB') {
    player.bombCount++;
  }

  const events: PdkEvent[] = [
    { type: 'play', seat, cards: sortedCards, pattern, bombCount: player.bombCount },
  ];

  if (player.cards.length === 0) {
    const deltas: Record<number, number> = {};
    const bombCounts: Record<number, number> = {};
    const fullShutSeats: number[] = [];
    const revealed: Record<number, Card[]> = {};
    let totalLoss = 0;

    for (let i = 0; i < state.players.length; i++) {
      const p = state.players[i];
      bombCounts[p.seat] = p.bombCount;
      deltas[p.seat] = 0;
    }

    for (let i = 0; i < state.players.length; i++) {
      const p = state.players[i];
      if (p.seat === seat) continue;
      const rem = p.cards.length;
      const loss = rem === 1 ? 0 : rem === PDK.fullShutCards ? rem * 2 : rem;
      if (rem === PDK.fullShutCards) fullShutSeats.push(p.seat);
      deltas[p.seat] -= loss;
      totalLoss += loss;
      revealed[p.seat] = p.cards.slice();
    }
    deltas[seat] += totalLoss;

    // Bomb bonus settlement: each bomb awards +2*bombBonus to bomber, -bombBonus to each other player.
    for (let i = 0; i < state.players.length; i++) {
      const bomber = state.players[i];
      if (bomber.bombCount === 0) continue;
      const bonus = bomber.bombCount * PDK.bombBonus;
      for (let j = 0; j < state.players.length; j++) {
        const other = state.players[j];
        deltas[other.seat] += other.seat === bomber.seat ? 2 * bonus : -bonus;
      }
    }

    state.result = {
      winner: seat,
      winners: [seat],
      bombCounts,
      fullShutSeats,
      deltas,
      revealed,
    };
    state.turnSeat = -1;
    state.turnSeq++;
    events.push({ type: 'end', result: state.result });
  } else {
    state.turnSeat = nextSeat(seatsOf(state), seat);
    state.turnSeq++;
  }

  return { state, events };
}

export function applyPdkPass(current: PdkState, seat: number): PdkApplied {
  if (current.result) throw new GameError('INVALID_ACTION');
  if (current.turnSeat !== seat) throw new GameError('NOT_YOUR_TURN');
  if (!current.lastPlay || current.lastPlay.seat === seat) throw new GameError('INVALID_ACTION');

  const opts = pdkOptions(current, seat);
  if (opts.mustPlay) throw new GameError('MUST_PLAY');

  const state = clone(current);
  const player = state.players.find((p) => p.seat === seat)!;
  player.passed = true;
  player.lastPlayed = [];

  const next = nextSeat(seatsOf(state), seat);
  if (next === state.lastPlay!.seat) {
    state.lastPlay = null;
    for (let i = 0; i < state.players.length; i++) {
      state.players[i].passed = false;
      state.players[i].lastPlayed = [];
    }
  }
  state.turnSeat = next;
  state.turnSeq++;
  return { state, events: [{ type: 'pass', seat }] };
}

export type PdkAutoAction =
  | { type: 'play'; cards: Card[] }
  | { type: 'pass' };

export function autoPdkAction(state: PdkState): PdkAutoAction {
  const opts = pdkOptions(state, state.turnSeat);
  if (opts.hints.length > 0) {
    return { type: 'play', cards: opts.hints[0] };
  }
  return { type: 'pass' };
}
