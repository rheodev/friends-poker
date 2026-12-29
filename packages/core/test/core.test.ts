import { describe, expect, it } from 'vitest';
import {
  applyAction,
  cost,
  createDeck,
  createHand,
  duel,
  evaluate,
  forfeit,
  shuffle,
  showdown,
  type Action,
  type Card,
  type HandCards,
  type HandState,
  type Rank,
  type Suit,
  zjhLevels,
} from '../src';

const SUITS: Record<string, Suit> = { s: 0, h: 1, c: 2, d: 3 };
const RANKS: Record<string, number> = { T: 10, J: 11, Q: 12, K: 13, A: 14 };
const hand = (text: string) =>
  text.split(' ').map<Card>((c) => ({
    rank: (RANKS[c[0]] ?? Number(c[0])) as Rank,
    suit: SUITS[c[1]],
  })) as HandCards;

/** Seats 0..n-1 with the given cards; dealer 0 so seat 1 acts first. */
function deal(cards: string[], rule235 = false): HandState {
  return createHand({
    seats: cards.map((_, i) => i),
    dealerSeat: 0,
    deck: cards.flatMap(hand),
    rule235,
  });
}
const act = (state: HandState, action: Action, seat = state.turnSeat) =>
  applyAction(state, seat, action).state;
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as { code: string }).code;
  }
  return 'NO_ERROR';
};
const TRIPLE_A = 'As Ah Ac';
const PAIR = 'Ks Kh 4c';
const HIGH = '9s 7h 4c';
const KILLER = '2s 3h 5c';

describe('evaluate', () => {
  it('counts all 22,100 hands by category', () => {
    const deck = createDeck();
    const counts = [0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 52; i++)
      for (let j = i + 1; j < 52; j++)
        for (let k = j + 1; k < 52; k++) counts[evaluate([deck[i], deck[j], deck[k]]).category]++;
    expect(counts).toEqual([0, 16440, 3744, 720, 1096, 48, 52]);
  });

  it('orders straights with A23 lowest and rejects KA2', () => {
    expect(duel(hand('2s 3h 4c'), hand('As 2h 3c'), false)).toBe('challenger');
    expect(duel(hand('Qs Kh Ac'), hand('Js Qh Kc'), false)).toBe('challenger');
    expect(evaluate(hand('Ks Ah 2c')).category).toBe(1);
  });

  it('orders categories and kickers', () => {
    const ladder = [HIGH, '2s 2h 3c', '2s 3h 4c', '2s 5s 9s', 'As 2s 3s', '2s 2h 2c'];
    for (let i = 1; i < ladder.length; i++) {
      expect(duel(hand(ladder[i]), hand(ladder[i - 1]), false)).toBe('challenger');
    }
    expect(duel(hand('9s 9h Ac'), hand('9c 9d Kc'), false)).toBe('challenger');
    expect(duel(hand('As Qh 4c'), hand('Ac Jd 9c'), false)).toBe('challenger');
  });

  it('makes the challenger lose a tie regardless of suit', () => {
    expect(duel(hand('As Kh 4s'), hand('Ac Kd 4c'), false)).toBe('target');
    expect(duel(hand('Ac Kd 4c'), hand('As Kh 4s'), false)).toBe('target');
  });
});

describe('235', () => {
  it('beats only a triple in a duel, and only when enabled', () => {
    expect(duel(hand(KILLER), hand(TRIPLE_A), true)).toBe('challenger');
    expect(duel(hand(TRIPLE_A), hand(KILLER), true)).toBe('target');
    expect(duel(hand(KILLER), hand(TRIPLE_A), false)).toBe('target');
    expect(duel(hand(KILLER), hand(HIGH), true)).toBe('target');
  });

  it('counts a same-suit 235 as a flush', () => {
    expect(duel(hand('2s 3s 5s'), hand(TRIPLE_A), true)).toBe('target');
  });

  it('wins a showdown only when the best hand is a triple', () => {
    const seats = (...cards: string[]) => new Map(cards.map((c, i) => [i, hand(c)]));
    expect(showdown(seats(TRIPLE_A, PAIR, KILLER), true)).toEqual([2]);
    expect(showdown(seats(PAIR, HIGH, KILLER), true)).toEqual([0]);
    expect(showdown(seats(TRIPLE_A, PAIR, KILLER), false)).toEqual([0]);
    expect(showdown(seats(TRIPLE_A, KILLER, '2c 3d 5h'), true)).toEqual([1, 2]);
  });
});

describe('betting', () => {
  it('charges the documented amounts at every level', () => {
    let state = deal([HIGH, PAIR]);
    for (const level of [1, 2, 4, 8]) {
      state = { ...state, level };
      expect([cost(state, 1, 'call'), cost(state, 1, 'compare')]).toEqual([level, level * 2]);
      const looked = act(state, { type: 'look' }, 1);
      expect([cost(looked, 1, 'call'), cost(looked, 1, 'compare')]).toEqual([level * 2, level * 4]);
    }
  });

  it('charges the new level on raise and only allows raising', () => {
    let state = deal([HIGH, PAIR]);
    state = act(state, { type: 'look' }, 1);
    state = act(state, { type: 'raise', level: 4 });
    expect([state.level, state.pot, state.players[1].bet]).toEqual([4, 10, 9]);
    expect(code(() => act(state, { type: 'raise', level: 4 }))).toBe('INVALID_LEVEL');
    expect(code(() => act(state, { type: 'raise', level: 3 }))).toBe('INVALID_LEVEL');
    expect(code(() => act(state, { type: 'raise', level: 16 }))).toBe('INVALID_LEVEL');
  });

  it('rejects illegal actions without changing the state', () => {
    const state = deal([HIGH, PAIR, KILLER]);
    const before = structuredClone(state);
    expect(code(() => act(state, { type: 'call' }, 2))).toBe('NOT_YOUR_TURN');
    expect(code(() => act(state, { type: 'compare', targetSeat: 2 }))).toBe('COMPARE_TOO_EARLY');
    expect(code(() => act(state, { type: 'call' }, 5))).toBe('INVALID_ACTION');
    expect(state).toEqual(before);
  });

  it('allows compare from round 2 and keeps the level', () => {
    let state = deal([HIGH, PAIR, KILLER]);
    state = act(state, { type: 'call' });
    state = act(state, { type: 'call' });
    expect(state.round).toBe(1);
    state = act(state, { type: 'call' });
    expect(state.round).toBe(2);
    expect(code(() => act(state, { type: 'compare', targetSeat: 1 }))).toBe('INVALID_TARGET');
    state = act(state, { type: 'compare', targetSeat: 2 });
    expect(state.players.map((p) => p.status)).toEqual(['active', 'active', 'lost']);
    expect([state.level, state.turnSeat]).toEqual([1, 0]);
  });

  it('marks both duelists as looked after comparing while charging pre-compare cost', () => {
    let state = deal([HIGH, PAIR, KILLER]);
    state = act(state, { type: 'call' });
    state = act(state, { type: 'call' });
    state = act(state, { type: 'call' });
    const potBefore = state.pot;
    state = act(state, { type: 'compare', targetSeat: 2 });
    expect(state.pot - potBefore).toBe(2);
    expect(state.players.map((p) => p.looked)).toEqual([false, true, true]);
    expect(code(() => act(state, { type: 'look' }, 1))).toBe('INVALID_ACTION');
    expect(cost(state, 1, 'call')).toBe(2);
  });

  it('keeps counting rounds after the first actor folds', () => {
    let state = deal([HIGH, PAIR, KILLER]);
    state = act(state, { type: 'fold' });
    state = act(state, { type: 'call' });
    expect(state.round).toBe(1);
    state = act(state, { type: 'call' });
    expect([state.turnSeat, state.round]).toEqual([2, 2]);
  });

  it('gives the pot to the last player and reveals only the winner', () => {
    const state = act(deal([HIGH, PAIR]), { type: 'fold' });
    expect(state.result).toEqual({
      reason: 'last',
      winners: [0],
      deltas: { 0: 1, 1: -1 },
      revealed: { 0: hand(HIGH) },
    });
  });

  it('shows down after round 20 and gives the remainder clockwise from the dealer', () => {
    // Seats 1 and 2 tie; seat 3 adds an odd amount to the pot and folds.
    let state = deal(['9s 7h 4c', 'As Kh 4s', 'Ac Kd 4c', '8s 6h 3c']);
    state = act(state, { type: 'look' }, 3);
    for (let i = 0; i < 6; i++) state = act(state, { type: 'call' });
    state = act(state, { type: 'fold' });
    state = act(state, { type: 'fold' });
    while (!state.result) state = act(state, { type: 'call' });
    expect(state.round).toBe(20);
    expect(state.result.reason).toBe('showdown');
    expect(state.result.winners).toEqual([1, 2]);
    expect(Object.keys(state.result.revealed)).toEqual(['1', '2']);
    expect(state.pot).toBe(47);
    const bet = (seat: number) => state.players[seat].bet;
    expect(state.result.deltas[1]).toBe(23 + 1 - bet(1));
    expect(state.result.deltas[2]).toBe(23 - bet(2));
    expect(Object.values(state.result.deltas).reduce((a, b) => a + b)).toBe(0);
  });

  it('forfeits an off-turn seat and ends the hand when one remains', () => {
    let state = deal([HIGH, PAIR, KILLER]);
    state = forfeit(state, 2).state;
    expect([state.turnSeat, state.turnSeq]).toEqual([1, 1]);
    state = forfeit(state, 0).state;
    expect(state.result?.winners).toEqual([1]);
    expect(forfeit(state, 1).events).toEqual([]);
  });
});

describe('limits', () => {
  const limited = (options: { maxLevel?: number; maxRound?: number }) =>
    createHand({
      seats: [0, 1, 2],
      dealerSeat: 0,
      deck: [TRIPLE_A, PAIR, HIGH].flatMap(hand),
      rule235: false,
      ...options,
    });

  it('doubles the levels up to the cap', () => {
    expect(zjhLevels(8)).toEqual([1, 2, 4, 8]);
    expect(zjhLevels(16)).toEqual([1, 2, 4, 8, 16]);
    expect(zjhLevels(32)).toEqual([1, 2, 4, 8, 16, 32]);
  });

  it('allows raising up to the cap and no further', () => {
    expect(code(() => act(limited({}), { type: 'raise', level: 16 }))).toBe('INVALID_LEVEL');
    let state = limited({ maxLevel: 32 });
    expect(code(() => act(state, { type: 'raise', level: 64 }))).toBe('INVALID_LEVEL');
    state = act(state, { type: 'raise', level: 32 });
    expect(state.level).toBe(32);
    expect(cost({ ...state, players: state.players.map((p) => ({ ...p, looked: true })) }, 2, 'compare'))
      .toBe(128);
  });

  it('shows down after the chosen last round and reveals all active players', () => {
    let state = limited({ maxRound: 10 });
    for (let i = 0; i < 29; i++) state = act(state, { type: 'call' });
    expect([state.round, state.result]).toEqual([10, null]);
    state = act(state, { type: 'call' });
    expect(state.result?.reason).toBe('showdown');
    expect(Object.keys(state.result!.revealed)).toEqual(['0', '1', '2']);
  });
});

describe('shuffle', () => {
  it('returns a permutation of the deck driven by the random source', () => {
    const deck = shuffle(() => 0);
    expect(new Set(deck.map((c) => `${c.suit}-${c.rank}`)).size).toBe(52);
    expect(deck).not.toEqual(createDeck());
  });
});
