import {
  analyzeDdzPlay,
  decodeCard,
  encodeCard,
  findDdzBeatingPlays,
  GameError,
  type Card,
} from '@fgf/core';
import { describe, expect, it } from 'vitest';
import type { HandRecord } from '../src/db/index';
import { DEFAULT_TIMINGS, type Timings } from '../src/room/base-table';
import { DdzTable, type DdzCommand } from '../src/room/ddz-table';
import { FakeClock, player, type Sent } from './helpers';

const TOTAL_HANDS = 3_000;

function random(seed: number) {
  return (max: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % max;
  };
}

function createDdzTable(
  options: {
    players?: number;
    ddzDouble?: boolean;
    totalHands?: number;
    timings?: Partial<Timings>;
    randomInt?: (max: number) => number;
    onMessage?: (message: Sent) => void;
    saveHand?: (hand: HandRecord) => void;
  } = {},
) {
  const clock = new FakeClock();
  const log = { sent: [] as Sent[], hands: [] as HandRecord[], ended: 0, closed: 0 };
  const emit = (to: string | null, type: string, payload: unknown) => {
    const message = { to, type, payload: structuredClone(payload) as any };
    if (options.onMessage) options.onMessage(message);
    else log.sent.push(message);
  };
  const timings = { ...DEFAULT_TIMINGS, ...options.timings };
  const table = new DdzTable({
    code: '112233',
    host: player(0),
    totalHands: options.totalHands ?? 10,
    ddzDouble: options.ddzDouble,
    timings,
    clock,
    randomInt: options.randomInt ?? (() => 0),
    io: {
      send: (id, type, payload) => emit(id, type, payload),
      broadcast: (type, payload) => emit(null, type, payload),
      changed: () => {},
      saveHand: options.saveHand ?? ((hand) => log.hands.push(structuredClone(hand))),
      ended: () => log.ended++,
      close: () => log.closed++,
    },
  });
  for (let i = 0; i < (options.players ?? 3); i++) table.join(player(i));

  const state = () => table.publicState();
  const seat = (s: number) => state().players.find((p) => p.seat === s)!;
  const deal = () => clock.advance(3 * 17 * Math.min(timings.deal, 25));
  const start = () => {
    for (const p of state().players) {
      if (p.seat !== 0) table.handle(p.playerId, { type: 'ready', value: true });
    }
    table.handle('p0', { type: 'start' });
    deal();
  };
  const handOf = (playerId: string): Card[] =>
    log.sent.findLast((m) => m.to === playerId && m.type === 'hand')!.payload.cards;
  return { table, clock, log, state, seat, deal, start, handOf, timings };
}

describe('ddz table scenarios', () => {
  it('enforces exactly 3 players to start and caps room at 3 seats', () => {
    const t = createDdzTable({ players: 2 });
    t.table.handle('p1', { type: 'ready', value: true });
    expect(() => t.table.handle('p0', { type: 'start' })).toThrow(GameError);
    t.table.join(player(2));
    expect(() => t.table.join(player(3))).toThrow(GameError);
    t.table.handle('p2', { type: 'ready', value: true });
    t.table.handle('p0', { type: 'start' });
    t.deal();
    expect(t.state().phase).toBe('BIDDING');
    expect(t.state().players.map((p) => p.cardCount)).toEqual([17, 17, 17]);
  });

  it('redeals on three passes and forces landlord on 3rd redeal', () => {
    const t = createDdzTable({ timings: { deal: 1, redeal: 10, kittyReveal: 10 } });
    t.start();
    for (let r = 0; r < 2; r++) {
      for (let i = 0; i < 3; i++) {
        const s = t.state();
        t.table.handle(t.seat(s.turnSeat).playerId, { type: 'bid', turnSeq: s.turnSeq, score: 0 });
      }
      expect(t.log.sent.filter((m) => m.type === 'redeal')).toHaveLength(r + 1);
      expect(t.state().handNo).toBe(1);
      t.clock.advance(10 + 3 * 17);
      expect(t.state().phase).toBe('BIDDING');
    }
    // 3rd round of all passes forces landlord
    for (let i = 0; i < 3; i++) {
      const s = t.state();
      t.table.handle(t.seat(s.turnSeat).playerId, { type: 'bid', turnSeq: s.turnSeq, score: 0 });
    }
    expect(t.state().landlordSeat).toBe(0);
    expect(t.state().bid).toBe(1);
    t.clock.advance(10);
    expect(t.state().phase).toBe('PLAYING');
    expect(t.seat(0).cardCount).toBe(20);
  });

  it('puts offline expired player in trustee mode and cancels on reconnect', () => {
    const t = createDdzTable({
      timings: { deal: 1, reconnect: 100, trustee: 50, kittyReveal: 10, settle: 10 },
    });
    t.start();
    t.table.leave('p0');
    t.clock.advance(100);
    expect(t.seat(0).trustee).toBe(true);
    // Trustee bids 0 automatically after 50ms
    t.clock.advance(50);
    expect(t.seat(0).bid).toBe(0);
    // Reconnect clears trustee and resends hand
    const sentBefore = t.log.sent.length;
    t.table.join(player(0));
    expect(t.seat(0).trustee).toBe(false);
    expect(t.log.sent.slice(sentBefore).some((m) => m.to === 'p0' && m.type === 'hand')).toBe(true);
  });

  it('gives five seconds to follow only when nothing beats the last play', () => {
    const seen = new Set<boolean>();
    for (let seed = 1; seed <= 20 && seen.size < 2; seed++) {
      const t = createDdzTable({ timings: { deal: 1, kittyReveal: 10 }, randomInt: random(seed) });
      t.start();
      const bid = t.state();
      t.table.handle(t.seat(bid.turnSeat).playerId, { type: 'bid', turnSeq: bid.turnSeq, score: 3 });
      t.clock.advance(10);
      while (t.state().phase === 'PLAYING' && seen.size < 2) {
        const s = t.state();
        const actor = t.seat(s.turnSeat);
        const following = s.lastPlaySeat >= 0 && s.lastPlaySeat !== s.turnSeat;
        const hints = following
          ? findDdzBeatingPlays(t.handOf(actor.playerId), analyzeDdzPlay(s.lastPlay.map(decodeCard)))
          : [];
        const noBeat = following && hints.length === 0;
        expect(s.deadline - t.clock.now()).toBe(noBeat ? 5_000 : 20_000);
        if (following) seen.add(noBeat);
        if (noBeat) {
          t.clock.advance(5_000);
          expect(t.state().turnSeq).toBe(s.turnSeq + 1);
          expect(t.seat(actor.seat).cardCount).toBe(actor.cardCount);
        } else if (following) {
          // Pass while able to beat, so the lead builds up unbeatable spots.
          t.table.handle(actor.playerId, { type: 'pass', turnSeq: s.turnSeq });
        } else {
          t.clock.advance(20_000);
        }
      }
    }
    expect(seen.size).toBe(2);
  });

  it('uses one five-second deadline and defaults offline and timed-out players without erasing choices', () => {
    const t = createDdzTable({ ddzDouble: true, timings: { deal: 1, kittyReveal: 10 } });
    t.start();
    t.table.leave('p2');
    t.table.handle('p0', { type: 'bid', score: 3, turnSeq: t.state().turnSeq });
    expect(t.state().phase).toBe('DEALING');
    t.clock.advance(10);
    const deadline = t.clock.now() + 5000;
    expect(t.state()).toMatchObject({ phase: 'DOUBLING', turnSeat: -1, deadline });
    expect(t.seat(2)).toMatchObject({ online: false, double: 1 });
    t.clock.advance(4999);
    t.table.handle('p0', { type: 'double', factor: 4 });
    expect(t.state()).toMatchObject({ phase: 'DOUBLING', deadline });
    expect(t.seat(1).double).toBe(0);
    t.clock.advance(1);
    expect(t.state()).toMatchObject({ phase: 'PLAYING', turnSeat: 0 });
    expect(t.state().players.map((p) => p.double)).toEqual([4, 1, 1]);
  });

  it('defaults a player who disconnects during doubling and starts once the other choices are in', () => {
    const t = createDdzTable({ ddzDouble: true, timings: { deal: 1, kittyReveal: 10 } });
    t.start();
    t.table.handle('p0', { type: 'bid', score: 3, turnSeq: t.state().turnSeq });
    t.clock.advance(10);
    t.table.handle('p0', { type: 'double', factor: 2 });
    t.table.handle('p2', { type: 'double', factor: 4 });
    t.table.leave('p1');
    expect(t.state()).toMatchObject({ phase: 'PLAYING', turnSeat: 0 });
    expect(t.state().players.map((p) => p.double)).toEqual([2, 1, 4]);
    t.table.join(player(1));
    expect(t.seat(1)).toMatchObject({ online: true, double: 1 });
  });
});

describe('ddz random bots', () => {
  it(`finishes ${TOTAL_HANDS} hands without leaks, stalls or unbalanced scores`, () => {
    const rng = random(20261223);
    let handsDone = 0;
    let redeals = 0;
    let rooms = 0;
    const timings = { ...DEFAULT_TIMINGS, deal: 1, redeal: 1, kittyReveal: 1, settle: 1, trustee: 1, reconnect: 10, doubling: 5 };

    while (handsDone < TOTAL_HANDS) {
      rooms++;
      const ddzMode = rng(2) ? 'rob' : 'score';
      const ddzDouble = Boolean(rng(2));
      const ddzShow = Boolean(rng(2));
      const ddzCap = ([64, 256, 0] as const)[rng(3)];
      const clock = new FakeClock();
      const handMap = new Map<string, Card[]>();
      const table = new DdzTable({
        code: '123456',
        host: player(0),
        totalHands: 20,
        timings,
        clock,
        ddzMode,
        ddzDouble,
        ddzShow,
        ddzCap,
        randomInt: rng,
        io: {
          send: (id, type, payload: any) => {
            if (type === 'hand') handMap.set(id, payload.cards);
          },
          broadcast: (_type, _payload) => {
            if (_type === 'redeal') redeals++;
          },
          changed: () => {},
          saveHand: (hand) => {
            expect(hand.scores.reduce((s, x) => s + x.delta, 0)).toBe(0);
            const landlord = hand.scores.find((p) => p.seat === hand.dealerSeat)!;
            expect(hand.pot).toBe(Math.abs(landlord.delta));
            handsDone++;
          },
          ended: () => {},
          close: () => {},
        },
      });
      let shownHand = 0;
      for (let i = 0; i < 3; i++) table.join(player(i));
      table.handle('p1', { type: 'ready', value: true });
      table.handle('p2', { type: 'ready', value: true });
      table.handle('p0', { type: 'start' });

      let steps = 0;
      while (table.publicState().phase !== 'ENDED') {
        const s = table.publicState();
        const json = JSON.stringify(s);
        expect(json).not.toMatch(/"(cards|suit|rank|hands|runout)"/);
        for (const p of s.players) {
          const shown = s.phase === 'PLAYING' && s.handNo === shownHand && p.seat === s.landlordSeat;
          expect(p.open).toEqual(shown ? handMap.get(p.playerId)!.map(encodeCard) : []);
        }
        if (s.phase === 'DEALING' || s.phase === 'SETTLING') {
          clock.advance(60);
        } else if (s.phase === 'DOUBLING') {
          if (rng(4) === 0) {
            clock.advance(s.deadline - clock.now());
          } else {
            const pending = s.players.filter((p) => p.double === 0);
            const factor = ([1, 2, 4] as const)[rng(3)];
            table.handle(pending[rng(pending.length)].playerId, { type: 'double', factor });
          }
        } else if (s.phase === 'BIDDING') {
          const p = s.players.find((x) => x.seat === s.turnSeat)!;
          if (ddzMode === 'rob') {
            table.handle(p.playerId, { type: 'rob', turnSeq: s.turnSeq, want: rng(3) !== 0 });
          } else {
            const choices = [0, 1, 2, 3].filter((b) => b === 0 || b > s.bid);
            const score = choices[rng(choices.length)] as 0 | 1 | 2 | 3;
            table.handle(p.playerId, { type: 'bid', turnSeq: s.turnSeq, score });
          }
        } else if (s.phase === 'PLAYING') {
          const p = s.players.find((x) => x.seat === s.turnSeat)!;
          const myCards = handMap.get(p.playerId)!;
          expect(myCards).toHaveLength(p.cardCount);
          if (ddzShow && p.seat === s.landlordSeat && p.cardCount === 20 && rng(2)) {
            table.handle(p.playerId, { type: 'show', turnSeq: s.turnSeq });
            shownHand = s.handNo;
          }
          const isLead = s.lastPlaySeat === -1 || s.lastPlaySeat === p.seat;
          if (!isLead && rng(3) === 0) {
            table.handle(p.playerId, { type: 'pass', turnSeq: s.turnSeq });
          } else {
            const target = isLead ? null : analyzeDdzPlay(s.lastPlay.map(decodeCard));
            const hints = findDdzBeatingPlays(myCards, target);
            if (hints.length === 0) {
              table.handle(p.playerId, { type: 'pass', turnSeq: s.turnSeq });
            } else {
              const pick = hints[rng(hints.length)];
              table.handle(p.playerId, {
                type: 'play',
                turnSeq: s.turnSeq,
                cards: pick.map(encodeCard),
              });
            }
          }
        }
        steps++;
        expect(steps).toBeLessThan(8_000);
      }
      const totalScore = table.publicState().players.reduce((sum, p) => sum + p.score, 0);
      expect(totalScore).toBe(0);
    }
    expect(handsDone).toBeGreaterThanOrEqual(TOTAL_HANDS);
    console.info('ddz bot totals', { hands: handsDone, redeals, rooms });
  }, 30_000);
});
