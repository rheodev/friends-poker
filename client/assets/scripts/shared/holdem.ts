// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
import { nextSeat } from './hand';
import { compareHoldem, evaluateHoldem } from './holdem-evaluate';
import { GameError, type Card, type SettleRun } from './protocol';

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
  /** One entry per board, only when the hand was run twice. */
  runs?: SettleRun[];
  deltas: Record<number, number>;
  revealed: Record<number, Card[]>;
}

export interface HoldemState {
  players: HoldemPlayer[];
  dealerSeat: number;
  smallBlind: number;
  bigBlind: number;
  runout: Card[];
  board: Card[];
  runTwice: boolean;
  /** The second board's cards to come; must never reach a client. */
  runout2: Card[];
  board2: Card[];
  /** Cards both boards share once the hand is run twice, otherwise -1. */
  splitFrom: number;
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
  | { type: 'street'; street: Exclude<Street, 'preflop'>; cards: Card[]; cards2?: Card[] }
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
  board2: [...state.board2],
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

function bestSeats(evals: Map<number, ReturnType<typeof evaluateHoldem>>, eligible: number[]) {
  let winners: number[] = [];
  let best = evals.get(eligible[0])!;
  for (const seat of eligible) {
    const value = evals.get(seat)!;
    const diff = compareHoldem(value, best);
    if (diff > 0) {
      best = value;
      winners = [seat];
    } else if (diff === 0) {
      winners.push(seat);
    }
  }
  return winners;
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
  const award = (amount: number, winners: number[]) => {
    const share = Math.floor(amount / winners.length);
    for (const seat of winners) won.set(seat, (won.get(seat) ?? 0) + share);
    const rem = amount - share * winners.length;
    if (rem > 0) {
      const oddSeat = nextSeat(winners, state.dealerSeat);
      won.set(oddSeat, (won.get(oddSeat) ?? 0) + rem);
    }
  };
  const boards =
    reason === 'showdown' && state.splitFrom >= 0 ? [state.board, state.board2] : [state.board];
  const evals =
    reason === 'showdown'
      ? boards.map(
          (board) => new Map(notFolded.map((p) => [p.seat, evaluateHoldem([...p.cards, ...board])])),
        )
      : null;

  const pots: { amount: number; winners: number[] }[] = [];
  const runs: SettleRun[] = boards.map((board) => ({ board: [...board], pots: [] }));
  for (const layer of layers) {
    if (layer.amount === 0) continue;
    const winners = runs.map((run, i) => {
      // The first board takes the odd chip of a split pot.
      const amount =
        runs.length === 1 ? layer.amount : i === 0 ? Math.ceil(layer.amount / 2) : Math.floor(layer.amount / 2);
      const best =
        !evals || layer.eligible.length === 1 ? layer.eligible : bestSeats(evals[i], layer.eligible);
      award(amount, best);
      run.pots.push({ amount, winners: [...best] });
      return best;
    });
    pots.push({ amount: layer.amount, winners: [...new Set(winners.flat())].sort((a, b) => a - b) });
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
    ...(runs.length > 1 && { runs }),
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
      if (state.runTwice && state.board.length < 5) {
        state.splitFrom = state.board.length;
        state.board2 = [...state.board];
      }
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
  /** The small blind is half of it. */
  bigBlind?: number;
  /** Deal the rest of the board twice once nobody can bet any more. */
  runTwice?: boolean;
}): HoldemApplied {
  const { dealerSeat, deck, turnSeq = 1, bigBlind = HOLDEM.bigBlind, runTwice = false } = options;
  const smallBlind = bigBlind / 2;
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
  const runout2 = deck.slice(players.length * 2 + 5, players.length * 2 + 10);

  const state: HoldemState = {
    players,
    dealerSeat,
    smallBlind,
    bigBlind,
    runout,
    board: [],
    runTwice,
    runout2,
    board2: [],
    splitFrom: -1,
    street: 'preflop',
    turnSeat: -1,
    turnSeq,
    currentBet: bigBlind,
    minRaise: bigBlind,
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
  const sbPaid = pay(state, sb, smallBlind);
  events.push({ type: 'blind', seat: sbSeat, role: 'sb', amount: sbPaid, allin: sb.status === 'allin' });

  const bb = players.find((p) => p.seat === bbSeat)!;
  const bbPaid = pay(state, bb, bigBlind);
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

  state.street = state.street === 'preflop' ? 'flop' : state.street === 'flop' ? 'turn' : 'river';
  const from = state.board.length;
  const to = state.street === 'flop' ? 3 : state.street === 'turn' ? 4 : 5;
  const cards = state.runout.slice(from, to);
  const cards2 = state.splitFrom >= 0 ? state.runout2.slice(from, to) : undefined;
  state.board.push(...cards);
  if (cards2) state.board2.push(...cards2);
  events.push({ type: 'street', street: state.street, cards, ...(cards2 && { cards2 }) });

  state.currentBet = 0;
  state.minRaise = state.bigBlind;
  for (const p of state.players) {
    p.streetBet = 0;
    p.acted = false;
  }

  progress(state, events, state.dealerSeat, false);
  return { state, events };
}

export function forfeitHoldem(current: HoldemState, seat: number): HoldemApplied {
  // Once both boards are locked in, disconnecting cannot change who contests them.
  if (current.splitFrom >= 0) return { state: current, events: [] };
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
