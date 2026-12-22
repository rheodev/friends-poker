import type { PublicState } from '@fgf/core';
import type { HandRecord } from '../src/db/index';
import { DEFAULT_TIMINGS, Table, type Clock, type Command, type Timings } from '../src/room/table';

export class FakeClock implements Clock {
  private time = 0;
  private nextId = 0;
  private timers = new Map<number, { at: number; fn: () => void }>();

  now() {
    return this.time;
  }
  setTimeout(fn: () => void, ms: number) {
    const id = this.nextId++;
    this.timers.set(id, { at: this.time + ms, fn });
    return { clear: () => void this.timers.delete(id) };
  }
  advance(ms: number) {
    const until = this.time + ms;
    for (;;) {
      const due = [...this.timers]
        .filter(([, t]) => t.at <= until)
        .sort(([a, x], [b, y]) => x.at - y.at || a - b)[0];
      if (!due) break;
      this.timers.delete(due[0]);
      this.time = due[1].at;
      due[1].fn();
    }
    this.time = until;
  }
  get pending() {
    return this.timers.size;
  }
}

export interface Sent {
  to: string | null;
  type: string;
  payload: any;
}

export const player = (i: number) => ({ playerId: `p${i}`, nickname: `P${i}`, avatar: i });

export function createTable(
  options: {
    players?: number;
    totalHands?: number;
    rule235?: boolean;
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
  const table = new Table({
    code: '123456',
    host: player(0),
    totalHands: options.totalHands ?? 10,
    rule235: options.rule235 ?? false,
    timings,
    clock,
    // Always 0 by default: the first participant deals.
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
  const deal = () => clock.advance(state().players.length * 3 * timings.deal);
  const start = () => {
    for (const p of state().players) {
      if (p.seat !== 0) table.handle(p.playerId, { type: 'ready', value: true });
    }
    table.handle('p0', { type: 'start' });
    deal();
  };
  /** Sends a turn command as whoever holds the turn. */
  const turn = (command: DistributiveOmit<Command, 'turnSeq'>) => {
    const { turnSeat, turnSeq } = state();
    table.handle(seat(turnSeat).playerId, { ...command, turnSeq } as Command);
  };
  const last = (type: string) => log.sent.findLast((m) => m.type === type)?.payload;
  return { table, clock, log, state, seat, start, deal, turn, last, timings };
}

type DistributiveOmit<T, K extends string> = T extends unknown ? Omit<T, K> : never;
export type { PublicState };
