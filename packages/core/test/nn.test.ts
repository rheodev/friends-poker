import { describe, expect, it } from 'vitest';
import {
  applyNnBet,
  applyNnRob,
  applyNnShow,
  autoNnAction,
  compareNn,
  createNn,
  createNnDeck,
  dealNnFifth,
  evaluateNn,
  GameError,
  nnName,
  nnNiuMultiplier,
  settleNn,
  shuffleDeck,
  type Card,
  type NnState,
  type Rank,
  type Suit,
} from '../src';

/** 'AS 10H KD' style: ranks followed by S, H, C or D. */
const cards = (text: string): Card[] =>
  text.split(' ').map((token) => ({
    rank: ({ A: 14, J: 11, Q: 12, K: 13 }[token.slice(0, -1)] ?? Number(token.slice(0, -1))) as Rank,
    suit: 'SHCD'.indexOf(token.slice(-1)) as Suit,
  }));
const hand = (text: string, mode: 'classic' | 'crazy' = 'classic') => evaluateNn(cards(text), mode);
const points = (card: Card) => (card.rank === 14 ? 1 : Math.min(card.rank, 10));

describe('nn evaluate', () => {
  it('recognises every niu value', () => {
    expect(hand('AS 2H 3C 5D 8S')).toMatchObject({ type: 'niu', niu: 9 });
    expect(hand('AS 2H 7C 6D 5S').niu).toBe(1);
    for (let niu = 1; niu <= 9; niu++) {
      const found = hand(`10S JH QC ${niu === 1 ? 'AS' : `${niu}S`} KD`);
      expect(found).toMatchObject({ type: 'niu', niu });
      expect(nnName(found)).toBe(['牛一', '牛二', '牛三', '牛四', '牛五', '牛六', '牛七', '牛八', '牛九'][niu - 1]);
    }
    expect(hand('10S JH QC 4S 6D')).toMatchObject({ niu: 10, multiplier: 4 });
    expect(hand('AS AH 2C 3D 9S')).toMatchObject({ type: 'niu', niu: 0, multiplier: 1 });
  });

  it('splits into a three that is a multiple of ten and the remaining two', () => {
    const [three, two] = hand('8S 7H 5C 9D KS').split;
    expect(three.reduce((s, c) => s + points(c), 0) % 10).toBe(0);
    expect(two).toHaveLength(2);
  });

  it('finds the best combination for every hand of a random sample', () => {
    let seed = 7;
    const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
    for (let n = 0; n < 2_000; n++) {
      const five = shuffleDeck(createNnDeck(), random).slice(0, 5);
      let best = 0;
      for (let mask = 0; mask < 32; mask++) {
        const three = five.filter((_, i) => mask & (1 << i));
        if (three.length !== 3 || three.reduce((s, c) => s + points(c), 0) % 10) continue;
        const rest = five.filter((c) => !three.includes(c)).reduce((s, c) => s + points(c), 0);
        best = Math.max(best, rest % 10 || 10);
      }
      expect(evaluateNn(five, 'classic').niu).toBe(best);
    }
  });

  it('recognises special hands and picks the largest', () => {
    expect(hand('AS AH 2C 2D 3S')).toMatchObject({ type: 'wuxiao', multiplier: 8 });
    // Also a bomb; five small wins.
    expect(hand('AS AH AC AD 2S').type).toBe('wuxiao');
    expect(hand('AS 2H 2C 3D 4S').type).not.toBe('wuxiao');
    expect(hand('9S 9H 9C 9D 2S')).toMatchObject({ type: 'bomb', multiplier: 6 });
    // Also five faces; the bomb wins.
    expect(hand('JS JH JC JD QS').type).toBe('bomb');
    expect(hand('JS JH QC QD KS')).toMatchObject({ type: 'wuhua', multiplier: 5 });
    expect(hand('10S JH QC QD KS')).toMatchObject({ type: 'niu', niu: 10 });
    expect(hand('JS JH QC QD KS', 'crazy').multiplier).toBe(12);
    expect(hand('JS JH JC JD QS', 'crazy').multiplier).toBe(15);
    expect(hand('AS AH AC AD 2S', 'crazy').multiplier).toBe(20);
  });

  it('uses both multiplier tables', () => {
    expect([...Array(11).keys()].map((n) => nnNiuMultiplier(n, 'classic'))).toEqual(
      [1, 1, 1, 1, 1, 1, 1, 2, 2, 3, 4],
    );
    expect([...Array(11).keys()].map((n) => nnNiuMultiplier(n, 'crazy'))).toEqual(
      [1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    );
  });

  it('compares the same type by the largest card, then its suit', () => {
    const beats = (a: string, b: string) => {
      expect(compareNn(hand(a), hand(b))).toBeGreaterThan(0);
      expect(compareNn(hand(b), hand(a))).toBeLessThan(0);
    };
    beats('10S QH KC 3S 4D', '10H JD QC 2S 5D');
    beats('10S JH KS 3S 4D', '10H QD KH 2S 5D');
    beats('10S JH KH 3S 4D', '10H QD KC 2S 5D');
    beats('10S JH KC 3S 4D', '10H QD KD 2S 5D');
    // A is the lowest card.
    beats('AS AH 3C 5D 2S', 'AC AD 2C 4D 9S');
    beats('10S 10H 10C 7S 3D', 'KS KH 5C 4D 9S');
    beats('5S 5H 5C 5D 9S', '4S 4H 4C 4D KS');
    beats('2S 2H 2C 2D KS', 'AS AH AC AD KH');
    beats('AS AH 2C 2D 3S', 'KS KH KC KD QS');
    beats('KS KH KC KD QS', 'JS JH QC QD KH');
    beats('JS JH QC QD KS', '10S JD QS KD KH');
  });
});

const deck = () => createNnDeck();
const start = (players = 4) => createNn({ seats: [...Array(players).keys()], deck: deck(), mode: 'classic' });
const robAll = (state: NnState, scores: (0 | 1 | 2 | 3 | 4)[], pick = 0) =>
  scores.reduce((s, score, seat) => applyNnRob(s, seat, score, () => pick), state);

describe('nn state machine', () => {
  it('deals four cards and then the fifth without duplicates', () => {
    let state = start(6);
    expect(state.players.map((p) => p.cards.length)).toEqual(Array(6).fill(4));
    state = robAll(state, [1, 0, 0, 0, 0, 0]);
    for (let seat = 1; seat < 6; seat++) state = applyNnBet(state, seat, 1);
    state = dealNnFifth(state);
    const dealt = state.players.flatMap((p) => p.cards);
    expect(dealt).toHaveLength(30);
    expect(new Set(dealt.map((c) => `${c.rank}-${c.suit}`)).size).toBe(30);
  });

  it('gives the bank to the highest rob and breaks ties at random', () => {
    expect(robAll(start(), [1, 4, 2, 0])).toMatchObject({ stage: 'bet', bankerSeat: 1, robMultiplier: 4 });
    expect(robAll(start(), [3, 0, 3, 3], 2)).toMatchObject({ bankerSeat: 3, robMultiplier: 3 });
    expect(robAll(start(), [3, 0, 3, 3], 1)).toMatchObject({ bankerSeat: 2 });
  });

  it('picks any player at x1 when nobody robs', () => {
    expect(robAll(start(), [0, 0, 0, 0], 3)).toMatchObject({ bankerSeat: 3, robMultiplier: 1 });
  });

  it('rejects actions from the wrong stage, seat or choice', () => {
    const state = start();
    expect(() => applyNnBet(state, 1, 1)).toThrow(GameError);
    expect(() => applyNnShow(state, 0)).toThrow(GameError);
    expect(() => applyNnRob(state, 5, 1, () => 0)).toThrow(GameError);
    expect(() => applyNnRob(state, 0, 5 as 4, () => 0)).toThrow(GameError);
    const once = applyNnRob(state, 0, 1, () => 0);
    expect(() => applyNnRob(once, 0, 2, () => 0)).toThrow(GameError);
    const betting = robAll(state, [1, 0, 0, 0]);
    expect(() => applyNnBet(betting, 0, 1)).toThrow(GameError);
    expect(() => applyNnBet(betting, 1, 4 as 3)).toThrow(GameError);
    expect(autoNnAction(betting, 0)).toBeNull();
    expect(autoNnAction(betting, 1)).toEqual({ type: 'bet', factor: 1 });
  });

  it('settles every idle player against the banker with a zero sum', () => {
    let state: NnState = {
      ...start(3),
      players: [
        // banker: 牛七, winner: 牛牛, loser: 无牛
        { seat: 0, cards: cards('10S JS QS 3S'), rob: -1, bet: 0, shown: false },
        { seat: 1, cards: cards('10H JH QH 4H'), rob: -1, bet: 0, shown: false },
        { seat: 2, cards: cards('AS AH 2C 3D'), rob: -1, bet: 0, shown: false },
      ],
    };
    state.deck = cards('4D 6C 9C');
    state = robAll(state, [2, 0, 0]);
    state = applyNnBet(applyNnBet(state, 1, 5), 2, 3);
    state = dealNnFifth(state);
    for (const seat of [0, 1, 2]) state = applyNnShow(state, seat);
    const result = settleNn(state);
    expect(result.hands.map((h) => [h.niu, h.multiplier])).toEqual([[7, 2], [10, 4], [0, 1]]);
    // Winner: 2 x 5 x 4. Loser: 2 x 3 x the banker's 2.
    expect(result.deltas).toEqual({ 0: -28, 1: 40, 2: -12 });
    expect(Object.values(result.deltas).reduce((a, b) => a + b, 0)).toBe(0);
    expect(result).toMatchObject({ bankerSeat: 0, robMultiplier: 2, bets: { 1: 5, 2: 3 } });
  });
});
