// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
import { duel, showdown } from './compare';
import {
  ANTE,
  GameError,
  LEVELS,
  MAX_ROUND,
  MAX_SEATS,
  zjhLevels,
  type Action,
  type Card,
  type HandCards,
} from './protocol';

export interface HandPlayer {
  seat: number;
  cards: HandCards;
  status: 'active' | 'folded' | 'lost';
  looked: boolean;
  bet: number;
}

export interface HandResult {
  reason: 'last' | 'showdown';
  winners: number[];
  /** Net score change per participating seat; always sums to zero. */
  deltas: Record<number, number>;
  /** Active seats at settlement: all on showdown, the winner otherwise. */
  revealed: Record<number, HandCards>;
}

export interface HandState {
  players: HandPlayer[];
  dealerSeat: number;
  firstSeat: number;
  turnSeat: number;
  turnSeq: number;
  round: number;
  level: number;
  pot: number;
  rule235: boolean;
  maxLevel: number;
  maxRound: number;
  result: HandResult | null;
}

export type HandEvent =
  | { type: 'look'; seat: number }
  | { type: 'call' | 'raise'; seat: number; amount: number; level: number }
  | { type: 'compare'; seat: number; targetSeat: number; amount: number; winnerSeat: number }
  | { type: 'fold'; seat: number }
  | { type: 'end'; result: HandResult };

export type Applied = { state: HandState; events: HandEvent[] };

/** Clockwise distance from `from` to `to`, in 1..MAX_SEATS. */
const distance = (from: number, to: number) => (to - from + MAX_SEATS) % MAX_SEATS || MAX_SEATS;

/** First of `seats` clockwise after `from`. */
export function nextSeat(seats: number[], from: number): number {
  return seats.reduce((best, seat) => (distance(from, seat) < distance(from, best) ? seat : best));
}

export function createHand(options: {
  seats: number[];
  dealerSeat: number;
  deck: Card[];
  rule235: boolean;
  turnSeq?: number;
  maxLevel?: number;
  maxRound?: number;
}): HandState {
  const { seats, dealerSeat, deck, rule235, turnSeq = 1 } = options;
  const { maxLevel = LEVELS[LEVELS.length - 1], maxRound = MAX_ROUND } = options;
  const players = [...seats]
    .sort((a, b) => a - b)
    .map<HandPlayer>((seat, i) => ({
      seat,
      cards: [deck[i * 3], deck[i * 3 + 1], deck[i * 3 + 2]],
      status: 'active',
      looked: false,
      bet: ANTE,
    }));
  const firstSeat = nextSeat(seats, dealerSeat);
  return {
    players,
    dealerSeat,
    firstSeat,
    turnSeat: firstSeat,
    turnSeq,
    round: 1,
    level: LEVELS[0],
    pot: players.length * ANTE,
    rule235,
    maxLevel,
    maxRound,
    result: null,
  };
}

const clone = (state: HandState): HandState => ({
  ...state,
  players: state.players.map((p) => ({ ...p })),
});

const activeSeats = (state: HandState) =>
  state.players.filter((p) => p.status === 'active').map((p) => p.seat);

export function cost(state: HandState, seat: number, action: 'call' | 'compare' | number): number {
  const multiplier = state.players.find((p) => p.seat === seat)?.looked ? 2 : 1;
  if (action === 'call') return state.level * multiplier;
  if (action === 'compare') return state.level * 2 * multiplier;
  return action * multiplier;
}

function finish(state: HandState, reason: HandResult['reason'], events: HandEvent[]) {
  const alive = state.players.filter((p) => p.status === 'active');
  const winners =
    reason === 'last'
      ? [alive[0].seat]
      : showdown(new Map(alive.map((p) => [p.seat, p.cards])), state.rule235);

  const share = Math.floor(state.pot / winners.length);
  const deltas: Record<number, number> = {};
  for (const p of state.players) deltas[p.seat] = (winners.includes(p.seat) ? share : 0) - p.bet;
  deltas[nextSeat(winners, state.dealerSeat)] += state.pot - share * winners.length;

  state.result = {
    reason,
    winners,
    deltas,
    revealed: Object.fromEntries(alive.map((p) => [p.seat, p.cards])),
  };
  events.push({ type: 'end', result: state.result });
}

function advance(state: HandState, events: HandEvent[]) {
  const alive = activeSeats(state);
  if (alive.length === 1) return finish(state, 'last', events);

  const next = nextSeat(alive, state.turnSeat);
  if (distance(state.turnSeat, state.firstSeat) <= distance(state.turnSeat, next)) {
    if (state.round === state.maxRound) return finish(state, 'showdown', events);
    state.round++;
  }
  state.turnSeat = next;
  state.turnSeq++;
}

export function applyAction(current: HandState, seat: number, action: Action): Applied {
  const state = clone(current);
  const events: HandEvent[] = [];
  const player = state.players.find((p) => p.seat === seat);
  if (state.result || !player || player.status !== 'active') throw new GameError('INVALID_ACTION');

  if (action.type === 'look') {
    if (player.looked) throw new GameError('INVALID_ACTION');
    player.looked = true;
    events.push({ type: 'look', seat });
    return { state, events };
  }

  if (state.turnSeat !== seat) throw new GameError('NOT_YOUR_TURN');

  const pay = (amount: number) => {
    player.bet += amount;
    state.pot += amount;
    return amount;
  };

  switch (action.type) {
    case 'call':
      events.push({ type: 'call', seat, amount: pay(cost(state, seat, 'call')), level: state.level });
      break;
    case 'raise':
      if (!zjhLevels(state.maxLevel).includes(action.level) || action.level <= state.level) {
        throw new GameError('INVALID_LEVEL');
      }
      state.level = action.level;
      events.push({ type: 'raise', seat, amount: pay(cost(state, seat, 'call')), level: state.level });
      break;
    case 'compare': {
      if (state.round < 2) throw new GameError('COMPARE_TOO_EARLY');
      const target = state.players.find((p) => p.seat === action.targetSeat);
      if (!target || target === player || target.status !== 'active') {
        throw new GameError('INVALID_TARGET');
      }
      const amount = pay(cost(state, seat, 'compare'));
      player.looked = true;
      target.looked = true;
      const winner =
        duel(player.cards, target.cards, state.rule235) === 'challenger' ? player : target;
      (winner === player ? target : player).status = 'lost';
      events.push({ type: 'compare', seat, targetSeat: target.seat, amount, winnerSeat: winner.seat });
      break;
    }
    case 'fold':
      player.status = 'folded';
      events.push({ type: 'fold', seat });
      break;
  }

  advance(state, events);
  return { state, events };
}

/** Folds a seat regardless of whose turn it is (disconnect expiry). */
export function forfeit(current: HandState, seat: number): Applied {
  const player = current.players.find((p) => p.seat === seat);
  if (current.result || player?.status !== 'active') return { state: current, events: [] };
  if (current.turnSeat === seat) return applyAction(current, seat, { type: 'fold' });

  const state = clone(current);
  state.players.find((p) => p.seat === seat)!.status = 'folded';
  const events: HandEvent[] = [{ type: 'fold', seat }];
  if (activeSeats(state).length === 1) finish(state, 'last', events);
  return { state, events };
}
