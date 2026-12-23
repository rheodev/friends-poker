// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
import { hasExactCards, removeExactCards, sortClimbingCards } from './climbing';
import { analyzeDdzPlay, type DdzPattern } from './ddz-evaluate';
import { nextSeat } from './hand';
import { GameError, type Card } from './protocol';

export const DDZ = {
  maxMultiplier: 64,
  maxRedeals: 3,
} as const;

export interface DdzPlayer {
  seat: number;
  cards: Card[];
  bid: -1 | 0 | 1 | 2 | 3;
  playCount: number;
  passed: boolean;
  lastPlayed: Card[];
}

export interface DdzResult {
  landlordSeat: number;
  landlordWon: boolean;
  winners: number[];
  bid: number;
  multiplier: number;
  bombCount: number;
  spring?: 'spring' | 'anti-spring';
  deltas: Record<number, number>;
  revealed: Record<number, Card[]>;
}

export interface DdzState {
  players: DdzPlayer[];
  kitty: [Card, Card, Card];
  kittyRevealed: boolean;
  stage: 'bidding' | 'playing';
  firstBidderSeat: number;
  landlordSeat: number;
  highestBid: number;
  highestBidSeat: number;
  turnSeat: number;
  turnSeq: number;
  lastPlay: { seat: number; cards: Card[]; pattern: DdzPattern } | null;
  bombCount: number;
  redealCount: number;
  result: DdzResult | null;
}

export type DdzEvent =
  | { type: 'bid'; seat: number; score: 0 | 1 | 2 | 3 }
  | { type: 'redeal'; count: number }
  | { type: 'landlord'; seat: number; bid: number; kitty: [Card, Card, Card]; forced?: boolean }
  | { type: 'play'; seat: number; cards: Card[]; pattern: DdzPattern; bombCount: number }
  | { type: 'pass'; seat: number }
  | { type: 'end'; result: DdzResult };

export interface DdzApplied {
  state: DdzState;
  events: DdzEvent[];
}

function clone(state: DdzState): DdzState {
  return {
    ...state,
    kitty: [state.kitty[0], state.kitty[1], state.kitty[2]],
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

function seatsOf(state: DdzState): number[] {
  return state.players.map((p) => p.seat);
}

function assignLandlord(state: DdzState, seat: number, bid: number, forced: boolean, events: DdzEvent[]) {
  state.landlordSeat = seat;
  state.highestBid = bid;
  state.highestBidSeat = seat;
  state.kittyRevealed = true;
  const landlord = state.players.find((p) => p.seat === seat)!;
  landlord.cards = sortClimbingCards([...landlord.cards, ...state.kitty]);
  state.stage = 'playing';
  state.turnSeat = seat;
  state.turnSeq++;
  events.push({
    type: 'landlord',
    seat,
    bid,
    kitty: [state.kitty[0], state.kitty[1], state.kitty[2]],
    ...(forced ? { forced: true } : {}),
  });
}

export function createDdz(options: {
  seats: number[];
  firstBidderSeat: number;
  deck: Card[];
  turnSeq?: number;
  redealCount?: number;
}): DdzApplied {
  const { seats, firstBidderSeat, deck, turnSeq = 1, redealCount = 0 } = options;
  if (seats.length !== 3) throw new Error(`Dou Dizhu requires 3 seats, got ${seats.length}`);
  if (deck.length !== 54) throw new Error(`Dou Dizhu requires 54 cards, got ${deck.length}`);
  const sortedSeats = seats.slice().sort((a, b) => a - b);
  const players: DdzPlayer[] = sortedSeats.map((seat, i) => ({
    seat,
    cards: sortClimbingCards(deck.slice(i * 17, (i + 1) * 17)),
    bid: -1,
    playCount: 0,
    passed: false,
    lastPlayed: [],
  }));
  const state: DdzState = {
    players,
    kitty: [deck[51], deck[52], deck[53]],
    kittyRevealed: false,
    stage: 'bidding',
    firstBidderSeat,
    landlordSeat: -1,
    highestBid: 0,
    highestBidSeat: -1,
    turnSeat: firstBidderSeat,
    turnSeq,
    lastPlay: null,
    bombCount: 0,
    redealCount,
    result: null,
  };
  return { state, events: [] };
}

export function applyDdzBid(
  current: DdzState,
  seat: number,
  score: 0 | 1 | 2 | 3,
): DdzApplied {
  if (current.result || current.stage !== 'bidding') throw new GameError('INVALID_ACTION');
  if (current.turnSeat !== seat) throw new GameError('NOT_YOUR_TURN');
  if (score !== 0 && (score < 1 || score > 3 || score <= current.highestBid)) {
    throw new GameError('INVALID_BID');
  }

  const state = clone(current);
  const player = state.players.find((p) => p.seat === seat);
  if (!player || player.bid !== -1) throw new GameError('INVALID_ACTION');

  player.bid = score;
  if (score > state.highestBid) {
    state.highestBid = score;
    state.highestBidSeat = seat;
  }
  const events: DdzEvent[] = [{ type: 'bid', seat, score }];

  const allBid = state.players.every((p) => p.bid !== -1);
  if (score === 3 || allBid) {
    if (state.highestBid > 0) {
      assignLandlord(state, state.highestBidSeat, state.highestBid, false, events);
    } else if (state.redealCount + 1 >= DDZ.maxRedeals) {
      assignLandlord(state, state.firstBidderSeat, 1, true, events);
    } else {
      state.redealCount++;
      state.turnSeat = -1;
      state.turnSeq++;
      events.push({ type: 'redeal', count: state.redealCount });
    }
  } else {
    state.turnSeat = nextSeat(seatsOf(state), seat);
    state.turnSeq++;
  }

  return { state, events };
}

export function ddzCurrentMultiplier(state: Pick<DdzState, 'bombCount'>): number {
  return Math.min(DDZ.maxMultiplier, Math.pow(2, state.bombCount));
}

export function applyDdzPlay(
  current: DdzState,
  seat: number,
  cards: readonly Card[],
): DdzApplied {
  if (current.result || current.stage !== 'playing') throw new GameError('INVALID_ACTION');
  if (current.turnSeat !== seat) throw new GameError('NOT_YOUR_TURN');

  const playerOrig = current.players.find((p) => p.seat === seat);
  if (!playerOrig || !hasExactCards(playerOrig.cards, cards)) {
    throw new GameError('INVALID_PLAY');
  }

  const activeTarget =
    current.lastPlay && current.lastPlay.seat !== seat ? current.lastPlay.pattern : null;
  const pattern = analyzeDdzPlay(cards, activeTarget);
  if (!pattern) throw new GameError('INVALID_PLAY');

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
  state.lastPlay = { seat, cards: sortedCards, pattern };

  if (pattern.type === 'BOMB' || pattern.type === 'ROCKET') {
    state.bombCount++;
  }

  const events: DdzEvent[] = [
    { type: 'play', seat, cards: sortedCards, pattern, bombCount: state.bombCount },
  ];

  if (player.cards.length === 0) {
    const landlordSeat = state.landlordSeat;
    const landlordWon = seat === landlordSeat;
    const landlord = state.players.find((p) => p.seat === landlordSeat)!;
    const peasants = state.players.filter((p) => p.seat !== landlordSeat);
    const spring: DdzResult['spring'] =
      landlordWon && peasants.every((p) => p.playCount === 0)
        ? 'spring'
        : !landlordWon && landlord.playCount <= 1
          ? 'anti-spring'
          : undefined;
    const rawMult = Math.pow(2, state.bombCount) * (spring ? 2 : 1);
    const multiplier = Math.min(DDZ.maxMultiplier, rawMult);
    const unit = state.highestBid * multiplier;
    const deltas: Record<number, number> = {};
    for (let i = 0; i < state.players.length; i++) {
      const p = state.players[i];
      if (p.seat === landlordSeat) {
        deltas[p.seat] = landlordWon ? 2 * unit : -2 * unit;
      } else {
        deltas[p.seat] = landlordWon ? -unit : unit;
      }
    }
    const revealed: Record<number, Card[]> = {};
    for (let i = 0; i < state.players.length; i++) {
      const p = state.players[i];
      if (p.cards.length > 0) revealed[p.seat] = p.cards.slice();
    }
    const winners = landlordWon ? [landlordSeat] : peasants.map((p) => p.seat);
    state.result = {
      landlordSeat,
      landlordWon,
      winners,
      bid: state.highestBid,
      multiplier,
      bombCount: state.bombCount,
      ...(spring ? { spring } : {}),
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

export function applyDdzPass(current: DdzState, seat: number): DdzApplied {
  if (current.result || current.stage !== 'playing') throw new GameError('INVALID_ACTION');
  if (current.turnSeat !== seat) throw new GameError('NOT_YOUR_TURN');
  if (!current.lastPlay || current.lastPlay.seat === seat) throw new GameError('INVALID_ACTION');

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

export function ddzOptions(
  state: Pick<DdzState, 'stage' | 'highestBid' | 'lastPlay'>,
  seat: number,
): { stage: 'bidding' | 'playing'; canBid: number[]; canPass: boolean; isLead: boolean } {
  if (state.stage === 'bidding') {
    const canBid: number[] = [0];
    for (let b = state.highestBid + 1; b <= 3; b++) canBid.push(b);
    return { stage: 'bidding', canBid, canPass: false, isLead: false };
  }
  const isLead = !state.lastPlay || state.lastPlay.seat === seat;
  return { stage: 'playing', canBid: [], canPass: !isLead, isLead };
}

export type DdzAutoAction =
  | { type: 'bid'; score: 0 }
  | { type: 'play'; cards: Card[] }
  | { type: 'pass' };

export function autoDdzAction(state: DdzState): DdzAutoAction {
  if (state.stage === 'bidding') return { type: 'bid', score: 0 };
  const isLead = !state.lastPlay || state.lastPlay.seat === state.turnSeat;
  if (!isLead) return { type: 'pass' };
  const player = state.players.find((p) => p.seat === state.turnSeat)!;
  // Sorted descending by weight, so the last card is the smallest single.
  return { type: 'play', cards: [player.cards[player.cards.length - 1]] };
}
