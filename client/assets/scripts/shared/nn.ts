// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
import type { RandomInt } from './cards';
import {
  compareNn,
  evaluateNn,
  NN_BET_CHOICES,
  NN_ROB_CHOICES,
  type NnBet,
  type NnHand,
  type NnRob,
  type NnType,
} from './nn-evaluate';
import { GameError, type Card, type NnMode } from './protocol';

/** Milliseconds. Leave a small margin for the state patch after each animation. */
export const NN_PACING = {
  dealStep: 40, flight: 200, hop: 80, pulse: 180, hold: 300, margin: 100,
};
export const nnDealMs = (count: number, rounds = 4) =>
  (rounds * count - 1) * NN_PACING.dealStep + NN_PACING.flight + NN_PACING.margin;
export const nnHops = (tied: number) => tied > 1 ? Math.max(6, tied * 2) : 0;
export const nnBankerMs = (tied: number) =>
  nnHops(tied) * NN_PACING.hop + 2 * NN_PACING.pulse + NN_PACING.hold + NN_PACING.margin;

/** 'deal' waits for the post-bet deal. */
export type NnStage = 'rob' | 'bet' | 'deal' | 'show' | 'done';

export interface NnPlayer {
  seat: number;
  cards: Card[];
  /** -1 while undecided. */
  rob: number;
  /** 0 while undecided; the banker never bets. */
  bet: number;
  shown: boolean;
}

export interface NnState {
  stage: NnStage;
  mode: NnMode;
  deck: Card[];
  players: NnPlayer[];
  bankerSeat: number;
  robMultiplier: number;
}

export type NnAction =
  | { type: 'rob'; score: NnRob }
  | { type: 'bet'; factor: NnBet }
  | { type: 'show' };

export interface NnResultHand {
  seat: number;
  cards: Card[];
  type: NnType;
  niu: number;
  multiplier: number;
}

export interface NnResult {
  bankerSeat: number;
  robMultiplier: number;
  bets: Record<number, number>;
  deltas: Record<number, number>;
  hands: NnResultHand[];
}

/** Only robbing players see four cards before betting. */
export function createNn(options: { seats: number[]; deck: Card[]; mode: NnMode; bankerSeat?: number }): NnState {
  const { bankerSeat } = options;
  if (bankerSeat !== undefined && !options.seats.includes(bankerSeat)) throw new GameError('INVALID_TARGET');
  const deck = options.deck.slice();
  return {
    stage: bankerSeat === undefined ? 'rob' : 'bet',
    mode: options.mode,
    players: options.seats.map((seat) => ({
      seat,
      cards: bankerSeat === undefined ? deck.splice(0, 4) : [],
      rob: -1,
      bet: 0,
      shown: false,
    })),
    deck,
    bankerSeat: bankerSeat ?? -1,
    robMultiplier: bankerSeat === undefined ? 0 : 1,
  };
}

function update(state: NnState, seat: number, patch: Partial<NnPlayer>): NnState {
  return {
    ...state,
    players: state.players.map((p) => (p.seat === seat ? { ...p, ...patch } : p)),
  };
}

export function applyNnRob(
  state: NnState,
  seat: number,
  score: NnRob,
  randomInt: RandomInt,
): NnState {
  const player = state.players.find((p) => p.seat === seat);
  if (state.stage !== 'rob' || player?.rob !== -1 || !NN_ROB_CHOICES.includes(score)) {
    throw new GameError('INVALID_BID');
  }
  const next = update(state, seat, { rob: score });
  if (next.players.some((p) => p.rob < 0)) return next;
  // When nobody robs, everyone ties at 0 and the banker plays at x1.
  const highest = Math.max(...next.players.map((p) => p.rob));
  const tied = next.players.filter((p) => p.rob === highest);
  return {
    ...next,
    stage: 'bet',
    bankerSeat: tied[tied.length > 1 ? randomInt(tied.length) : 0].seat,
    robMultiplier: highest || 1,
  };
}

export function applyNnBet(state: NnState, seat: number, factor: NnBet): NnState {
  const player = state.players.find((p) => p.seat === seat);
  if (
    state.stage !== 'bet' ||
    player?.bet !== 0 ||
    seat === state.bankerSeat ||
    !NN_BET_CHOICES.includes(factor)
  ) {
    throw new GameError('INVALID_AMOUNT');
  }
  const next = update(state, seat, { bet: factor });
  const waiting = next.players.some((p) => p.seat !== next.bankerSeat && !p.bet);
  return waiting ? next : { ...next, stage: 'deal' };
}

export function dealNnFifth(state: NnState): NnState {
  if (state.stage !== 'deal') throw new GameError('INVALID_ACTION');
  const deck = state.deck.slice();
  const players = state.players.map((p) => ({ ...p, cards: p.cards.length ? p.cards : deck.splice(0, 4) }));
  return {
    ...state,
    stage: 'show',
    players: players.map((p) => ({ ...p, cards: [...p.cards, ...deck.splice(0, 1)] })),
    deck,
  };
}

export function applyNnShow(state: NnState, seat: number): NnState {
  const player = state.players.find((p) => p.seat === seat);
  if (state.stage !== 'show' || !player || player.shown) throw new GameError('INVALID_ACTION');
  const next = update(state, seat, { shown: true });
  return next.players.some((p) => !p.shown) ? next : { ...next, stage: 'done' };
}

/** The timeout action for `seat`, or null when it has nothing left to do in this stage. */
export function autoNnAction(state: NnState, seat: number): NnAction | null {
  const player = state.players.find((p) => p.seat === seat);
  if (!player) return null;
  if (state.stage === 'rob' && player.rob < 0) return { type: 'rob', score: 0 };
  if (state.stage === 'bet' && !player.bet && seat !== state.bankerSeat) {
    return { type: 'bet', factor: 1 };
  }
  if (state.stage === 'show' && !player.shown) return { type: 'show' };
  return null;
}

/** Each idle player settles against the banker alone; the base stake is not included. */
export function settleNn(state: NnState): NnResult {
  if (state.stage !== 'done') throw new GameError('INVALID_ACTION');
  const evaluated = new Map<number, NnHand>(
    state.players.map((p) => [p.seat, evaluateNn(p.cards, state.mode)]),
  );
  const banker = evaluated.get(state.bankerSeat)!;
  const deltas: Record<number, number> = { [state.bankerSeat]: 0 };
  const bets: Record<number, number> = {};
  for (const player of state.players) {
    if (player.seat === state.bankerSeat) continue;
    const hand = evaluated.get(player.seat)!;
    const won = compareNn(hand, banker) > 0;
    const amount = state.robMultiplier * player.bet * (won ? hand : banker).multiplier;
    deltas[player.seat] = won ? amount : -amount;
    deltas[state.bankerSeat] -= deltas[player.seat];
    bets[player.seat] = player.bet;
  }
  return {
    bankerSeat: state.bankerSeat,
    robMultiplier: state.robMultiplier,
    bets,
    deltas,
    hands: state.players.map((p) => {
      const { type, niu, multiplier } = evaluated.get(p.seat)!;
      return { seat: p.seat, cards: p.cards, type, niu, multiplier };
    }),
  };
}
