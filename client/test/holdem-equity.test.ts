import { describe, expect, it } from 'vitest';
import { decodeCard } from '../assets/scripts/shared/protocol';
import { showdownEquity } from '../assets/scripts/views/holdem-equity';

const players = [
  { seat: 1, status: 'active' },
  { seat: 4, status: 'allin' },
  { seat: 5, status: 'folded' },
  { seat: 6, status: 'spectating' },
];
const revealed = [
  { seat: 1, cards: [12, 25].map(decodeCard) }, // AA
  { seat: 4, cards: [11, 24].map(decodeCard) }, // KK
];
const turn = [0, 14, 31, 45]; // 2 3 7 8, rainbow

describe('public all-in equity', () => {
  it('requires a live viewer, a closed all-in and complete public hands', () => {
    for (const viewer of [undefined, 5, 6]) {
      expect(showdownEquity(players, viewer, revealed, turn)).toBeUndefined();
    }
    expect(showdownEquity(players, 1, [], turn)).toBeUndefined();
    expect(showdownEquity(players, 1, revealed.slice(1), turn)).toBeUndefined();
    const betting = players.map(p => ({ ...p, status: 'active' })).slice(0, 2);
    expect(showdownEquity(betting, 1, revealed, turn)).toBeUndefined();
  });

  it('samples preflop consistently and counts all flop pairs exactly', () => {
    const pre = showdownEquity(players, 1, revealed, [])!;
    expect(pre).toEqual(showdownEquity(players, 4, revealed, []));
    expect(pre.get(1)).toBeGreaterThan(0.75);
    expect(pre.get(1)).toBeLessThan(0.9);
    // KK needs a king without an ace: 2 * 41 + both kings.
    const flop = showdownEquity(players, 1, revealed, turn.slice(0, 3))!;
    expect(flop.get(4)).toBeCloseTo(83 / 990, 10);
  });

  it('keeps folded cards unknown and updates on the river', () => {
    const extra = { seat: 5, cards: [37, 50].map(decodeCard) };
    const equity = showdownEquity(players, 1, [...revealed, extra], turn)!;
    expect(equity).toEqual(new Map([[1, 42 / 44], [4, 2 / 44]]));
    expect(showdownEquity(players, 1, revealed, [...turn, 37])?.get(4)).toBe(1);
  });

  it('splits a board-playing tie three ways', () => {
    const live = [...players, { seat: 7, status: 'allin' }];
    const hands = [...revealed, { seat: 7, cards: [2, 3].map(decodeCard) }];
    const equity = showdownEquity(live, 7, hands, [34, 35, 36, 37, 38])!;
    expect([...equity.values()]).toEqual([1 / 3, 1 / 3, 1 / 3]);
  });
});
