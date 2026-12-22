// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
import { nextSeat } from './hand';
import { compareHoldem, evaluateHoldem } from './holdem-evaluate';
import { GameError, type Card } from './protocol';

export const HOLDEM = { stack: 200, smallBlind: 1, bigBlind: 2 } as const;
export type Street = 'preflop' | 'flop' | 'turn' | 'river';

export interface HoldemPlayer {
  seat: number;
  cards: [Card, Card];
  status: 'active' | 'folded' | 'allin';
  stack: number;
  streetBet: number;
  bet: number;
  acted: boolean;
}

export interface HoldemResult {
  reason: 'last' | 'showdown';
  winners: number[];
  pots: { amount: number; winners: number[] }[];
  deltas: Record<number, number>;
  revealed: Record<number, Card[]>;
}

export interface HoldemState {
  players: HoldemPlayer[];
  dealerSeat: number;
  runout: Card[];
  board: Card[];
  street: Street;
  turnSeat: number;
  turnSeq: number;
  currentBet: number;
  minRaise: number;
  pot: number;
  pending: boolean;
  revealed: boolean;
  result: HoldemResult | null;
}

export type HoldemAction =
  | { type: 'check' }
  | { type: 'call' }
  | { type: 'raise'; amount: number }
  | { type: 'fold' };

export type HoldemEvent =
  | { type: 'blind'; seat: number; role: 'sb' | 'bb'; amount: number; allin: boolean }
  | { type: 'check'; seat: number }
  | { type: 'call'; seat: number; amount: number; allin: boolean }
  | { type: 'raise'; seat: number; amount: number; to: number; allin: boolean }
  | { type: 'fold'; seat: number }
  | { type: 'street'; street: Exclude<Street, 'preflop'>; cards: Card[] }
  | { type: 'reveal'; hands: Record<number, [Card, Card]> }
  | { type: 'end'; result: HoldemResult };

export type HoldemApplied = { state: HoldemState; events: HoldemEvent[] };

export interface HoldemBettingPlayer {
  seat: number;
  status: string;
  stack: number;
  streetBet: number;
  acted: boolean;
}

export interface HoldemBetting {
  currentBet: number;
  minRaise: number;
  players: readonly HoldemBettingPlayer[];
}

export interface HoldemOptions {
  canCheck: boolean;
  callAmount: number;
  canRaise: boolean;
  minRaiseTo: number;
  maxRaiseTo: number;
}

const clone = (state: HoldemState): HoldemState => ({
  ...state,
  board: [...state.board],
  players: state.players.map((p) => ({ ...p })),
});

export function holdemOptions(view: HoldemBetting, seat: number): HoldemOptions {
  const player = view.players.find((p) => p.seat === seat);
  if (!player || player.status !== 'active') {
    return { canCheck: false, callAmount: 0, canRaise: false, minRaiseTo: 0, maxRaiseTo: 0 };
  }
  const need = Math.max(0, view.currentBet - player.streetBet);
  const canCheck = need === 0;
  const callAmount = Math.min(need, player.stack);
  const maxRaiseTo = player.streetBet + player.stack;
  const otherActive = view.players.some((p) => p.seat !== seat && p.status === 'active');
  const reopened = !player.acted || view.currentBet - player.streetBet >= view.minRaise;
  const canRaise = otherActive && reopened && player.stack > need;
  const minRaiseTo = canRaise ? Math.min(view.currentBet + view.minRaise, maxRaiseTo) : 0;
  return {
    canCheck,
    callAmount,
    canRaise,
    minRaiseTo,
    maxRaiseTo: canRaise ? maxRaiseTo : 0,
  };
}

function pay(state: HoldemState, player: HoldemPlayer, amount: number): number {
  const paid = Math.min(amount, player.stack);
  player.stack -= paid;
  player.streetBet += paid;
  player.bet += paid;
  state.pot += paid;
  if (player.stack === 0) player.status = 'allin';
  return paid;
}

function finish(state: HoldemState, reason: HoldemResult['reason'], events: HoldemEvent[]) {
  const notFolded = state.players.filter((p) => p.status !== 'folded');
  const effectiveBet = new Map(state.players.map((p) => [p.seat, p.bet]));
  const refund = new Map<number, number>();

  // Return uncalled excess if a single non-folded player bet more than everyone else.
  const sortedBets = [...state.players].sort((a, b) => b.bet - a.bet);
  if (sortedBets.length >= 2) {
    const top = sortedBets[0];
    const second = sortedBets[1];
    if (top.status !== 'folded' && top.bet > second.bet) {
      const excess = top.bet - second.bet;
      effectiveBet.set(top.seat, second.bet);
      refund.set(top.seat, excess);
      top.stack += excess;
    }
  }

  const levels = [...new Set(notFolded.map((p) => effectiveBet.get(p.seat)!))].sort((a, b) => a - b);
  const evals =
    reason === 'showdown'
      ? new Map(notFolded.map((p) => [p.seat, evaluateHoldem([...p.cards, ...state.board])]))
      : null;

  const layers: { amount: number; eligible: number[] }[] = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    for (const p of state.players) {
      const b = effectiveBet.get(p.seat)!;
      if (b > prev) amount += Math.min(b, level) - prev;
    }
    const eligible = notFolded.filter((p) => effectiveBet.get(p.seat)! >= level).map((p) => p.seat);
    layers.push({ amount, eligible });
    prev = level;
  }

  // Excess from folded players above the highest non-folded level goes into the last pot.
  if (layers.length > 0) {
    let extra = 0;
    for (const p of state.players) {
      const b = effectiveBet.get(p.seat)!;
      if (b > prev) extra += b - prev;
    }
    layers[layers.length - 1].amount += extra;
  }

  const won = new Map<number, number>();
  const pots: { amount: number; winners: number[] }[] = [];
  for (const layer of layers) {
    if (layer.amount === 0) continue;
    let winners: number[];
    if (reason === 'last' || layer.eligible.length === 1) {
      winners = [...layer.eligible];
    } else {
      winners = [];
      let best = evals!.get(layer.eligible[0])!;
      for (const seat of layer.eligible) {
        const value = evals!.get(seat)!;
        const diff = compareHoldem(value, best);
        if (diff > 0) {
          best = value;
          winners = [seat];
        } else if (diff === 0) {
          winners.push(seat);
        }
      }
    }
    const share = Math.floor(layer.amount / winners.length);
    for (const seat of winners) won.set(seat, (won.get(seat) ?? 0) + share);
    const rem = layer.amount - share * winners.length;
    if (rem > 0) {
      const oddSeat = nextSeat(winners, state.dealerSeat);
      won.set(oddSeat, (won.get(oddSeat) ?? 0) + rem);
    }
    pots.push({ amount: layer.amount, winners });
  }

  const deltas: Record<number, number> = {};
  for (const p of state.players) {
    const winAmount = won.get(p.seat) ?? 0;
    p.stack += winAmount;
    deltas[p.seat] = (refund.get(p.seat) ?? 0) + winAmount - p.bet;
  }

  state.pot = pots.reduce((sum, pot) => sum + pot.amount, 0);
  state.pending = false;
  state.turnSeat = -1;
  state.result = {
    reason,
    winners: [...new Set(pots.flatMap((pot) => pot.winners))],
    pots,
    deltas,
    revealed: reason === 'showdown' ? Object.fromEntries(notFolded.map((p) => [p.seat, p.cards])) : {},
  };
  events.push({ type: 'end', result: state.result });
}

function progress(state: HoldemState, events: HoldemEvent[], fromSeat: number, initial: boolean) {
  const notFolded = state.players.filter((p) => p.status !== 'folded');
  if (notFolded.length === 1) return finish(state, 'last', events);

  const active = state.players.filter((p) => p.status === 'active');
  let needAction = active.filter((p) => !p.acted || p.streetBet < state.currentBet);
  if (active.length === 1) {
    const sole = active[0];
    const maxOther = Math.max(
      0,
      ...notFolded.filter((p) => p.seat !== sole.seat).map((p) => p.streetBet),
    );
    if (sole.streetBet >= maxOther) needAction = [];
  }

  if (needAction.length === 0) {
    if (state.street === 'river' && !state.revealed) {
      return finish(state, 'showdown', events);
    }
    state.pending = true;
    state.turnSeat = -1;
    if (active.length <= 1 && !state.revealed) {
      state.revealed = true;
      events.push({
        type: 'reveal',
        hands: Object.fromEntries(notFolded.map((p) => [p.seat, p.cards])),
      });
    }
    return;
  }

  const seats = needAction.map((p) => p.seat);
  if (state.turnSeat !== -1 && seats.includes(state.turnSeat)) return;

  state.turnSeat = nextSeat(seats, fromSeat);
  if (!initial) state.turnSeq++;
}

export function createHoldem(options: {
  players: { seat: number; stack: number }[];
  dealerSeat: number;
  deck: Card[];
  turnSeq?: number;
}): HoldemApplied {
  const { dealerSeat, deck, turnSeq = 1 } = options;
  const sorted = [...options.players].sort((a, b) => a.seat - b.seat);
  const players: HoldemPlayer[] = sorted.map((p, i) => ({
    seat: p.seat,
    cards: [deck[i * 2], deck[i * 2 + 1]],
    status: 'active',
    stack: p.stack,
    streetBet: 0,
    bet: 0,
    acted: false,
  }));
  const runout = deck.slice(players.length * 2, players.length * 2 + 5);

  const state: HoldemState = {
    players,
    dealerSeat,
    runout,
    board: [],
    street: 'preflop',
    turnSeat: -1,
    turnSeq,
    currentBet: HOLDEM.bigBlind,
    minRaise: HOLDEM.bigBlind,
    pot: 0,
    pending: false,
    revealed: false,
    result: null,
  };

  const seats = players.map((p) => p.seat);
  const sbSeat = players.length === 2 ? dealerSeat : nextSeat(seats, dealerSeat);
  const bbSeat = nextSeat(seats, sbSeat);
  const events: HoldemEvent[] = [];

  const sb = players.find((p) => p.seat === sbSeat)!;
  const sbPaid = pay(state, sb, HOLDEM.smallBlind);
  events.push({ type: 'blind', seat: sbSeat, role: 'sb', amount: sbPaid, allin: sb.status === 'allin' });

  const bb = players.find((p) => p.seat === bbSeat)!;
  const bbPaid = pay(state, bb, HOLDEM.bigBlind);
  events.push({ type: 'blind', seat: bbSeat, role: 'bb', amount: bbPaid, allin: bb.status === 'allin' });

  progress(state, events, bbSeat, true);
  return { state, events };
}

export function applyHoldem(current: HoldemState, seat: number, action: HoldemAction): HoldemApplied {
  const state = clone(current);
  const player = state.players.find((p) => p.seat === seat);
  if (state.result || state.pending || !player || player.status !== 'active') {
    throw new GameError('INVALID_ACTION');
  }
  if (state.turnSeat !== seat) throw new GameError('NOT_YOUR_TURN');

  const opts = holdemOptions(state, seat);
  const events: HoldemEvent[] = [];

  switch (action.type) {
    case 'check':
      if (!opts.canCheck) throw new GameError('INVALID_ACTION');
      player.acted = true;
      events.push({ type: 'check', seat });
      break;
    case 'call': {
      if (opts.canCheck) throw new GameError('INVALID_ACTION');
      const paid = pay(state, player, opts.callAmount);
      player.acted = true;
      events.push({ type: 'call', seat, amount: paid, allin: player.stack === 0 });
      break;
    }
    case 'raise': {
      if (!opts.canRaise) throw new GameError('INVALID_ACTION');
      if (
        !Number.isInteger(action.amount) ||
        action.amount < opts.minRaiseTo ||
        action.amount > opts.maxRaiseTo
      ) {
        throw new GameError('INVALID_AMOUNT');
      }
      const delta = action.amount - state.currentBet;
      const paid = pay(state, player, action.amount - player.streetBet);
      state.currentBet = action.amount;
      if (delta >= state.minRaise) state.minRaise = delta;
      player.acted = true;
      events.push({
        type: 'raise',
        seat,
        amount: paid,
        to: action.amount,
        allin: player.stack === 0,
      });
      break;
    }
    case 'fold':
      player.status = 'folded';
      player.acted = true;
      events.push({ type: 'fold', seat });
      break;
  }

  progress(state, events, seat, false);
  return { state, events };
}

export function advanceStreet(current: HoldemState): HoldemApplied {
  if (!current.pending || current.result) throw new GameError('INVALID_ACTION');
  const state = clone(current);
  const events: HoldemEvent[] = [];
  state.pending = false;

  if (state.street === 'river') {
    finish(state, 'showdown', events);
    return { state, events };
  }

  let cards: Card[];
  if (state.street === 'preflop') {
    state.street = 'flop';
    cards = state.runout.slice(0, 3);
  } else if (state.street === 'flop') {
    state.street = 'turn';
    cards = [state.runout[3]];
  } else {
    state.street = 'river';
    cards = [state.runout[4]];
  }
  state.board.push(...cards);
  events.push({ type: 'street', street: state.street, cards });

  state.currentBet = 0;
  state.minRaise = HOLDEM.bigBlind;
  for (const p of state.players) {
    p.streetBet = 0;
    p.acted = false;
  }

  progress(state, events, state.dealerSeat, false);
  return { state, events };
}

export function forfeitHoldem(current: HoldemState, seat: number): HoldemApplied {
  const player = current.players.find((p) => p.seat === seat);
  if (current.result || player?.status !== 'active') return { state: current, events: [] };

  const state = clone(current);
  const target = state.players.find((p) => p.seat === seat)!;
  target.status = 'folded';
  target.acted = true;
  const events: HoldemEvent[] = [{ type: 'fold', seat }];
  progress(state, events, seat, false);
  return { state, events };
}
