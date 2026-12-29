import { GameError, nnBankerMs, nnDealMs, NN_BET_CHOICES, NN_ROB_CHOICES, type Card } from '@fgf/core';
import { describe, expect, it } from 'vitest';
import type { HandRecord } from '../src/db/index';
import { DEFAULT_TIMINGS, type Timings } from '../src/room/base-table';
import { NnTable, type NnCommand } from '../src/room/nn-table';
import { FakeClock, player, type Sent } from './helpers';

const TOTAL_HANDS = 3_000;
const LEAK = /"(cards|suit|rank|hands|runout)"/;

function random(seed: number) {
  return (max: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % max;
  };
}

function createNnTable(
  options: {
    players?: number;
    nnBanker?: 'rob' | 'fixed';
    nnFirst?: 'random' | 'host';
    totalHands?: number;
    baseStake?: number;
    timings?: Partial<Timings>;
    saveHand?: (hand: HandRecord) => void;
    randomInt?: (max: number) => number;
  } = {},
) {
  const clock = new FakeClock();
  const log = { sent: [] as Sent[], hands: [] as HandRecord[] };
  const emit = (to: string | null, type: string, payload: unknown) =>
    log.sent.push({ to, type, payload: structuredClone(payload) as any });
  const timings = { ...DEFAULT_TIMINGS, street: 10, settle: 10, ...options.timings };
  const table = new NnTable({
    code: '778899',
    nnBanker: options.nnBanker,
    nnFirst: options.nnFirst,
    host: player(0),
    totalHands: options.totalHands ?? 10,
    baseStake: options.baseStake,
    timings,
    clock,
    randomInt: options.randomInt ?? (() => 0),
    io: {
      send: (id, type, payload) => emit(id, type, payload),
      broadcast: (type, payload) => emit(null, type, payload),
      changed: () => {},
      saveHand: options.saveHand ?? ((hand) => log.hands.push(structuredClone(hand))),
      ended: () => {},
      close: () => {},
    },
  });
  const count = options.players ?? 3;
  for (let i = 0; i < count; i++) table.join(player(i));

  const state = () => table.publicState();
  const seat = (s: number) => state().players.find((p) => p.seat === s)!;
  const deal = () => clock.advance(timings.nnDeal ?? nnDealMs(state().players.length));
  const start = () => {
    for (let i = 1; i < count; i++) table.handle(`p${i}`, { type: 'ready', value: true });
    table.handle('p0', { type: 'start' });
    if (options.nnBanker !== 'fixed') deal();
  };
  const act = (i: number, command: NnCommand) => table.handle(`p${i}`, command);
  const handOf = (i: number): Card[] =>
    log.sent.findLast((m) => m.to === `p${i}` && m.type === 'hand')!.payload.cards;
  return { table, clock, log, state, seat, deal, start, act, handOf };
}

const code = (fn: () => void) => {
  try {
    fn();
  } catch (error) {
    return (error as GameError).code;
  }
};

describe('nn table scenarios', () => {
  const fixedToSettlement = nnDealMs(3, 5) + 5_000 + 1_500;

  it('keeps fixed hands hidden until tapped or five seconds after the last card', () => {
    const t = createNnTable({ nnBanker: 'fixed', nnFirst: 'host' });
    t.start();
    t.act(1, { type: 'bet', factor: 2 });
    expect(t.state().players.every((p) => !p.cardCount)).toBe(true);
    t.act(2, { type: 'bet', factor: 3 });
    t.clock.advance(nnDealMs(3, 5) - 1);
    expect(t.state().phase).toBe('DEALING');
    expect(code(() => t.act(0, { type: 'show' }))).toBe('INVALID_ACTION');
    t.clock.advance(1);
    expect(t.state().deadline - t.clock.now()).toBe(5_000);
    expect(t.state().players.every((p) => p.cardCount === 5 && !p.open.length)).toBe(true);
    t.clock.advance(2_000);
    t.act(0, { type: 'show' });
    expect(t.seat(0).open).toHaveLength(5);
    expect(code(() => t.act(0, { type: 'show' }))).toBe('INVALID_ACTION');
    t.table.leave('p1');
    t.table.join(player(1));
    expect(t.log.sent.some((m) => m.type === 'hand')).toBe(false);
    t.clock.advance(2_999);
    expect(t.seat(1).open).toHaveLength(0);
    t.clock.advance(1);
    expect(t.state().players.every((p) => p.open.length === 5)).toBe(true);
    expect(t.state().deadline).toBe(0);
  });

  it.each([
    [1, 'niu', 0, 1],
    [3, 'niu', 6, 0],
    [2042, 'wuxiao', 0, 0],
  ] as const)('selects the next fixed banker by hand (seed %i)', (seed, type, niu, next) => {
    const t = createNnTable({ nnBanker: 'fixed', nnFirst: 'host', randomInt: random(seed) });
    t.start();
    expect(t.state()).toMatchObject({ phase: 'BETTING', dealerSeat: 0, nnStreak: 1 });
    expect(code(() => t.act(1, { type: 'rob', score: 1 }))).toBe('INVALID_ACTION');
    expect(code(() => t.act(0, { type: 'bet', factor: 2 }))).toBe('INVALID_AMOUNT');
    t.act(1, { type: 'bet', factor: 2 });
    t.act(2, { type: 'bet', factor: 3 });
    t.clock.advance(fixedToSettlement);
    const meta = t.log.sent.findLast((m) => m.type === 'settle')!.payload.meta;
    expect(meta.robMultiplier).toBe(1);
    expect(meta.hands[0]).toMatchObject({ type, niu });
    expect(t.state().nnNextSeat).toBe(next);
    t.clock.advance(10);
    expect(t.state()).toMatchObject({ dealerSeat: next, nnStreak: next === 0 ? 2 : 1 });
  });

  it('skips a disconnected successor and restores the streak on reconnect', () => {
    const t = createNnTable({ nnBanker: 'fixed', nnFirst: 'host', randomInt: random(1) });
    t.start();
    t.clock.advance(20_000 + fixedToSettlement);
    expect(t.state().nnNextSeat).toBe(1);
    t.table.leave('p1');
    expect(t.state().nnNextSeat).toBe(2);
    t.clock.advance(10);
    t.table.join(player(1));
    expect(t.state()).toMatchObject({ dealerSeat: 2, nnStreak: 1 });
  });

  it('draws the first banker once, wraps clockwise and resets on rematch', () => {
    const t = createNnTable({ nnBanker: 'fixed', totalHands: 30, randomInt: random(2) });
    t.start();
    let banker = 2;
    let wrapped = false;
    for (let i = 1; i <= 30; i++) {
      expect(t.state()).toMatchObject({ phase: 'BETTING', dealerSeat: banker, handNo: i });
      t.clock.advance(20_000 + fixedToSettlement);
      const hand = t.log.sent.findLast((m) => m.type === 'settle')!.payload.meta.hands[banker];
      if (hand.type === 'niu' && !hand.niu) {
        banker = (banker + 1) % 3;
        wrapped ||= banker === 0;
      }
      expect(t.state().nnNextSeat).toBe(i === 30 ? -1 : banker);
      t.clock.advance(10);
    }
    expect(wrapped).toBe(true);
    t.act(0, { type: 'rematch' });
    expect(t.state()).toMatchObject({ dealerSeat: -1, nnStreak: 0 });
    t.start();
    expect(t.state().nnStreak).toBe(1);
  });

  it('runs rob, bet, fifth card and auto show, advancing as soon as everyone has chosen', () => {
    const t = createNnTable({ baseStake: 5 });
    t.start();
    expect(t.state()).toMatchObject({ phase: 'BIDDING', dealerSeat: -1, nnMode: 'classic', turnSeat: -1 });
    expect(t.state().deadline - t.clock.now()).toBe(20_000);
    expect(t.handOf(0)).toHaveLength(4);
    expect(code(() => t.act(1, { type: 'bet', factor: 2 }))).toBe('INVALID_ACTION');
    t.act(0, { type: 'rob', score: 2 });
    expect(code(() => t.act(0, { type: 'rob', score: 3 }))).toBe('INVALID_BID');
    t.act(1, { type: 'rob', score: 0 });
    expect(t.state().players.map(({ acted, bid }) => [acted, bid])).toEqual([
      [true, -1], [true, -1], [false, -1],
    ]);
    t.clock.advance(5_000);
    t.act(2, { type: 'rob', score: 1 });

    expect(t.state()).toMatchObject({ phase: 'BANKER', deadline: 0 });
    expect(code(() => t.act(1, { type: 'bet', factor: 5 }))).toBe('INVALID_ACTION');
    t.clock.advance(nnBankerMs(1));
    expect(t.state()).toMatchObject({ phase: 'BETTING', dealerSeat: 0 });
    expect(t.state().players.map((p) => p.bid)).toEqual([2, 0, 1]);
    expect(t.state().deadline - t.clock.now()).toBe(20_000);
    expect(code(() => t.act(0, { type: 'bet', factor: 1 }))).toBe('INVALID_AMOUNT');
    t.act(1, { type: 'bet', factor: 5 });
    expect(t.seat(1)).toMatchObject({ acted: true, double: 0 });
    expect(t.seat(2)).toMatchObject({ acted: false, double: 0 });
    expect(code(() => t.act(1, { type: 'bet', factor: 1 }))).toBe('INVALID_AMOUNT');
    t.act(2, { type: 'bet', factor: 3 });
    expect(t.state().players.map((p) => p.double)).toEqual([0, 5, 3]);
    expect(t.state()).toMatchObject({ phase: 'DEALING', deadline: 0 });
    t.clock.advance(10);

    expect(t.state()).toMatchObject({ phase: 'PLAYING', deadline: 0 });
    expect(t.handOf(1)).toHaveLength(5);
    expect(t.state().players.map((p) => p.open.length)).toEqual([5, 5, 5]);
    expect(JSON.stringify(t.state())).not.toMatch(LEAK);
    const before = t.log.sent.length;
    t.table.join(player(1));
    expect(t.log.sent.slice(before).find((m) => m.to === 'p1' && m.type === 'hand')!.payload.cards).toHaveLength(5);
    t.clock.advance(1_499);
    expect(t.state().phase).toBe('PLAYING');
    t.clock.advance(1);

    expect(t.state().phase).toBe('SETTLING');
    const settle = t.log.sent.findLast((m) => m.type === 'settle')!.payload;
    expect(settle.meta).toMatchObject({ banker: 0, robMultiplier: 2, bets: { 1: 5, 2: 3 } });
    expect(settle.hands).toHaveLength(3);
    expect(settle.deltas.reduce((s: number, d: any) => s + d.delta, 0)).toBe(0);
    for (const { seat, delta } of settle.deltas.slice(1)) {
      const winner = delta > 0 ? seat : 0;
      expect(Math.abs(delta)).toBe(5 * 2 * settle.meta.bets[seat] * settle.meta.hands[winner].multiplier);
    }

    t.clock.advance(10);
    expect(t.state()).toMatchObject({ phase: 'DEALING', handNo: 2, dealerSeat: -1 });
  });

  it('times out with no rob, a 1x bet', () => {
    const t = createNnTable({ totalHands: 1 });
    t.start();
    t.clock.advance(20_000 + nnBankerMs(3));
    expect(t.state().phase).toBe('BETTING');
    expect(t.state().players.map((p) => p.bid)).toEqual([0, 0, 0]);
    t.clock.advance(20_000);
    expect(t.state().players.map((p) => p.double)).toEqual([0, 1, 1]);
    t.clock.advance(10);
    t.clock.advance(1_500);
    expect(t.state().phase).toBe('SETTLING');
    expect(t.log.sent.findLast((m) => m.type === 'settle')!.payload.meta.robMultiplier).toBe(1);
    t.clock.advance(10);
    expect(t.state().phase).toBe('ENDED');
  });

  it('acts after five offline seconds without expiring the seat, then resumes on reconnect', () => {
    const t = createNnTable();
    t.start();
    t.table.leave('p2');
    t.clock.advance(4999);
    expect(t.seat(2)).toMatchObject({ trustee: false, acted: false });
    t.clock.advance(1);
    expect(t.seat(2)).toMatchObject({ trustee: true, acted: true, bid: -1 });
    t.act(0, { type: 'rob', score: 1 });
    t.act(1, { type: 'rob', score: 0 });
    t.clock.advance(nnBankerMs(1));
    expect(t.seat(2)).toMatchObject({ bid: 0, acted: true, double: 0 });

    const before = t.log.sent.length;
    t.table.join(player(2));
    expect(t.seat(2)).toMatchObject({ trustee: false, acted: true, double: 0 });
    t.act(1, { type: 'bet', factor: 2 });
    expect(t.seat(2).double).toBe(1);
    expect(t.log.sent.slice(before).find((m) => m.to === 'p2' && m.type === 'hand')!.payload.cards).toHaveLength(4);
  });

  it('cancels a brief disconnect and reveals all six tied bids before betting', () => {
    const t = createNnTable({ players: 6 });
    t.start();
    t.table.leave('p1');
    t.clock.advance(4500);
    t.table.join(player(1));
    t.clock.advance(1000);
    expect(t.seat(1)).toMatchObject({ trustee: false, acted: false });
    for (let i = 0; i < 6; i++) t.act(i, { type: 'rob', score: 4 });
    t.clock.advance(nnBankerMs(6) - 1);
    expect(t.state().phase).toBe('BANKER');
    expect(t.state().players.every((p) => p.bid === 4)).toBe(true);
    t.clock.advance(1);
    expect(t.state().deadline - t.clock.now()).toBe(20_000);
  });

  it('puts a player in trustee after two missed decisions and resets next hand', () => {
    const t = createNnTable({ players: 2 });
    t.start();
    t.act(0, { type: 'rob', score: 2 });
    t.clock.advance(20_000 + nnBankerMs(1));
    expect(t.seat(1).trustee).toBe(false);
    t.clock.advance(20_000);
    expect(t.seat(1).trustee).toBe(true);
    t.clock.advance(10 + 1_500 + 10);
    t.deal();
    expect(t.seat(1)).toMatchObject({ trustee: false, acted: false, open: [] });
  });

  it('does not report a normal win when saving fails, including on reconnect', () => {
    const t = createNnTable({ saveHand: () => { throw new Error('test save failed'); } });
    t.start();
    t.clock.advance(40_000 + nnBankerMs(3) + 10 + 1_500);
    const failed = { saveFailed: true, winners: [], pot: 0 };
    expect(t.log.sent.at(-1)?.payload).toMatchObject(failed);
    expect(t.state().players.every((p) => p.score === 0)).toBe(true);
    t.table.join(player(1));
    expect(t.log.sent.at(-1)?.payload).toMatchObject(failed);
  });

  it('lets a late joiner watch until the next hand', () => {
    const t = createNnTable({ players: 2 });
    t.start();
    t.table.join(player(2));
    expect(t.seat(2)).toMatchObject({ status: 'spectating', cardCount: 0 });
    expect(code(() => t.act(2, { type: 'rob', score: 1 }))).toBe('INVALID_BID');
    for (let i = 0; i < 4; i++) t.clock.advance(20_000);
    expect(t.state().handNo).toBe(2);
    expect(t.seat(2)).toMatchObject({ status: 'active', cardCount: 4 });
  });
});

describe('nn random bots', () => {
  it(`finishes ${TOTAL_HANDS} hands at 2-6 seats without leaks, stalls or unbalanced scores`, () => {
    const rng = random(20261229);
    let handsDone = 0;
    let rooms = 0;

    while (handsDone < TOTAL_HANDS) {
      const count = 2 + (rooms++ % 5);
      const t = createNnTable({
        players: count,
        totalHands: 20,
        randomInt: rng,
        timings: { reconnect: 30_000, nnDeal: 10, nnBanker: 10, show: 10 },
      });
      t.start();
      let steps = 0;
      while (t.state().phase !== 'ENDED') {
        const s = t.state();
        expect(JSON.stringify(s)).not.toMatch(LEAK);
        const actor = s.players[rng(s.players.length)];
        const i = Number(actor.playerId.slice(1));
        // Occasionally drop or restore a player, never the whole table.
        if (rng(40) === 0 && s.players.filter((p) => p.online).length > 2 && actor.online) {
          t.table.leave(actor.playerId);
        } else if (!actor.online && rng(5) === 0) {
          t.table.join(player(i));
        } else if (rng(10) === 0 || s.phase === 'DEALING' || s.phase === 'BANKER' || s.phase === 'PLAYING' || s.phase === 'SETTLING') {
          t.clock.advance(s.deadline > s.serverTime ? s.deadline - s.serverTime : 30);
        } else if (actor.online && actor.status === 'active') {
          if (s.phase === 'BIDDING' && !actor.acted) {
            t.act(i, { type: 'rob', score: NN_ROB_CHOICES[rng(5)] });
          } else if (s.phase === 'BETTING' && !actor.acted && actor.seat !== s.dealerSeat) {
            t.act(i, { type: 'bet', factor: NN_BET_CHOICES[rng(4)] });
          }
        }
        expect(++steps).toBeLessThan(6_000);
      }
      for (const hand of t.log.hands) {
        expect(hand.scores.reduce((sum, x) => sum + x.delta, 0)).toBe(0);
      }
      expect(t.state().players.reduce((sum, p) => sum + p.score, 0)).toBe(0);
      expect(t.log.hands).toHaveLength(20);
      handsDone += t.log.hands.length;
    }
    console.info('nn bot totals', { hands: handsDone, rooms });
  }, 60_000);
});
