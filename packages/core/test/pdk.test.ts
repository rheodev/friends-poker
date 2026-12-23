import { describe, expect, it } from 'vitest';
import {
  analyzePdkPlay,
  applyPdkPass,
  applyPdkPlay,
  autoPdkAction,
  canBeatPdk,
  createPdk,
  createPdkDeck,
  encodeCard,
  findPdkBeatingPlays,
  GameError,
  PDK,
  pdkOptions,
  sameCard,
  shuffleDeck,
  SPADE_3,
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

describe('pdk deck and rules', () => {
  it('builds a 48-card deck without heart/club/diamond 2 or spade A, containing spade 3', () => {
    const deck = createPdkDeck();
    expect(deck).toHaveLength(48);
    expect(deck.some((x) => sameCard(x, SPADE_3))).toBe(true);
    expect(deck.some((x) => x.rank === 2 && x.suit === 0)).toBe(true);
    expect(deck.some((x) => x.rank === 2 && x.suit !== 0)).toBe(false);
    expect(deck.some((x) => x.rank === 14 && x.suit === 0)).toBe(false);
    expect(new Set(deck.map(encodeCard)).size).toBe(48);
  });

  it('recognizes all 7 patterns and last-hand short wings', () => {
    expect(analyzePdkPlay([c(5)])?.type).toBe('SINGLE');
    expect(analyzePdkPlay([c(5, 0), c(5, 1)])?.type).toBe('PAIR');
    expect(analyzePdkPlay([c(5), c(6), c(7), c(8), c(9)])?.type).toBe('STRAIGHT');
    // 2-pair straight is legal in PDK
    expect(analyzePdkPlay([c(5, 0), c(5, 1), c(6, 0), c(6, 1)])?.type).toBe('STRAIGHT_PAIR');
    // Triple + 2 arbitrary cards
    expect(analyzePdkPlay([c(7, 0), c(7, 1), c(7, 2), c(3, 0), c(9, 1)])?.type).toBe('TRIPLE_TWO');
    // Airplane with 4 arbitrary wings
    expect(
      analyzePdkPlay([
        c(5, 0), c(5, 1), c(5, 2),
        c(6, 0), c(6, 1), c(6, 2),
        c(3, 0), c(8, 1), c(9, 2), c(11, 3),
      ])?.type,
    ).toBe('AIRPLANE_TWO');
    // Pure bomb only
    expect(analyzePdkPlay([c(8, 0), c(8, 1), c(8, 2), c(8, 3)])?.type).toBe('BOMB');
    // Bomb with extra card is invalid (unless 5 cards -> triple+2)
    expect(
      analyzePdkPlay([c(8, 0), c(8, 1), c(8, 2), c(8, 3), c(3, 0), c(4, 1)]),
    ).toBeNull();

    // Short triple / short airplane only when isLastHand === true
    expect(analyzePdkPlay([c(7, 0), c(7, 1), c(7, 2)], false)).toBeNull();
    expect(analyzePdkPlay([c(7, 0), c(7, 1), c(7, 2)], true)?.type).toBe('TRIPLE_TWO');
    expect(analyzePdkPlay([c(7, 0), c(7, 1), c(7, 2), c(9, 1)], false)).toBeNull();
    expect(analyzePdkPlay([c(7, 0), c(7, 1), c(7, 2), c(9, 1)], true)?.type).toBe('TRIPLE_TWO');
    expect(
      analyzePdkPlay([c(5, 0), c(5, 1), c(5, 2), c(6, 0), c(6, 1), c(6, 2)], false),
    ).toBeNull();
    expect(
      analyzePdkPlay([c(5, 0), c(5, 1), c(5, 2), c(6, 0), c(6, 1), c(6, 2)], true)?.type,
    ).toBe('AIRPLANE_TWO');
  });

  it('requires spade 3 on the first play', () => {
    const deck = shuffleDeck(createPdkDeck(), rng(3));
    const { state } = createPdk({ seats: [0, 1, 2], deck });
    const starter = state.players.find((p) => p.seat === state.firstSeat)!;
    const nonSpade3 = starter.cards.find((x) => !sameCard(x, SPADE_3))!;
    expect(() => applyPdkPlay(state, state.firstSeat, [nonSpade3])).toThrow(GameError);
    const next = applyPdkPlay(state, state.firstSeat, [SPADE_3]).state;
    expect(next.firstPlayDone).toBe(true);
  });

  it('enforces must-play when any beating play exists', () => {
    const deck = shuffleDeck(createPdkDeck(), rng(5));
    let { state } = createPdk({ seats: [0, 1, 2], deck });
    state.firstPlayDone = true;
    state.turnSeat = 1;
    state.lastPlay = {
      seat: 0,
      cards: [c(6)],
      pattern: analyzePdkPlay([c(6)])!,
    };
    state.players[0].cards = [c(10), c(11)];
    state.players[1].cards = [c(7), c(8)];
    state.players[2].cards = [c(4), c(5)];
    expect(() => applyPdkPass(state, 1)).toThrow(GameError);
    try {
      applyPdkPass(state, 1);
    } catch (err) {
      expect((err as GameError).code).toBe('MUST_PLAY');
    }

    // With no beating card, pass succeeds
    state.players[1].cards = [c(3), c(4)];
    const afterPass = applyPdkPass(state, 1).state;
    expect(afterPass.turnSeat).toBe(2);
  });

  it('enforces highest single rule when next player has 1 card left', () => {
    const deck = shuffleDeck(createPdkDeck(), rng(9));
    let { state } = createPdk({ seats: [0, 1, 2], deck });
    state.firstPlayDone = true;
    state.turnSeat = 0;
    state.lastPlay = null;
    state.players[0].cards = [c(5), c(10), c(13), c(4, 0), c(4, 1)];
    state.players[1].cards = [c(9)]; // next player single!
    state.players[2].cards = [c(6), c(7)];

    // Playing non-max single (10) is rejected
    expect(() => applyPdkPlay(state, 0, [c(10)])).toThrow(GameError);
    // Playing max single (K) is allowed
    expect(applyPdkPlay(state, 0, [c(13)]).state.turnSeat).toBe(1);
    // Playing a pair is allowed even when next player has 1 card
    expect(applyPdkPlay(state, 0, [c(4, 0), c(4, 1)]).state.turnSeat).toBe(1);

    // Following single when next player has 1 card: hints only show K
    state.lastPlay = { seat: 2, cards: [c(9)], pattern: analyzePdkPlay([c(9)])! };
    const hints = findPdkBeatingPlays(state.players[0].cards, state.lastPlay.pattern, {
      nextPlayerSingle: true,
    });
    expect(hints).toEqual([[c(13)]]);
  });

  it('scores 1-card safe, 16-card full shut double, and immediate bomb bonus', () => {
    const deck = shuffleDeck(createPdkDeck(), rng(11));
    let { state } = createPdk({ seats: [0, 1, 2], deck });
    state.firstPlayDone = true;
    state.turnSeat = 0;
    state.lastPlay = null;
    state.players[0].cards = [c(8, 0), c(8, 1), c(8, 2), c(8, 3)];
    state.players[1].cards = [c(3)]; // 1 card -> 0 loss
    state.players[2].cards = createPdkDeck().slice(0, PDK.fullShutCards); // 16 cards -> full shut (32)

    const result = applyPdkPlay(state, 0, state.players[0].cards).state.result!;
    expect(result.winner).toBe(0);
    expect(result.fullShutSeats).toEqual([2]);
    // Base: seat 0 +32, seat 1 0, seat 2 -32
    // Bomb (seat 0): seat 0 +20, seat 1 -10, seat 2 -10
    expect(result.deltas).toEqual({ 0: 52, 1: -10, 2: -42 });
    expect(result.deltas[0] + result.deltas[1] + result.deltas[2]).toBe(0);
  });

  it('completes random games with autoPdkAction and keeps bomb beats valid', () => {
    expect(
      canBeatPdk(
        analyzePdkPlay([c(3, 0), c(3, 1), c(3, 2), c(3, 3)])!,
        analyzePdkPlay([c(2, 0)])!,
      ),
    ).toBe(true);

    for (let seed = 1; seed <= 30; seed++) {
      const deck = shuffleDeck(createPdkDeck(), rng(seed));
      let { state } = createPdk({ seats: [0, 1, 2], deck });
      let steps = 0;
      while (!state.result) {
        const opts = pdkOptions(state, state.turnSeat);
        const act = autoPdkAction(state);
        if (act.type === 'play') {
          state = applyPdkPlay(state, state.turnSeat, act.cards).state;
        } else {
          expect(opts.mustPlay).toBe(false);
          state = applyPdkPass(state, state.turnSeat).state;
        }
        steps++;
        expect(steps).toBeLessThan(300);
      }
      const sum = Object.values(state.result.deltas).reduce((a, b) => a + b, 0);
      expect(sum).toBe(0);
    }
  });
});
