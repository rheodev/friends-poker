import { describe, expect, it } from 'vitest';
import {
  advanceStreet,
  applyHoldem,
  bestFiveHoldem,
  compareHoldem,
  createDeck,
  createHoldem,
  decodeCard,
  encodeCard,
  evaluateHoldem,
  forfeitHoldem,
  HOLDEM,
  HOLDEM_CATEGORY,
  holdemOptions,
  type Card,
  type HoldemAction,
  type HoldemState,
  type Rank,
  type Suit,
} from '../src';

const SUITS: Record<string, Suit> = { s: 0, h: 1, c: 2, d: 3 };
const RANKS: Record<string, number> = { T: 10, J: 11, Q: 12, K: 13, A: 14 };
const cards = (text: string): Card[] =>
  text.split(' ').map((c) => ({
    rank: (RANKS[c[0]] ?? Number(c[0])) as Rank,
    suit: SUITS[c[1]],
  }));

function makeDeck(holeCards: string[], board: string): Card[] {
  const fixed = [...holeCards.flatMap(cards), ...cards(board)];
  const used = new Set(fixed.map(encodeCard));
  const rest = createDeck().filter((c) => !used.has(encodeCard(c)));
  return [...fixed, ...rest];
}

function deal(
  holeCards: string[],
  board = '2c 7d 9h Jc Kd',
  stacks?: number[],
  dealerSeat = 0,
): HoldemState {
  return createHoldem({
    players: holeCards.map((_, seat) => ({ seat, stack: stacks?.[seat] ?? HOLDEM.stack })),
    dealerSeat,
    deck: makeDeck(holeCards, board),
  }).state;
}

const act = (state: HoldemState, action: HoldemAction, seat = state.turnSeat) =>
  applyHoldem(state, seat, action).state;

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as { code: string }).code;
  }
  return 'NO_ERROR';
};

// Seeded PRNG for deterministic 20,000-hand cross-check.
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('bestFiveHoldem', () => {
  it.each([
    ['wheel', 'As 9c 2h 3c 4d 5s', 'As 2h 3c 4d 5s'],
    ['full house from two trips', '5s 9s 5h 9h 5d 9c Ac', '5s 9s 5h 9h 9c'],
    ['board plays', '2c 7d Ts Js Qs Ks As', 'Ts Js Qs Ks As'],
    ['tied straight keeps the board first', 'Ts Jh Qc Kd As Ah 2d', 'Ts Jh Qc Kd As'],
    ['five cards', '2s 3h 4d 7c As', '2s 3h 4d 7c As'],
  ])('%s', (_, input, expected) => {
    const hand = Object.freeze(cards(input));
    const best = bestFiveHoldem(hand);
    expect(best).toEqual(cards(expected));
    for (const card of best) expect(hand.includes(card)).toBe(true);
  });
});

describe('holdem-evaluate', () => {
  it('encodes and decodes all 52 cards uniquely in 0..51', () => {
    const deck = createDeck();
    const codes = deck.map(encodeCard);
    expect(new Set(codes).size).toBe(52);
    expect(Math.min(...codes)).toBe(0);
    expect(Math.max(...codes)).toBe(51);
    expect(codes.map(decodeCard)).toEqual(deck);
  });

  it('matches exact combinatorics for all 2,598,960 5-card hands', () => {
    const deck = createDeck();
    const counts = new Array(10).fill(0);
    const hand: Card[] = new Array(5);
    for (let a = 0; a < 48; a++) {
      hand[0] = deck[a];
      for (let b = a + 1; b < 49; b++) {
        hand[1] = deck[b];
        for (let c = b + 1; c < 50; c++) {
          hand[2] = deck[c];
          for (let d = c + 1; d < 51; d++) {
            hand[3] = deck[d];
            for (let e = d + 1; e < 52; e++) {
              hand[4] = deck[e];
              counts[evaluateHoldem(hand).category]++;
            }
          }
        }
      }
    }
    expect(counts).toEqual([
      0,
      1302540, // HIGH
      1098240, // PAIR
      123552, // TWO_PAIR
      54912, // TRIPS
      10200, // STRAIGHT
      5108, // FLUSH
      3744, // FULL_HOUSE
      624, // QUADS
      40, // STRAIGHT_FLUSH
    ]);
  });

  it('agrees with brute-force 21-combo best over 20,000 random 7-card hands', () => {
    const deck = createDeck();
    const rand = mulberry32(20261222);
    const seven: Card[] = new Array(7);
    const five: Card[] = new Array(5);
    for (let n = 0; n < 20000; n++) {
      for (let i = 0; i < 7; i++) {
        const j = i + Math.floor(rand() * (52 - i));
        [deck[i], deck[j]] = [deck[j], deck[i]];
        seven[i] = deck[i];
      }
      const fast = evaluateHoldem(seven);
      let best = null as ReturnType<typeof evaluateHoldem> | null;
      for (let skip1 = 0; skip1 < 6; skip1++) {
        for (let skip2 = skip1 + 1; skip2 < 7; skip2++) {
          let k = 0;
          for (let idx = 0; idx < 7; idx++) {
            if (idx !== skip1 && idx !== skip2) five[k++] = seven[idx];
          }
          const ev = evaluateHoldem(five);
          if (!best || compareHoldem(ev, best) > 0) best = ev;
        }
      }
      expect(fast).toEqual(best);
    }
  });

  it('evaluates 6-card hands and orders wheel vs broadway and edge kickers', () => {
    const wheel = evaluateHoldem(cards('As 2h 3c 4d 5s 9c'));
    const sixHigh = evaluateHoldem(cards('2s 3h 4c 5d 6s 9c'));
    const royal = evaluateHoldem(cards('Ts Js Qs Ks As 2c 3d'));
    expect(wheel).toEqual({ category: HOLDEM_CATEGORY.STRAIGHT, ranks: [5] });
    expect(compareHoldem(sixHigh, wheel)).toBeGreaterThan(0);
    expect(royal).toEqual({ category: HOLDEM_CATEGORY.STRAIGHT_FLUSH, ranks: [14] });
    // Three pairs in 7 cards must pick the third pair as kicker over a lower single.
    expect(evaluateHoldem(cards('Ks Kh Qs Qh Js Jh 4c'))).toEqual({
      category: HOLDEM_CATEGORY.TWO_PAIR,
      ranks: [13, 12, 11],
    });
    // Quads + trips must pick the trip rank as kicker.
    expect(evaluateHoldem(cards('As Ah Ac Ad Ks Kh Kc'))).toEqual({
      category: HOLDEM_CATEGORY.QUADS,
      ranks: [14, 13],
    });
    // Two trips must pick the higher trip as three-of-a-kind and lower as pair.
    expect(evaluateHoldem(cards('9s 9h 9c 5s 5h 5d Ac'))).toEqual({
      category: HOLDEM_CATEGORY.FULL_HOUSE,
      ranks: [9, 5],
    });
  });
});

describe('holdem blinds and order', () => {
  it('sets heads-up dealer as SB acting first preflop and BB acting first postflop', () => {
    let state = deal(['As Ks', 'Qh Jd'], '2c 7d 9h Jc Kd', [200, 200], 0);
    expect(state.players.map((p) => p.streetBet)).toEqual([1, 2]);
    expect(state.turnSeat).toBe(0); // Dealer/SB acts first preflop
    state = act(state, { type: 'call' }); // SB calls to 2
    expect(state.turnSeat).toBe(1); // BB gets option to check or raise
    expect(holdemOptions(state, 1)).toMatchObject({
      canCheck: true,
      canRaise: true,
      minRaiseTo: 4,
      maxRaiseTo: 200,
    });
    state = act(state, { type: 'check' });
    expect(state.pending).toBe(true);
    state = advanceStreet(state).state;
    expect(state.street).toBe('flop');
    expect(state.board).toHaveLength(3);
    expect(state.turnSeat).toBe(1); // BB acts first postflop in heads-up
  });

  it('sets 3+ player blinds after dealer and UTG first preflop, SB first postflop', () => {
    let state = deal(['As Ks', 'Qh Jd', 'Ts 9s'], '2c 7d 9h Jc Kd', [200, 200, 200], 0);
    expect(state.players.map((p) => p.streetBet)).toEqual([0, 1, 2]); // seat 1 SB, seat 2 BB
    expect(state.turnSeat).toBe(0); // UTG = dealer in 3-handed
    state = act(state, { type: 'call' });
    state = act(state, { type: 'call' });
    expect(state.turnSeat).toBe(2); // BB still has option
    state = act(state, { type: 'raise', amount: 6 }); // BB exercises option
    expect(state.turnSeat).toBe(0);
    state = act(state, { type: 'call' });
    state = act(state, { type: 'call' });
    expect(state.pending).toBe(true);
    state = advanceStreet(state).state;
    expect(state.turnSeat).toBe(1); // SB acts first postflop
  });

  it('handles short-stack blinds: others call full BB, sole active matched player skips', () => {
    // 3 players: seat 1 SB(200), seat 2 BB(1, all-in), seat 0 UTG(200)
    let state = deal(['As Ks', 'Qh Jd', 'Ts 9s'], '2c 7d 9h Jc Kd', [200, 200, 1], 0);
    expect(state.players[2].status).toBe('allin');
    expect(state.currentBet).toBe(2);
    expect(holdemOptions(state, 0).callAmount).toBe(2); // UTG must still call full BB

    // If UTG folds, SB already posted 1 >= BB's 1, so SB needs no further action!
    const afterFold = applyHoldem(state, 0, { type: 'fold' });
    expect(afterFold.state.pending).toBe(true);
    expect(afterFold.state.revealed).toBe(true);
    expect(afterFold.events.some((e) => e.type === 'reveal')).toBe(true);

    // Heads-up where BB has stack 1: immediately all-in runout on createHoldem.
    const hu = createHoldem({
      players: [
        { seat: 0, stack: 200 },
        { seat: 1, stack: 1 },
      ],
      dealerSeat: 0,
      deck: makeDeck(['As Ks', 'Qh Jd'], '2c 7d 9h Jc Kd'),
    });
    expect(hu.state.pending).toBe(true);
    expect(hu.state.revealed).toBe(true);
    expect(hu.events.some((e) => e.type === 'reveal')).toBe(true);
  });
});

describe.each([4, 10])('holdem with big blind %i', (bigBlind) => {
  const smallBlind = bigBlind / 2;
  const start = (stacks: number[]) =>
    createHoldem({
      players: stacks.map((stack, seat) => ({ seat, stack })),
      dealerSeat: 0,
      deck: makeDeck(['As Ks', 'Qh Jd', 'Ts 9s'], '2c 7d 9h Jc Kd'),
      bigBlind,
    }).state;

  it('posts the blinds and raises at least one big blind on every street', () => {
    let state = start([500, 500, 500]);
    expect(state.players.map((p) => p.streetBet)).toEqual([0, smallBlind, bigBlind]);
    expect([state.currentBet, state.minRaise]).toEqual([bigBlind, bigBlind]);
    expect(holdemOptions(state, 0).minRaiseTo).toBe(bigBlind * 2);
    expect(code(() => act(state, { type: 'raise', amount: bigBlind * 2 - 1 }))).toBe(
      'INVALID_AMOUNT',
    );
    state = act(state, { type: 'raise', amount: bigBlind * 5 });
    state = act(state, { type: 'call' });
    state = act(state, { type: 'call' });
    state = advanceStreet(state).state;
    expect(state.minRaise).toBe(bigBlind);
    expect(holdemOptions(state, state.turnSeat).minRaiseTo).toBe(bigBlind);
  });

  it('handles short all-in blinds and raises', () => {
    const short = start([500, smallBlind - 1, bigBlind - 1]);
    expect(short.players.map((p) => p.status)).toEqual(['active', 'allin', 'allin']);
    expect(holdemOptions(short, 0).callAmount).toBe(bigBlind);

    // An all-in below a full raise does not reopen the betting for a player who already acted.
    let state = start([500, bigBlind * 3 + 1, 500]);
    state = act(state, { type: 'raise', amount: bigBlind * 3 });
    state = act(state, { type: 'raise', amount: bigBlind * 3 + 1 });
    state = act(state, { type: 'call' });
    expect(holdemOptions(state, 0)).toMatchObject({ callAmount: 1, canRaise: false });
  });
});

describe('holdem betting and raise reopening', () => {
  it('implements plan section 2.3 Example 1 (short all-in does not reopen)', () => {
    // 3 players: seat 0 (A, 200), seat 1 (B, 14), seat 2 (C, 200). Dealer = 0 -> A acts first preflop.
    let state = deal(['As Ks', 'Qh Jd', 'Ts 9s'], '2c 7d 9h Jc Kd', [200, 14, 200], 0);
    state = act(state, { type: 'raise', amount: 10 }); // A raises to 10 (minRaise = 8)
    expect([state.currentBet, state.minRaise]).toEqual([10, 8]);

    // B all-in to 14 (short raise of +4 < 8)
    expect(holdemOptions(state, 1)).toMatchObject({
      canRaise: true,
      minRaiseTo: 14,
      maxRaiseTo: 14,
    });
    state = act(state, { type: 'raise', amount: 14 });
    expect([state.currentBet, state.minRaise]).toEqual([14, 8]);
    expect(state.players[1].status).toBe('allin');

    // C has not acted yet -> can raise to at least 22
    expect(holdemOptions(state, 2)).toMatchObject({
      canCheck: false,
      callAmount: 12,
      canRaise: true,
      minRaiseTo: 22,
    });
    state = act(state, { type: 'call' }); // C only calls 14

    // Back to A: A must call 4 (< minRaise 8), so A cannot re-raise
    expect(state.turnSeat).toBe(0);
    expect(holdemOptions(state, 0)).toMatchObject({
      canCheck: false,
      callAmount: 4,
      canRaise: false,
    });
    expect(code(() => act(state, { type: 'raise', amount: 22 }))).toBe('INVALID_ACTION');
  });

  it('implements plan section 2.3 Example 2 (cumulative short all-ins reopen raising)', () => {
    // 4 players: dealer=3, SB=0(B,14), BB=1(C,19), UTG=2(D,200), BTN=3(A,200)
    // Order preflop: 2(D), 3(A), 0(B), 1(C). Have D call, then A->10, B->14 all-in, C->19 all-in, D calls.
    let state = deal(
      ['Qh Jd', 'Ts 9s', '8c 7c', 'As Ks'],
      '2c 7d 9h Jc Kd',
      [14, 19, 200, 200],
      3,
    );
    state = act(state, { type: 'call' }); // seat 2 (D) calls 2
    state = act(state, { type: 'raise', amount: 10 }); // seat 3 (A) raises to 10 (minRaise = 8)
    state = act(state, { type: 'raise', amount: 14 }); // seat 0 (B) all-in to 14
    state = act(state, { type: 'raise', amount: 19 }); // seat 1 (C) all-in to 19
    expect([state.currentBet, state.minRaise]).toEqual([19, 8]);
    state = act(state, { type: 'call' }); // seat 2 (D) calls 19

    // Back to A (seat 3): needs 9 >= minRaise(8), and D is active -> reopened, minRaiseTo = 27!
    expect(state.turnSeat).toBe(3);
    expect(holdemOptions(state, 3)).toMatchObject({
      canCheck: false,
      callAmount: 9,
      canRaise: true,
      minRaiseTo: 27,
    });
    state = act(state, { type: 'raise', amount: 27 });
    expect([state.currentBet, state.minRaise]).toEqual([27, 8]);
  });

  it('disallows raising when all other non-folded players are all-in', () => {
    let state = deal(['As Ks', 'Qh Jd'], '2c 7d 9h Jc Kd', [50, 200], 0);
    state = act(state, { type: 'raise', amount: 50 }); // SB all-in
    expect(holdemOptions(state, 1)).toMatchObject({
      canCheck: false,
      callAmount: 48,
      canRaise: false,
    });
    expect(code(() => act(state, { type: 'raise', amount: 100 }))).toBe('INVALID_ACTION');
  });

  it('rejects illegal actions and invalid amounts without mutating state', () => {
    const state = deal(['As Ks', 'Qh Jd', 'Ts 9s']);
    const before = structuredClone(state);
    expect(code(() => act(state, { type: 'check' }))).toBe('INVALID_ACTION');
    expect(code(() => act(state, { type: 'call' }, 1))).toBe('NOT_YOUR_TURN');
    expect(code(() => act(state, { type: 'raise', amount: 3 }))).toBe('INVALID_AMOUNT');
    expect(code(() => act(state, { type: 'raise', amount: 4.5 }))).toBe('INVALID_AMOUNT');
    expect(code(() => act(state, { type: 'raise', amount: 201 }))).toBe('INVALID_AMOUNT');
    expect(code(() => advanceStreet(state))).toBe('INVALID_ACTION');
    expect(state).toEqual(before);
  });
});

describe('holdem settlement, side pots, split pots and forfeit', () => {
  it('implements plan section 2.5 side-pot example (50 / 120 / 200)', () => {
    // A(seat 0)=50, B(seat 1)=120, C(seat 2)=200; A has best hand, B second, C worst.
    let state = deal(
      ['As Ah', 'Ks Kh', 'Qs Qh'],
      '2c 5d 7h 9c Jd',
      [50, 120, 200],
      0,
    );
    state = act(state, { type: 'raise', amount: 50 }); // A all-in 50
    state = act(state, { type: 'raise', amount: 120 }); // B all-in 120
    state = act(state, { type: 'call' }); // C calls 120? Wait: let's have C bet 200 to test refund!
    // Wait: C cannot raise when A and B are all-in; to get C=200 before B=120, let C raise to 200 first!
    let s2 = deal(['As Ah', 'Ks Kh', 'Qs Qh'], '2c 5d 7h 9c Jd', [50, 120, 200], 2);
    // Dealer=2 -> SB=0(A), BB=1(B), UTG=2(C)
    s2 = act(s2, { type: 'raise', amount: 200 }); // C all-in 200
    s2 = act(s2, { type: 'call' }); // A all-in 50
    const res = applyHoldem(s2, 1, { type: 'call' }); // B all-in 120
    expect(res.state.pending).toBe(true);
    expect(res.state.revealed).toBe(true);

    let cur = res.state;
    // Flop, turn, river, then final showdown step
    cur = advanceStreet(cur).state;
    expect(cur.street).toBe('flop');
    cur = advanceStreet(cur).state;
    expect(cur.street).toBe('turn');
    cur = advanceStreet(cur).state;
    expect(cur.street).toBe('river');
    expect(cur.pending).toBe(true);
    expect(cur.result).toBeNull();
    cur = advanceStreet(cur).state;

    expect(cur.result).not.toBeNull();
    expect(cur.result!.pots).toEqual([
      { amount: 150, winners: [0] },
      { amount: 140, winners: [1] },
    ]);
    expect(cur.pot).toBe(290);
    expect(cur.result!.deltas).toEqual({ 0: 100, 1: 20, 2: -120 });
    expect(cur.players.map((p) => p.stack)).toEqual([150, 140, 80]);
  });

  it('splits the pot when the board plays and assigns each pot remainder clockwise from dealer', () => {
    // 4 players: dealer=0, SB=1, BB=2, UTG=3.
    // Board is a royal flush (Ts Js Qs Ks As) so all remaining players tie!
    // Seat 3 puts in 5 and folds, Seat 0 puts in 10 (all-in), Seat 1 puts in 15 (all-in), Seat 2 puts in 15.
    // Wait: let's engineer odd pots:
    // Seat 0 (stack 7), Seat 1 (stack 12), Seat 2 (stack 12), Seat 3 (stack 200).
    // Dealer = 0 -> SB=1(1), BB=2(2), UTG=3(0), BTN=0(0).
    let state = deal(
      ['2c 3d', '4c 5d', '6c 7d', '8c 9d'],
      'Ts Js Qs Ks As',
      [7, 12, 12, 200],
      0,
    );
    state = act(state, { type: 'raise', amount: 4 }); // seat 3 puts 4
    state = act(state, { type: 'raise', amount: 7 }); // seat 0 all-in 7
    state = act(state, { type: 'raise', amount: 12 }); // seat 1 all-in 12
    state = act(state, { type: 'call' }); // seat 2 all-in 12
    state = act(state, { type: 'fold' }); // seat 3 folds (leaves 4 in main pot)

    while (!state.result) state = advanceStreet(state).state;

    // Main pot (0..7): seat3(4) + seat0(7) + seat1(7) + seat2(7) = 25 -> split 3 ways (0,1,2) = 8 each + 1 odd to seat 1 (first clockwise from dealer 0).
    // Side pot (7..12): seat1(5) + seat2(5) = 10 -> split 2 ways (1,2) = 5 each.
    // Wait: let's also test odd side pot! Make seat 1 & 2 stack 12, seat 3 call 10 then fold? Better: check both pots here and add an odd side pot below.
    expect(state.result.pots).toEqual([
      { amount: 25, winners: [0, 1, 2] },
      { amount: 10, winners: [1, 2] },
    ]);
    // Seat 0: 8 - 7 = +1; Seat 1: (8+1+5) - 12 = +2; Seat 2: (8+5) - 12 = +1; Seat 3: -4
    expect(state.result.deltas).toEqual({ 0: 1, 1: 2, 2: 1, 3: -4 });
    expect(Object.values(state.result.deltas).reduce((a, b) => a + b)).toBe(0);

    // Odd remainder in BOTH main pot and side pot independently (dealer=2 -> clockwise order: 3, 0, 1, 2).
    let oddBoth = deal(
      ['2c 3d', '4c 5d', '6c 7d', '8c 9d'],
      'Ts Js Qs Ks As',
      [5, 10, 10, 200],
      2,
    );
    oddBoth = act(oddBoth, { type: 'raise', amount: 6 }); // seat 1 -> 6
    oddBoth = act(oddBoth, { type: 'call' }); // seat 2 -> 6
    oddBoth = act(oddBoth, { type: 'call' }); // seat 3 -> 6
    oddBoth = act(oddBoth, { type: 'call' }); // seat 0 all-in 5
    oddBoth = advanceStreet(oddBoth).state; // flop
    oddBoth = act(oddBoth, { type: 'fold' }); // seat 3 folds (total 6: 5 in main, 1 in side)
    oddBoth = act(oddBoth, { type: 'raise', amount: 4 }); // seat 1 all-in total 10
    oddBoth = act(oddBoth, { type: 'call' }); // seat 2 all-in total 10
    while (!oddBoth.result) oddBoth = advanceStreet(oddBoth).state;
    // Main pot (0..5): 20 -> split [0,1,2]: 6 each + 2 odd to seat 0 (first clockwise after dealer 2)
    // Side pot (5..10): 5+5+1 = 11 -> split [1,2]: 5 each + 1 odd to seat 1 (first clockwise after dealer 2)
    expect(oddBoth.result.pots).toEqual([
      { amount: 20, winners: [0, 1, 2] },
      { amount: 11, winners: [1, 2] },
    ]);
    expect(oddBoth.result.deltas).toEqual({ 0: 3, 1: 2, 2: 1, 3: -6 });
    expect(Object.values(oddBoth.result.deltas).reduce((a, b) => a + b)).toBe(0);
  });

  it('merges dead money from a disconnected highest bettor into the last pot and ends street on forfeit', () => {
    // 3 players: dealer=0, SB=1, BB=2.
    let state = deal(['As Ah', 'Ks Kh', 'Qs Qh'], '2c 5d 7h 9c Jd', [200, 10, 10], 0);
    state = act(state, { type: 'raise', amount: 50 }); // seat 0 bets 50 (still active, 150 behind)
    state = act(state, { type: 'call' }); // seat 1 all-in 10
    // Before seat 2 acts, seat 0 disconnects and forfeits!
    const afterForfeit = forfeitHoldem(state, 0);
    expect(afterForfeit.state.turnSeat).toBe(2); // seat 2 still must act against currentBet 50 (or call all-in 10)
    let cur = act(afterForfeit.state, { type: 'call' }); // seat 2 all-in 10
    while (!cur.result) cur = advanceStreet(cur).state;

    // Seat 0 (folded) put 50; seats 1 and 2 put 10 each -> total pot 70, all in single pot won by seat 1 (KK > QQ).
    expect(cur.result.pots).toEqual([{ amount: 70, winners: [1] }]);
    expect(cur.result.deltas).toEqual({ 0: -50, 1: 60, 2: -10 });

    // Forfeit ends street immediately when sole remaining active player has matched bet.
    let s2 = deal(['As Ah', 'Ks Kh', 'Qs Qh'], '2c 5d 7h 9c Jd', [200, 10, 200], 0);
    s2 = act(s2, { type: 'raise', amount: 20 }); // seat 0 bets 20
    s2 = act(s2, { type: 'call' }); // seat 1 all-in 10
    // Seat 2 (turnSeat) forfeits -> only seat 0 active with bet 20 >= seat 1's 10 -> street ends & reveals!
    const f2 = forfeitHoldem(s2, 2);
    expect(f2.state.pending).toBe(true);
    expect(f2.state.revealed).toBe(true);

    // Forfeit has no effect on an already all-in player.
    expect(forfeitHoldem(f2.state, 1).events).toEqual([]);
  });

  it('ends immediately on last player standing without revealing cards and refunds uncalled bet', () => {
    let state = deal(['As Ah', '2c 7d']);
    state = act(state, { type: 'raise', amount: 50 }); // SB raises to 50
    state = act(state, { type: 'fold' }); // BB folds
    expect(state.result).toEqual({
      reason: 'last',
      winners: [0],
      pots: [{ amount: 4, winners: [0] }],
      deltas: { 0: 2, 1: -2 },
      revealed: {},
    });
    expect(state.pot).toBe(4);
    expect(state.players.map((p) => p.stack)).toEqual([202, 198]);
  });
});

describe('holdem run it twice', () => {
  const boardA = '2c 5d 7h 9c Jd';
  const boardB = 'Kd 3s 4h 8c Td';

  function start(holes: string[], boards: string, stacks: number[], dealerSeat = 0, runTwice = true) {
    return createHoldem({
      players: stacks.map((stack, seat) => ({ seat, stack })),
      dealerSeat,
      deck: makeDeck(holes, boards),
      runTwice,
    }).state;
  }

  const runOut = (state: HoldemState) => {
    while (!state.result) state = advanceStreet(state).state;
    return state;
  };

  it('splits the whole board after a preflop all-in, the first board taking the odd chip', () => {
    let state = start(['As Ah', '2s 3h', 'Ks Kh'], `${boardA} ${boardB}`, [100, 200, 100]);
    state = act(state, { type: 'raise', amount: 100 });
    state = act(state, { type: 'fold' });
    const revealed = applyHoldem(state, 2, { type: 'call' });
    expect(revealed.events.some((e) => e.type === 'reveal')).toBe(true);
    expect([revealed.state.splitFrom, revealed.state.board2]).toEqual([0, []]);

    const flop = advanceStreet(revealed.state);
    expect(flop.events[0]).toEqual({
      type: 'street',
      street: 'flop',
      cards: cards(boardA).slice(0, 3),
      cards2: cards(boardB).slice(0, 3),
    });
    state = runOut(flop.state);
    expect(state.board).toEqual(cards(boardA));
    expect(state.board2).toEqual(cards(boardB));
    expect(state.result!.pots).toEqual([{ amount: 201, winners: [0, 2] }]);
    expect(state.result!.runs).toEqual([
      { board: cards(boardA), pots: [{ amount: 101, winners: [0] }] },
      { board: cards(boardB), pots: [{ amount: 100, winners: [2] }] },
    ]);
    expect(state.result!.deltas).toEqual({ 0: 1, 1: -1, 2: 0 });
  });

  it.each([false, true])('keeps both players eligible when a disconnect expires after the split (flop dealt: %s)', (flopDealt) => {
    let state = start(['As Ah', 'Ks Kh'], `${boardA} ${boardB}`, [100, 10]);
    state = act(state, { type: 'raise', amount: 10 });
    state = act(state, { type: 'call' });
    if (flopDealt) state = advanceStreet(state).state;

    const settled = runOut(forfeitHoldem(state, 0).state);
    expect(settled.result?.runs).toEqual([
      { board: cards(boardA), pots: [{ amount: 10, winners: [0] }] },
      { board: cards(boardB), pots: [{ amount: 10, winners: [1] }] },
    ]);
  });

  it.each([
    { street: 'flop', shared: 3 },
    { street: 'turn', shared: 4 },
  ])('shares the cards already dealt after a $street all-in', ({ street, shared }) => {
    let state = start(['As Ah', 'Ks Kh'], `${boardA} ${boardB}`, [200, 200]);
    state = act(state, { type: 'call' });
    state = act(state, { type: 'check' });
    state = advanceStreet(state).state;
    while (state.street !== street) {
      state = act(state, { type: 'check' });
      state = act(state, { type: 'check' });
      state = advanceStreet(state).state;
    }
    state = act(state, { type: 'raise', amount: 198 });
    state = act(state, { type: 'call' });
    expect(state.splitFrom).toBe(shared);
    expect(state.board2).toEqual(state.board);

    state = runOut(state);
    expect(state.board).toEqual(cards(boardA));
    expect(state.board2).toEqual([...cards(boardA).slice(0, shared), ...cards(boardB).slice(shared)]);
    expect(state.result!.runs).toHaveLength(2);
    expect(Object.values(state.result!.deltas).reduce((a, b) => a + b)).toBe(0);
  });

  it('can give each board and each side pot a different winner', () => {
    let state = start(['As Ah', 'Ks Kh', 'Qs Qh'], `${boardA} Qd 3s 4h 8c Td`, [50, 120, 200], 2);
    state = act(state, { type: 'raise', amount: 200 });
    state = act(state, { type: 'call' });
    state = runOut(act(state, { type: 'call' }));
    expect(state.result!.pots).toEqual([
      { amount: 150, winners: [0, 2] },
      { amount: 140, winners: [1, 2] },
    ]);
    expect(state.result!.runs!.map((run) => run.pots)).toEqual([
      [{ amount: 75, winners: [0] }, { amount: 70, winners: [1] }],
      [{ amount: 75, winners: [2] }, { amount: 70, winners: [2] }],
    ]);
    expect(state.result!.deltas).toEqual({ 0: 25, 1: -50, 2: 25 });
  });

  it('keeps one board for a river all-in, a hand won by folding, or when turned off', () => {
    let state = start(['As Ah', 'Ks Kh'], `${boardA} ${boardB}`, [200, 200]);
    state = act(state, { type: 'call' });
    state = act(state, { type: 'check' });
    for (let street = 0; street < 3; street++) {
      state = advanceStreet(state).state;
      if (state.street === 'river') break;
      state = act(state, { type: 'check' });
      state = act(state, { type: 'check' });
    }
    state = act(state, { type: 'raise', amount: 198 });
    state = act(state, { type: 'call' });
    expect([state.result?.reason, state.result?.runs, state.board2]).toEqual(['showdown', undefined, []]);

    let folded = start(['As Ah', 'Ks Kh'], `${boardA} ${boardB}`, [200, 200]);
    folded = act(folded, { type: 'raise', amount: 200 });
    folded = act(folded, { type: 'fold' });
    expect([folded.result?.reason, folded.result?.runs]).toEqual(['last', undefined]);

    let off = start(['As Ah', 'Ks Kh'], `${boardA} ${boardB}`, [200, 200], 0, false);
    off = act(off, { type: 'raise', amount: 200 });
    off = runOut(act(off, { type: 'call' }));
    expect([off.result!.runs, off.board2]).toEqual([undefined, []]);
  });

  it('keeps the second runout clear of the hole cards and the first board', () => {
    const state = createHoldem({
      players: [0, 1, 2, 3, 4, 5].map((seat) => ({ seat, stack: 200 })),
      dealerSeat: 0,
      deck: createDeck(),
      runTwice: true,
    }).state;
    const used = [...state.players.flatMap((p) => p.cards), ...state.runout, ...state.runout2];
    expect(new Set(used.map(encodeCard)).size).toBe(22);
  });
});
