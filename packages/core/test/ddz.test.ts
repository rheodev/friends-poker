import { describe, expect, it } from 'vitest';
import {
  analyzeDdzCandidates,
  analyzeDdzPlay,
  applyDdzBid,
  applyDdzPass,
  applyDdzPlay,
  autoDdzAction,
  BIG_JOKER,
  canBeatDdz,
  createDdz,
  createDdzDeck,
  DDZ,
  decodeCard,
  encodeCard,
  findDdzBeatingPlays,
  GameError,
  shuffleDeck,
  SMALL_JOKER,
  type Card,
  type Rank,
  type Suit,
} from '../src/index';

const c = (rank: Rank, suit: Suit = 0): Card => ({ suit, rank });

function rng(seed: number) {
  return (max: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % max;
  };
}

describe('ddz encoding and deck', () => {
  it('encodes and decodes all 54 cards losslessly', () => {
    const deck = createDdzDeck();
    expect(deck).toHaveLength(54);
    const codes = deck.map(encodeCard);
    expect(new Set(codes).size).toBe(54);
    expect(Math.min(...codes)).toBe(0);
    expect(Math.max(...codes)).toBe(53);
    for (const card of deck) {
      expect(decodeCard(encodeCard(card))).toEqual(card);
    }
    expect(encodeCard(SMALL_JOKER)).toBe(52);
    expect(encodeCard(BIG_JOKER)).toBe(53);
  });
});

describe('ddz-evaluate', () => {
  it('recognizes all 14 valid patterns', () => {
    expect(analyzeDdzPlay([c(3)])?.type).toBe('SINGLE');
    expect(analyzeDdzPlay([c(3, 0), c(3, 1)])?.type).toBe('PAIR');
    expect(analyzeDdzPlay([c(4, 0), c(4, 1), c(4, 2)])?.type).toBe('TRIPLE');
    expect(analyzeDdzPlay([c(4, 0), c(4, 1), c(4, 2), c(9, 3)])?.type).toBe('TRIPLE_ONE');
    expect(analyzeDdzPlay([c(4, 0), c(4, 1), c(4, 2), c(9, 0), c(9, 1)])?.type).toBe('TRIPLE_PAIR');
    expect(analyzeDdzPlay([c(3), c(4), c(5), c(6), c(7)])?.type).toBe('STRAIGHT');
    expect(
      analyzeDdzPlay([c(3, 0), c(3, 1), c(4, 0), c(4, 1), c(5, 0), c(5, 1)])?.type,
    ).toBe('STRAIGHT_PAIR');
    expect(
      analyzeDdzPlay([c(5, 0), c(5, 1), c(5, 2), c(6, 0), c(6, 1), c(6, 2)])?.type,
    ).toBe('AIRPLANE');
    expect(
      analyzeDdzPlay([
        c(5, 0), c(5, 1), c(5, 2),
        c(6, 0), c(6, 1), c(6, 2),
        c(9, 0), c(10, 1),
      ])?.type,
    ).toBe('AIRPLANE_SINGLE');
    expect(
      analyzeDdzPlay([
        c(5, 0), c(5, 1), c(5, 2),
        c(6, 0), c(6, 1), c(6, 2),
        c(9, 0), c(9, 1),
        c(10, 0), c(10, 1),
      ])?.type,
    ).toBe('AIRPLANE_PAIR');
    expect(
      analyzeDdzPlay([c(7, 0), c(7, 1), c(7, 2), c(7, 3), c(3, 0), c(4, 1)])?.type,
    ).toBe('FOUR_TWO_SINGLE');
    expect(
      analyzeDdzPlay([
        c(7, 0), c(7, 1), c(7, 2), c(7, 3),
        c(3, 0), c(3, 1),
        c(4, 0), c(4, 1),
      ])?.type,
    ).toBe('FOUR_TWO_PAIR');
    expect(analyzeDdzPlay([c(8, 0), c(8, 1), c(8, 2), c(8, 3)])?.type).toBe('BOMB');
    expect(analyzeDdzPlay([SMALL_JOKER, BIG_JOKER])?.type).toBe('ROCKET');
  });

  it('rejects 2 and jokers in straights, straight pairs, and airplanes', () => {
    expect(analyzeDdzPlay([c(11), c(12), c(13), c(14), c(2)])).toBeNull();
    expect(analyzeDdzPlay([c(13, 0), c(13, 1), c(14, 0), c(14, 1), c(2, 0), c(2, 1)])).toBeNull();
    expect(
      analyzeDdzPlay([c(14, 0), c(14, 1), c(14, 2), c(2, 0), c(2, 1), c(2, 2)]),
    ).toBeNull();
    expect(analyzeDdzPlay([c(3), c(4), c(5), c(6)])).toBeNull();
    expect(analyzeDdzPlay([c(3, 0), c(3, 1), c(4, 0), c(4, 1)])).toBeNull();
    expect(analyzeDdzPlay([c(3), c(4), c(5), c(6), SMALL_JOKER])).toBeNull();
  });

  it('handles ambiguous airplane splits', () => {
    // 333 444 555 666 -> pure 4-airplane OR 3-airplane with 3 singles (444555666 + 333 / 333444555 + 666)
    const cards = [
      c(3, 0), c(3, 1), c(3, 2),
      c(4, 0), c(4, 1), c(4, 2),
      c(5, 0), c(5, 1), c(5, 2),
      c(6, 0), c(6, 1), c(6, 2),
    ];
    const cands = analyzeDdzCandidates(cards);
    expect(cands.some((p) => p.type === 'AIRPLANE' && p.length === 4)).toBe(true);
    expect(
      cands.some((p) => p.type === 'AIRPLANE_SINGLE' && p.length === 3 && p.mainWeight === 6),
    ).toBe(true);
    // Leading picks pure airplane
    expect(analyzeDdzPlay(cards)?.type).toBe('AIRPLANE');
    // Following a 3-airplane+singles ending in 5 chooses mainWeight 6 interpretation
    const follow = analyzeDdzPlay(cards, {
      type: 'AIRPLANE_SINGLE',
      mainWeight: 5,
      length: 3,
      cardCount: 12,
    });
    expect(follow).toEqual({
      type: 'AIRPLANE_SINGLE',
      mainWeight: 6,
      length: 3,
      cardCount: 12,
    });

    // 333 444 5555 (10 cards) -> 2-airplane with 2 pairs (5555 split into two pairs)
    const ten = [
      c(3, 0), c(3, 1), c(3, 2),
      c(4, 0), c(4, 1), c(4, 2),
      c(5, 0), c(5, 1), c(5, 2), c(5, 3),
    ];
    expect(analyzeDdzPlay(ten)?.type).toBe('AIRPLANE_PAIR');
  });

  it('enforces bomb/rocket/four-with-two hierarchy', () => {
    const fourTwo = analyzeDdzPlay([c(14, 0), c(14, 1), c(14, 2), c(14, 3), c(3), c(4)])!;
    const bomb3 = analyzeDdzPlay([c(3, 0), c(3, 1), c(3, 2), c(3, 3)])!;
    const bomb2 = analyzeDdzPlay([c(2, 0), c(2, 1), c(2, 2), c(2, 3)])!;
    const rocket = analyzeDdzPlay([SMALL_JOKER, BIG_JOKER])!;
    expect(canBeatDdz(fourTwo, bomb3)).toBe(false);
    expect(canBeatDdz(bomb3, fourTwo)).toBe(true);
    expect(canBeatDdz(bomb2, bomb3)).toBe(true);
    expect(canBeatDdz(bomb3, bomb2)).toBe(false);
    expect(canBeatDdz(rocket, bomb2)).toBe(true);
    expect(canBeatDdz(bomb2, rocket)).toBe(false);
  });

  it('finds beating plays including bombs and rocket', () => {
    const hand = [c(5), c(9), c(7, 0), c(7, 1), c(7, 2), c(7, 3), SMALL_JOKER, BIG_JOKER];
    const target = analyzeDdzPlay([c(8)])!;
    const hints = findDdzBeatingPlays(hand, target);
    expect(hints.length).toBeGreaterThanOrEqual(3);
    expect(hints[0]).toEqual([c(9)]);
    expect(hints[hints.length - 1]).toEqual([BIG_JOKER, SMALL_JOKER]);
  });
});

describe('ddz state machine', () => {
  it('handles bidding, instant 3-bid, redeal, and forced landlord after 3 redeals', () => {
    const deck = shuffleDeck(createDdzDeck(), rng(1));
    let { state } = createDdz({ seats: [0, 1, 2], firstBidderSeat: 0, deck });
    expect(state.players.map((p) => p.cards.length)).toEqual([17, 17, 17]);

    // Invalid bid (0 is ok, 4 is invalid)
    expect(() => applyDdzBid(state, 1, 2)).toThrow(GameError);
    state = applyDdzBid(state, 0, 1).state;
    expect(() => applyDdzBid(state, 1, 1)).toThrow(GameError);
    state = applyDdzBid(state, 1, 3).state;
    expect(state.stage).toBe('playing');
    expect(state.landlordSeat).toBe(1);
    expect(state.turnSeat).toBe(1);
    expect(state.players[1].cards).toHaveLength(20);
    expect(state.kittyRevealed).toBe(true);

    // Three passes -> redeal
    let r = createDdz({ seats: [0, 1, 2], firstBidderSeat: 0, deck, redealCount: 0 });
    r = applyDdzBid(r.state, 0, 0);
    r = applyDdzBid(r.state, 1, 0);
    r = applyDdzBid(r.state, 2, 0);
    expect(r.events.some((e) => e.type === 'redeal')).toBe(true);
    expect(r.state.redealCount).toBe(1);

    // Third redeal forces firstBidderSeat as landlord with bid 1
    let f = createDdz({ seats: [0, 1, 2], firstBidderSeat: 2, deck, redealCount: DDZ.maxRedeals - 1 });
    f = applyDdzBid(f.state, 2, 0);
    f = applyDdzBid(f.state, 0, 0);
    f = applyDdzBid(f.state, 1, 0);
    expect(f.state.stage).toBe('playing');
    expect(f.state.landlordSeat).toBe(2);
    expect(f.state.highestBid).toBe(1);
    expect(f.events.some((e) => e.type === 'landlord' && e.forced)).toBe(true);
  });

  it('scores spring, anti-spring, bombs, and caps multiplier at 64', () => {
    const deck = shuffleDeck(createDdzDeck(), rng(7));
    // Construct a controlled playing state for spring with 1 bomb
    let { state } = createDdz({ seats: [0, 1, 2], firstBidderSeat: 0, deck });
    state = applyDdzBid(state, 0, 3).state;
    // Replace hands directly on a cloned state for deterministic spring test
    state.players[0].cards = [c(8, 0), c(8, 1), c(8, 2), c(8, 3)];
    state.players[1].cards = [c(3, 0)];
    state.players[2].cards = [c(4, 0)];
    const springRes = applyDdzPlay(state, 0, state.players[0].cards).state.result!;
    expect(springRes.landlordWon).toBe(true);
    expect(springRes.spring).toBe('spring');
    expect(springRes.multiplier).toBe(4); // 1 bomb (x2) * spring (x2)
    expect(springRes.deltas).toEqual({ 0: 24, 1: -12, 2: -12 });

    // Anti-spring: landlord plays once, peasant wins
    let anti = createDdz({ seats: [0, 1, 2], firstBidderSeat: 0, deck }).state;
    anti = applyDdzBid(anti, 0, 2).state;
    anti = applyDdzBid(anti, 1, 0).state;
    anti = applyDdzBid(anti, 2, 0).state;
    anti.players[0].cards = [c(3), c(5)];
    anti.players[1].cards = [c(9)];
    anti.players[2].cards = [c(10)];
    anti = applyDdzPlay(anti, 0, [c(3)]).state;
    const antiRes = applyDdzPlay(anti, 1, [c(9)]).state.result!;
    expect(antiRes.landlordWon).toBe(false);
    expect(antiRes.spring).toBe('anti-spring');
    expect(antiRes.multiplier).toBe(2);
    expect(antiRes.deltas).toEqual({ 0: -8, 1: 4, 2: 4 });

    // Multiplier cap at 64
    let capped = createDdz({ seats: [0, 1, 2], firstBidderSeat: 0, deck }).state;
    capped = applyDdzBid(capped, 0, 1).state;
    capped = applyDdzBid(capped, 1, 0).state;
    capped = applyDdzBid(capped, 2, 0).state;
    capped.bombCount = 6; // already 64x
    capped.players[0].cards = [SMALL_JOKER, BIG_JOKER];
    capped.players[1].cards = [c(3)];
    capped.players[2].cards = [c(4)];
    const cappedRes = applyDdzPlay(capped, 0, [SMALL_JOKER, BIG_JOKER]).state.result!;
    expect(cappedRes.multiplier).toBe(DDZ.maxMultiplier);
  });

  it('rejects illegal moves without mutating original state', () => {
    const deck = shuffleDeck(createDdzDeck(), rng(42));
    let { state } = createDdz({ seats: [0, 1, 2], firstBidderSeat: 0, deck });
    state = applyDdzBid(state, 0, 3).state;
    const snapshot = JSON.stringify(state);
    expect(() => applyDdzPass(state, 0)).toThrow(GameError);
    expect(() => applyDdzPlay(state, 1, [state.players[1].cards[0]])).toThrow(GameError);
    expect(() => applyDdzPlay(state, 0, [c(3), c(3)])).toThrow(GameError);
    expect(JSON.stringify(state)).toBe(snapshot);
  });

  it('always finishes games using autoDdzAction with zero-sum deltas', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const deck = shuffleDeck(createDdzDeck(), rng(seed));
      let { state } = createDdz({ seats: [0, 1, 2], firstBidderSeat: seed % 3, deck });
      state = applyDdzBid(state, state.turnSeat, 1).state;
      while (state.stage === 'bidding') {
        state = applyDdzBid(state, state.turnSeat, 0).state;
      }
      let steps = 0;
      while (!state.result) {
        const act = autoDdzAction(state);
        state =
          act.type === 'play'
            ? applyDdzPlay(state, state.turnSeat, act.cards).state
            : applyDdzPass(state, state.turnSeat).state;
        steps++;
        expect(steps).toBeLessThan(300);
      }
      const sum = Object.values(state.result.deltas).reduce((a, b) => a + b, 0);
      expect(sum).toBe(0);
    }
  });
});
