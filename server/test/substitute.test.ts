import { expect, describe, it } from 'vitest';
import { DEFAULT_TIMINGS, type BaseTableOptions } from '../src/room/base-table';
import { DdzTable } from '../src/room/ddz-table';
import { PdkTable } from '../src/room/pdk-table';
import { createTable, FakeClock, player, type Sent } from './helpers';

describe.each([['ddz', DdzTable], ['pdk', PdkTable]] as const)('%s substitutes', (_game, TableClass) => {
  function pausedAfterFirstHand() {
    const clock = new FakeClock();
    const sent: Sent[] = [];
    const options: BaseTableOptions = {
      code: '123456',
      host: player(0),
      totalHands: 2,
      timings: DEFAULT_TIMINGS,
      clock,
      randomInt: () => 0,
      io: {
        send: (to, type, payload) => sent.push({ to, type, payload }),
        broadcast: (type, payload) => sent.push({ to: null, type, payload }),
        changed: () => {},
        saveHand: () => {},
        ended: () => {},
        close: () => {},
      },
    };
    const table = new TableClass(options);
    const state = () => table.publicState();
    const finishHand = () => {
      for (let i = 0; state().phase !== 'SETTLING'; i++) {
        if (i > 5_000) throw new Error('hand did not finish');
        clock.advance(1_000);
      }
    };
    for (const i of [0, 1, 2]) table.join(player(i));
    for (const id of ['p1', 'p2']) table.handle(id, { type: 'ready', value: true });
    table.handle('p0', { type: 'start' });
    finishHand();
    table.leave('p2');
    clock.advance(DEFAULT_TIMINGS.settle);
    expect(state()).toMatchObject({ phase: 'WAITING', handNo: 1 });
    const kick = (seat: number, by = 'p0') => () => table.handle(by, { type: 'kick', seat });
    const score = (id: string) => state().players.find((p) => p.playerId === id)?.score;
    return { table, clock, sent, state, finishHand, kick, score };
  }

  it('lets the host free an offline seat, then resumes with a newcomer', () => {
    const t = pausedAfterFirstHand();
    const left = t.score('p2')!;
    expect(left).not.toBe(0);
    expect(t.kick(2, 'p1')).toThrow('NOT_HOST');
    expect(t.kick(1)).toThrow('INVALID_ACTION');
    t.kick(2)();
    expect(t.state()).toMatchObject({ phase: 'WAITING', handNo: 1 });

    t.table.join(player(3));
    expect(t.state()).toMatchObject({ phase: 'DEALING', handNo: 2 });
    expect(t.score('p3')).toBe(0);
    expect(() => t.table.join(player(2))).toThrow('ROOM_FULL');

    t.finishHand();
    t.clock.advance(DEFAULT_TIMINGS.settle);
    const { ranking } = t.sent.findLast((m) => m.type === 'finalResult')!.payload;
    expect(ranking).toHaveLength(4);
    expect(ranking.find((r: any) => r.playerId === 'p2').score).toBe(left);
    expect(ranking.reduce((sum: number, r: any) => sum + r.score, 0)).toBe(0);
  });

  it('gives a removed player the score back when the seat is still free', () => {
    const t = pausedAfterFirstHand();
    const left = t.score('p2');
    t.kick(2)();
    expect(t.score('p2')).toBeUndefined();
    t.table.join(player(2));
    expect(t.score('p2')).toBe(left);
    expect(t.state()).toMatchObject({ phase: 'DEALING', handNo: 2 });
  });

  it('forgets removed players when a new match starts', () => {
    const t = pausedAfterFirstHand();
    t.kick(2)();
    t.table.handle('p0', { type: 'end' });
    t.table.handle('p0', { type: 'rematch' });
    t.table.join(player(2));
    expect(t.score('p2')).toBe(0);
  });
});

it('keeps seats of a paused zjh match', () => {
  const t = createTable({ players: 2 });
  t.start();
  t.turn({ type: 'fold' });
  t.table.leave('p1');
  t.clock.advance(t.timings.settle);
  expect(t.state()).toMatchObject({ phase: 'WAITING', handNo: 1 });
  expect(() => t.table.handle('p0', { type: 'kick', seat: 1 })).toThrow('INVALID_ACTION');
});
