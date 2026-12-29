import { GameError, LEVELS, type Card } from '@fgf/core';
import { describe, expect, it } from 'vitest';
import { openDatabase, type HandRecord } from '../src/db/index';
import { createTable, player, type Sent } from './helpers';

const TOTAL_HANDS = 10_000;

function random(seed: number) {
  return (max: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % max;
  };
}

/** Plays one room to its end with chaotic bots and checks every message against the stored cards. */
function playRoom(room: number) {
  const rand = random(room + 1);
  const chance = (percent: number) => rand(100) < percent;
  const db = openDatabase(':memory:');
  const ids = Array.from({ length: 6 }, (_, i) =>
    db.createPlayer(`P${i}`, 0, `hash${i}`),
  );
  const roomId = `room${room}`;
  db.createRoom(roomId, ids[0], {});

  let messages: Sent[] = [];
  let owned: { to: string; handNo: number; cards: Card[] }[] = [];
  const hands: HandRecord[] = [];
  const passive = room % 10 === 0; // long hands, to reach the round-20 showdown
  const players = 2 + rand(5);
  const t = createTable({
    players,
    totalHands: 20,
    rule235: room % 2 === 0,
    randomInt: rand,
    onMessage: (m) => {
      messages.push(m);
      if (m.type === 'hand') owned.push({ to: m.to!, handNo: t.state().handNo, cards: m.payload.cards });
    },
    saveHand: (hand) => {
      db.saveHand(roomId, {
        ...hand,
        scores: hand.scores.map((s) => ({ ...s, playerId: ids[Number(s.playerId.slice(1))] })),
      });
      hands.push(structuredClone(hand));
    },
  });

  const stats = { showdowns: 0, compares: 0, rejected: 0 };
  let checkedHands = 0;
  const attempt = (fn: () => void) => {
    try {
      fn();
    } catch (error) {
      if (!(error instanceof GameError)) throw error;
      stats.rejected++;
    }
  };

  const audit = () => {
    const publicJson = JSON.stringify(t.state());
    expect(publicJson).not.toMatch(/"(cards|suit|rank|hands)"/);
    // A return during the settlement resends cards of a hand that is already saved.
    owned = owned.filter(({ to, handNo, cards }) => {
      const saved = hands[handNo - 1];
      if (!saved) return true;
      const { seat } = saved.scores.find((s) => s.playerId === to)!;
      expect(cards).toEqual(saved.cards.find((c) => c.seat === seat)!.cards);
      return false;
    });
    for (; checkedHands < hands.length; checkedHands++) {
      const saved = hands[checkedHands];
      expect(saved.scores.reduce((sum, s) => sum + s.delta, 0)).toBe(0);
    }
    const last = hands.at(-1);
    for (const m of messages) {
      const json = JSON.stringify(m.payload);
      if (m.type === 'compareResult') {
        stats.compares++;
        const duelists = [m.payload.seat, m.payload.targetSeat];
        expect(m.payload.hands.map((h: any) => h.seat)).toEqual(duelists);
        const me = t.state().players.find((p) => p.playerId === m.to)!;
        expect(duelists).toContain(me.seat);
      } else if (m.type === 'settle') {
        expect(m.payload.hands.length).toBeGreaterThanOrEqual(1);
        if (m.payload.hands.length > 1) stats.showdowns++;
        const dropped = last!.actions.flatMap((a: any) =>
          a.type === 'fold'
            ? [a.seat]
            : a.type === 'compare'
              ? [a.winnerSeat === a.seat ? a.targetSeat : a.seat]
              : [],
        );
        const shownSeats = m.payload.hands.map((h: any) => h.seat);
        for (const winner of m.payload.winners) expect(shownSeats).toContain(winner);
        for (const shown of m.payload.hands) {
          expect(dropped).not.toContain(shown.seat);
          expect(shown.cards).toEqual(last!.cards.find((c) => c.seat === shown.seat)!.cards);
        }
      } else if (m.type !== 'hand') {
        expect(m.to).toBeNull();
        expect(json).not.toMatch(/"(cards|suit|hands)"/);
      }
    }
    messages = [];
  };

  t.start();
  for (let step = 0; t.state().phase !== 'ENDED'; step++) {
    expect(step, `room ${room} is stuck in ${t.state().phase}`).toBeLessThan(20_000);
    const state = t.state();

    if (!passive && chance(1)) t.table.leave(`p${rand(players)}`);
    for (let i = 0; i < players; i++) {
      const member = state.players.find((p) => p.playerId === `p${i}`);
      if ((!member || !member.online) && chance(8)) attempt(() => t.table.join(player(i)));
    }

    if (state.phase !== 'BETTING') {
      t.clock.advance(state.phase === 'WAITING' ? 1_000 : 8_000);
    } else {
      const seated = t.state().players.filter((p) => p.status === 'active');
      if (chance(20)) {
        const someone = seated[rand(seated.length)];
        if (someone) attempt(() => t.table.handle(someone.playerId, { type: 'look' }));
      }
      if (chance(5)) {
        // Wrong player, stale sequence or nonsense parameters.
        const intruder = `p${rand(players)}`;
        const turnSeq = chance(50) ? state.turnSeq : state.turnSeq - 1;
        if (intruder !== t.state().players.find((p) => p.seat === state.turnSeat)?.playerId) {
          attempt(() => t.table.handle(intruder, { type: 'call', turnSeq }));
        }
      }
      if (t.state().phase === 'BETTING') {
        const roll = rand(100);
        if (passive || roll < 45) attempt(() => t.turn({ type: 'call' }));
        else if (roll < 55) attempt(() => t.turn({ type: 'raise', level: LEVELS[rand(4)] }));
        else if (roll < 75) attempt(() => t.turn({ type: 'compare', targetSeat: rand(6) }));
        else if (roll < 95) attempt(() => t.turn({ type: 'fold' }));
        else t.clock.advance(20_000);
      }
    }
    audit();
  }

  const total = t.state().players.reduce((sum, p) => sum + p.score, 0);
  expect(total).toBe(0);
  expect(db.raw.prepare('SELECT count(*) n FROM hand').get()).toEqual({ n: hands.length });
  expect(db.raw.prepare('SELECT total(delta) n FROM hand_score').get()).toEqual({ n: 0 });
  db.raw.close();
  return { ...stats, hands: hands.length };
}

describe('random bots', () => {
  it(`finishes ${TOTAL_HANDS} hands without leaks, stalls or unbalanced scores`, () => {
    const total = { hands: 0, showdowns: 0, compares: 0, rejected: 0, rooms: 0 };
    while (total.hands < TOTAL_HANDS) {
      const result = playRoom(total.rooms++);
      total.hands += result.hands;
      total.showdowns += result.showdowns;
      total.compares += result.compares;
      total.rejected += result.rejected;
    }
    console.log('bot totals', total);
    expect(total.showdowns).toBeGreaterThan(0);
    expect(total.compares).toBeGreaterThan(0);
  }, 300_000);
});
