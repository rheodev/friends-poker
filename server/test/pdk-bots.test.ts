import {
  analyzePdkPlay,
  decodeCard,
  encodeCard,
  findPdkBeatingPlays,
  GameError,
  nextSeat,
  sameCard,
  SPADE_3,
  type Card,
} from '@fgf/core';
import { describe, expect, it } from 'vitest';
import type { HandRecord } from '../src/db/index';
import { DEFAULT_TIMINGS, type Timings } from '../src/room/base-table';
import { PdkTable } from '../src/room/pdk-table';
import { FakeClock, player, type Sent } from './helpers';

const TOTAL_HANDS = 3_000;

function random(seed: number) {
  return (max: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % max;
  };
}

function createPdkTable(
  options: {
    players?: number;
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
  const table = new PdkTable({
    code: '445566',
    host: player(0),
    totalHands: options.totalHands ?? 10,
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
  const deal = () => clock.advance(3 * 16 * Math.min(timings.deal, 25));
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

describe('pdk table scenarios', () => {
  it('enforces 3 players, starts with Spade 3 holder, and puts expired player in trustee', () => {
    const t = createPdkTable({
      players: 2,
      timings: { deal: 1, reconnect: 100, trustee: 50, settle: 10 },
    });
    t.table.handle('p1', { type: 'ready', value: true });
    expect(() => t.table.handle('p0', { type: 'start' })).toThrow(GameError);
    t.table.join(player(2));
    expect(() => t.table.join(player(3))).toThrow(GameError);
    t.table.handle('p2', { type: 'ready', value: true });
    t.table.handle('p0', { type: 'start' });
    t.deal();

    const s = t.state();
    expect(s.phase).toBe('PLAYING');
    const starter = t.seat(s.turnSeat);
    expect(t.handOf(starter.playerId).some((c) => sameCard(c, SPADE_3))).toBe(true);

    // Expire starter into trustee -> automatically plays Spade 3
    t.table.leave(starter.playerId);
    t.clock.advance(100);
    expect(t.seat(starter.seat).trustee).toBe(true);
    t.clock.advance(50);
    expect(t.state().turnSeat).not.toBe(starter.seat);
    expect(t.seat(starter.seat).cardCount).toBeLessThan(16);

    // Reconnect clears trustee and resends updated remaining cards
    const before = t.log.sent.length;
    t.table.join(player(starter.seat));
    expect(t.seat(starter.seat).trustee).toBe(false);
    expect(
      t.log.sent.slice(before).some((m) => m.to === starter.playerId && m.type === 'hand'),
    ).toBe(true);
  });
});

describe('pdk no-beat countdown', () => {
  it('gives five seconds and passes only when nothing beats the last play', () => {
    const seen = new Set<boolean>();
    for (let seed = 1; seed <= 20 && seen.size < 2; seed++) {
      const t = createPdkTable({ timings: { deal: 1 }, randomInt: random(seed) });
      t.start();
      while (t.state().phase === 'PLAYING' && seen.size < 2) {
        const s = t.state();
        const actor = t.seat(s.turnSeat);
        const following = s.lastPlaySeat >= 0 && s.lastPlaySeat !== s.turnSeat;
        const noBeat = following && findPdkBeatingPlays(
          t.handOf(actor.playerId),
          analyzePdkPlay(s.lastPlay.map(decodeCard)),
          { nextPlayerSingle: t.seat(nextSeat([0, 1, 2], s.turnSeat)).cardCount === 1 },
        ).length === 0;
        expect(s.deadline - t.clock.now()).toBe(noBeat ? 5_000 : 20_000);
        if (following) seen.add(noBeat);
        t.clock.advance(s.deadline - t.clock.now());
        if (noBeat) {
          expect(t.state().turnSeq).toBe(s.turnSeq + 1);
          expect(t.seat(actor.seat).cardCount).toBe(actor.cardCount);
        }
      }
    }
    expect(seen.size).toBe(2);
  });
});

describe('pdk random bots', () => {
  it(`finishes ${TOTAL_HANDS} hands without leaks, stalls or unbalanced scores`, () => {
    const rng = random(998877);
    let handsDone = 0;
    let rooms = 0;
    const timings = { ...DEFAULT_TIMINGS, deal: 1, settle: 1, trustee: 1, reconnect: 10 };

    while (handsDone < TOTAL_HANDS) {
      rooms++;
      const handMap = new Map<string, Card[]>();
      const clock = new FakeClock();
      const table = new PdkTable({
        code: '654321',
        host: player(0),
        totalHands: 20,
        timings,
        clock,
        randomInt: rng,
        io: {
          send: (id, type, payload: any) => {
            if (type === 'hand') handMap.set(id, payload.cards);
          },
          broadcast: () => {},
          changed: () => {},
          saveHand: (hand) => {
            expect(hand.scores.reduce((s, x) => s + x.delta, 0)).toBe(0);
            handsDone++;
          },
          ended: () => {},
          close: () => {},
        },
      });
      for (let i = 0; i < 3; i++) table.join(player(i));
      table.handle('p1', { type: 'ready', value: true });
      table.handle('p2', { type: 'ready', value: true });
      table.handle('p0', { type: 'start' });

      let steps = 0;
      while (table.publicState().phase !== 'ENDED') {
        const s = table.publicState();
        const json = JSON.stringify(s);
        expect(json).not.toMatch(/"(cards|suit|rank|hands|runout)"/);
        if (s.phase === 'DEALING' || s.phase === 'SETTLING') {
          clock.advance(60);
        } else if (s.phase === 'PLAYING') {
          const p = s.players.find((x) => x.seat === s.turnSeat)!;
          const myCards = handMap.get(p.playerId)!;
          expect(myCards).toHaveLength(p.cardCount);
          const isLead = s.lastPlaySeat === -1 || s.lastPlaySeat === p.seat;
          const next = nextSeat([0, 1, 2], p.seat);
          const nextPlayerSingle = s.players.find((x) => x.seat === next)!.cardCount === 1;
          const mustContain = s.round === 0 ? SPADE_3 : undefined;
          const target = isLead ? null : analyzePdkPlay(s.lastPlay.map(decodeCard));
          const hints = findPdkBeatingPlays(myCards, target, { mustContain, nextPlayerSingle });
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
        steps++;
        expect(steps).toBeLessThan(6_000);
      }
      const totalScore = table.publicState().players.reduce((sum, p) => sum + p.score, 0);
      expect(totalScore).toBe(0);
    }
    expect(handsDone).toBeGreaterThanOrEqual(TOTAL_HANDS);
    console.info('pdk bot totals', { hands: handsDone, rooms });
  }, 30_000);
});
