import { encodeCard, GameError, HOLDEM, holdemOptions, type Card } from '@fgf/core';
import { describe, expect, it, vi } from 'vitest';
import { openDatabase, type HandRecord } from '../src/db/index';
import { DEFAULT_TIMINGS, type Timings } from '../src/room/base-table';
import { HoldemTable, type HoldemCommand } from '../src/room/holdem-table';
import { FakeClock, player, type Sent } from './helpers';

const TOTAL_HANDS = 10_000;

function random(seed: number) {
  return (max: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % max;
  };
}

function createHoldemTable(
  options: {
    players?: number;
    totalHands?: number;
    timings?: Partial<Timings>;
    randomInt?: (max: number) => number;
    onMessage?: (message: Sent) => void;
    saveHand?: (hand: HandRecord) => void;
    rules?: HoldemRules;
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
  const table = new HoldemTable({
    ...options.rules,
    code: '654321',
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
  const deal = () => clock.advance(state().players.length * 2 * timings.deal);
  const start = () => {
    for (const p of state().players) {
      if (p.seat !== 0) table.handle(p.playerId, { type: 'ready', value: true });
    }
    table.handle('p0', { type: 'start' });
    deal();
  };
  const turn = (command: DistributiveOmit<HoldemCommand, 'turnSeq'>) => {
    const { turnSeat, turnSeq } = state();
    table.handle(seat(turnSeat).playerId, { ...command, turnSeq } as HoldemCommand);
  };
  const last = (type: string) => log.sent.findLast((m) => m.type === type)?.payload;
  return { table, clock, log, state, seat, start, deal, turn, last, timings };
}

type DistributiveOmit<T, K extends string> = T extends unknown ? Omit<T, K> : never;

describe('holdem table scenarios', () => {
  it('checks on timeout when possible and folds otherwise', () => {
    const t = createHoldemTable({ players: 2 });
    t.start();
    // Heads-up: dealer 0 is SB (acts first preflop), must call 1 -> timeout folds.
    t.clock.advance(t.timings.turn);
    expect(t.state().phase).toBe('SETTLING');
    expect(t.seat(0).status).toBe('folded');
    expect(t.seat(0).score).toBe(-1);
    expect(t.seat(1).score).toBe(1);

    // Next hand: dealer rotates to seat 1 (SB). SB calls -> BB (seat 0) can check -> timeout checks!
    t.clock.advance(t.timings.settle);
    expect(t.state().dealerSeat).toBe(1);
    t.deal();
    t.turn({ type: 'call' });
    expect(t.state().turnSeat).toBe(0);
    t.clock.advance(t.timings.turn);
    // Checked! Street ended -> DEALING flop (not folded!)
    expect(t.state().phase).toBe('DEALING');
    expect(t.seat(0).status).toBe('active');
    t.clock.advance(t.timings.street!);
    expect(t.state().phase).toBe('BETTING');
    expect(t.state().board).toHaveLength(3);
  });

  it('reveals hands on all-in, resends hand and reveal on reconnect, and auto-rebuys busted stack', () => {
    const t = createHoldemTable({ players: 2 });
    t.start();
    // Seat 0 shoves 200, seat 1 calls 200 -> all-in reveal!
    t.turn({ type: 'raise', amount: 200 });
    t.turn({ type: 'call' });
    expect(t.state().phase).toBe('DEALING');
    expect(t.log.sent.filter((m) => m.type === 'reveal')).toHaveLength(1);
    const revealed = t.last('reveal');
    expect(revealed.handNo).toBe(1);
    expect(revealed.hands).toHaveLength(2);

    // Disconnect and reconnect seat 0 during all-in runout -> receives both hand and reveal.
    t.table.leave('p0');
    t.clock.advance(500);
    t.log.sent.length = 0;
    t.table.join(player(0));
    expect(t.log.sent.map((m) => m.type)).toEqual(['hand', 'reveal']);
    expect(t.log.sent[0].to).toBe('p0');
    expect(t.log.sent[1].to).toBe('p0');

    // Run out flop (1.8s), turn (1.8s), river (1.8s), settle (1.8s).
    t.clock.advance(t.timings.runout! * 4);
    expect(t.state().phase).toBe('SETTLING');
    expect(t.state().board).toHaveLength(5);

    // Returning during the settlement brings back the own hand and the result.
    t.table.leave('p0');
    t.log.sent.length = 0;
    t.table.join(player(0));
    expect(t.log.sent.map((m) => [m.to, m.type])).toEqual([['p0', 'hand'], ['p0', 'settle']]);

    // Whoever busted (stack 0) automatically rebuys to 200 on the next hand, score stays negative.
    const busted = t.state().players.find((p) => p.stack === 0);
    if (busted) {
      expect(busted.score).toBe(-200);
      t.clock.advance(t.timings.settle);
      const after = t.seat(busted.seat);
      // After blinds (1 or 2), stack is 198 or 199 (started from 200 rebuy).
      expect(after.stack + after.streetBet).toBe(HOLDEM.stack);
      expect(after.score).toBe(-200);
    }
  });

  it('handles disconnect during betting and during street dealing', () => {
    const t = createHoldemTable({ players: 3, timings: { turn: 300_000, street: 100_000 } });
    t.start();
    // Disconnect p2 during betting (off-turn), wait for grace expiry -> folded.
    t.table.leave('p2');
    t.clock.advance(t.timings.reconnect);
    expect(t.seat(2).status).toBe('folded');
    // p0 calls 2, p1 (SB=1) calls 1 -> street ends, enters DEALING for flop (100s).
    t.turn({ type: 'call' });
    t.turn({ type: 'call' });
    expect(t.state().phase).toBe('DEALING');
    // Disconnect p1 while dealing flop -> grace expires before flop is dealt -> p0 wins immediately!
    t.table.leave('p1');
    t.clock.advance(t.timings.reconnect);
    expect(t.state().phase).toBe('SETTLING');
    expect(t.last('settle').winners).toEqual([0]);
    expect(t.log.hands).toHaveLength(1);
  });

  it('restores pre-hand stacks and leaves scores unchanged when saving fails', () => {
    const silenced = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = createHoldemTable({
      players: 2,
      saveHand: () => {
        throw new Error('disk full');
      },
    });
    t.start();
    t.turn({ type: 'raise', amount: 50 });
    t.turn({ type: 'fold' });
    expect(t.state().phase).toBe('SETTLING');
    expect(t.state().players.map((p) => p.score)).toEqual([0, 0]);
    expect(t.state().players.map((p) => p.stack)).toEqual([200, 200]);
    silenced.mockRestore();
  });
});

type HoldemRules = { bigBlind?: number; buyInBB?: number; runTwice?: boolean; baseStake?: number };

/** Plays one Hold'em room to its end with chaotic bots and checks every invariant. */
function playHoldemRoom(room: number, rules: HoldemRules = {}) {
  const { bigBlind = 2, buyInBB = 100, runTwice = false, baseStake = 1 } = rules;
  const buyIn = bigBlind * buyInBB;
  const chips = new Map<string, { stack: number; rebuys: number }>();
  const rand = random(room * 13 + 7);
  const chance = (percent: number) => rand(100) < percent;
  const db = openDatabase(':memory:');
  const ids = Array.from({ length: 6 }, (_, i) => db.createPlayer(`H${i}`, 0, `hhash${i}`));
  const roomId = `hroom${room}`;
  db.createRoom(roomId, ids[0], { game: 'holdem', hands: 20, rule235: false });

  let messages: Sent[] = [];
  const hands: HandRecord[] = [];
  const players = 2 + rand(5);

  const t = createHoldemTable({
    rules,
    players,
    totalHands: 20,
    randomInt: rand,
    onMessage: (m) => messages.push(m),
    saveHand: (hand) => {
      db.saveHand(roomId, {
        ...hand,
        scores: hand.scores.map((s) => ({ ...s, playerId: ids[Number(s.playerId.slice(1))] })),
      });
      hands.push(structuredClone(hand));
    },
  });

  const stats = { showdowns: 0, allins: 0, sidePots: 0, rejected: 0, splits: 0 };
  let checkedHands = 0;
  const owned = new Map<number, Map<string, Card[]>>();
  const settledByHand = new Map<number, any>();
  let revealedByHand = new Map<number, { seat: number; cards: Card[] }[]>();

  const attempt = (fn: () => void) => {
    try {
      fn();
    } catch (error) {
      if (!(error instanceof GameError)) throw error;
      stats.rejected++;
    }
  };

  const audit = () => {
    const pub = t.state();
    const publicJson = JSON.stringify(pub);
    expect(publicJson).not.toMatch(/"(cards|suit|rank|hands|runout2?)"/);
    expect([0, 3, 4, 5]).toContain(pub.board.length);
    expect([0, pub.board.length]).toContain(pub.board2.length);
    if (!runTwice) expect(pub.board2).toEqual([]);

    for (const p of pub.players) {
      expect(p.stack).toBeGreaterThanOrEqual(0);
    }

    for (const m of messages) {
      if (m.type === 'hand') {
        expect(m.to).not.toBeNull();
        expect(m.payload.cards).toHaveLength(2);
        const byPlayer = owned.get(pub.handNo) ?? new Map<string, Card[]>();
        byPlayer.set(m.to!, m.payload.cards);
        owned.set(pub.handNo, byPlayer);
      } else if (m.type === 'reveal') {
        stats.allins++;
        revealedByHand.set(m.payload.handNo, m.payload.hands);
      } else if (m.type === 'settle') {
        settledByHand.set(pub.handNo, m);
        if (m.payload.hands.length) stats.showdowns++;
        if (m.payload.pots && m.payload.pots.length > 1) stats.sidePots++;
        if (m.payload.runs) {
          stats.splits++;
          const amounts = m.payload.runs.flatMap((run: any) => run.pots.map((pot: any) => pot.amount));
          expect(amounts.reduce((a: number, b: number) => a + b, 0)).toBe(m.payload.pot);
          if (pub.phase === 'SETTLING') {
            expect(m.payload.runs.map((run: any) => run.board.map(encodeCard))).toEqual([pub.board, pub.board2]);
          }
        }
      } else {
        expect(m.to).toBeNull();
        expect(JSON.stringify(m.payload)).not.toMatch(/"(cards|suit|hands)"/);
      }
    }

    for (; checkedHands < hands.length; checkedHands++) {
      const saved = hands[checkedHands];
      const cardsOf = (seat: number) => saved.cards.find((c) => c.seat === seat)!.cards;
      const foldedSeats = new Set(
        saved.actions.filter((a: any) => a.type === 'fold').map((a: any) => a.seat),
      );
      const dealtBoard = saved.actions
        .filter((a: any) => a.type === 'street')
        .flatMap((a: any) => a.cards.map(encodeCard));

      // Board in public state only contains dealt community cards (no future runout cards).
      const dealtBoard2 = saved.actions
        .filter((a: any) => a.type === 'street' && a.cards2)
        .flatMap((a: any) => a.cards2.map(encodeCard));
      if (pub.handNo === saved.handNo) {
        expect(pub.board).toEqual(dealtBoard);
        if (pub.board2.length || dealtBoard2.length) {
          const shared = dealtBoard.slice(0, dealtBoard.length - dealtBoard2.length);
          expect(pub.board2).toEqual([...shared, ...dealtBoard2]);
        }
      }

      for (const score of saved.scores) {
        const held = chips.get(score.playerId) ?? { stack: buyIn, rebuys: 0 };
        if (held.stack === 0) {
          held.stack = buyIn;
          held.rebuys++;
        }
        held.stack += score.delta / baseStake;
        chips.set(score.playerId, held);
      }

      // Every player who received hole cards only received their own.
      for (const [to, cards] of owned.get(saved.handNo) ?? []) {
        const seat = saved.scores.find((score) => score.playerId === ids[Number(to.slice(1))])?.seat;
        if (seat !== undefined) expect(cards).toEqual(cardsOf(seat));
      }
      owned.delete(saved.handNo);

      // Any reveal during this hand must only contain non-folded players' exact cards.
      const rev = revealedByHand.get(saved.handNo);
      if (rev) {
        for (const entry of rev) {
          expect(entry.cards).toEqual(cardsOf(entry.seat));
        }
        revealedByHand.delete(saved.handNo);
      }

      // Zero-sum score deltas.
      expect(saved.scores.reduce((sum, s) => sum + s.delta, 0)).toBe(0);

      // Verify settle message hands never include folded players.
      const settleMsg = settledByHand.get(saved.handNo);
      if (settleMsg) {
        for (const shown of settleMsg.payload.hands) {
          expect(foldedSeats.has(shown.seat)).toBe(false);
          expect(shown.cards).toEqual(cardsOf(shown.seat));
        }
        settledByHand.delete(saved.handNo);
      }
    }

    if (pub.phase === 'SETTLING') {
      for (const p of pub.players) {
        const held = chips.get(p.playerId);
        expect(p.stack).toBe(buyIn * (1 + (held?.rebuys ?? 0)) + p.score / baseStake);
      }
    }

    messages = [];
  };

  t.start();
  for (let step = 0; t.state().phase !== 'ENDED'; step++) {
    expect(step, `holdem room ${room} stuck in ${t.state().phase}`).toBeLessThan(20_000);
    const state = t.state();

    if (chance(1)) t.table.leave(`p${rand(players)}`);
    for (let i = 0; i < players; i++) {
      const member = state.players.find((p) => p.playerId === `p${i}`);
      if ((!member || !member.online) && chance(10)) attempt(() => t.table.join(player(i)));
    }

    if (state.phase !== 'BETTING') {
      t.clock.advance(state.phase === 'WAITING' ? 1_000 : 8_000);
    } else {
      if (chance(5)) {
        const intruder = `p${rand(players)}`;
        const turnSeq = chance(50) ? state.turnSeq : state.turnSeq - 1;
        if (intruder !== state.players.find((p) => p.seat === state.turnSeat)?.playerId) {
          attempt(() => t.table.handle(intruder, { type: 'call', turnSeq }));
        }
      }
      if (t.state().phase === 'BETTING') {
        const s = t.state();
        const opts = holdemOptions(s, s.turnSeat);
        const roll = rand(100);
        if (roll < 5) {
          t.clock.advance(t.timings.turn);
        } else if (roll < 15 && !opts.canCheck) {
          attempt(() => t.turn({ type: 'fold' }));
        } else if (roll < 45 && opts.canRaise) {
          const amount =
            chance(30)
              ? opts.maxRaiseTo
              : opts.minRaiseTo + rand(Math.max(1, opts.maxRaiseTo - opts.minRaiseTo + 1));
          attempt(() => t.turn({ type: 'raise', amount }));
        } else if (opts.canCheck) {
          attempt(() => t.turn({ type: 'check' }));
        } else {
          attempt(() => t.turn({ type: 'call' }));
        }
      }
    }
    audit();
  }

  expect(t.state().players.reduce((sum, p) => sum + p.score, 0)).toBe(0);
  expect(db.raw.prepare('SELECT count(*) n FROM hand').get()).toEqual({ n: hands.length });
  expect(db.raw.prepare('SELECT total(delta) n FROM hand_score').get()).toEqual({ n: 0 });
  db.raw.close();
  return { ...stats, hands: hands.length };
}

describe('holdem random bots', () => {
  it(`finishes ${TOTAL_HANDS} hands without leaks, stalls or unbalanced scores`, () => {
    const total = { hands: 0, showdowns: 0, allins: 0, sidePots: 0, rejected: 0, rooms: 0 };
    while (total.hands < TOTAL_HANDS) {
      const result = playHoldemRoom(total.rooms++);
      total.hands += result.hands;
      total.showdowns += result.showdowns;
      total.allins += result.allins;
      total.sidePots += result.sidePots;
      total.rejected += result.rejected;
    }
    console.log('holdem bot totals', total);
    expect(total.showdowns).toBeGreaterThan(0);
    expect(total.allins).toBeGreaterThan(0);
    expect(total.sidePots).toBeGreaterThan(0);
  }, 300_000);

  it.each([false, true])('keeps chips and scores balanced with random rules, run twice %s', (runTwice) => {
    const rand = random(runTwice ? 101 : 57);
    let hands = 0;
    let splits = 0;
    for (let room = 0; hands < 1_000; room++) {
      const result = playHoldemRoom(room, {
        runTwice,
        bigBlind: [2, 4, 10][rand(3)],
        buyInBB: [50, 100, 200][rand(3)],
        baseStake: [1, 2, 5, 10][rand(4)],
      });
      hands += result.hands;
      splits += result.splits;
    }
    if (runTwice) expect(splits).toBeGreaterThan(100);
    else expect(splits).toBe(0);
  }, 300_000);
});
