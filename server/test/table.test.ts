import { Client } from '@colyseus/sdk';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startServer } from '../src/app';
import { openDatabase } from '../src/db/index';
import { createTable, player } from './helpers';

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as { code: string }).code;
  }
  return 'NO_ERROR';
};
const fullRound = (t: ReturnType<typeof createTable>) => {
  for (let i = t.state().players.length; i > 0; i--) t.turn({ type: 'call' });
};

describe('lobby', () => {
  it('lets only the host start, once everyone else is ready', () => {
    const t = createTable();
    expect(code(() => t.table.handle('p1', { type: 'start' }))).toBe('NOT_HOST');
    expect(code(() => t.table.handle('p0', { type: 'start' }))).toBe('NOT_READY');
    t.start();
    expect([t.state().phase, t.state().handNo, t.state().pot]).toEqual(['BETTING', 1, 3]);
    expect([t.state().dealerSeat, t.state().turnSeat]).toEqual([0, 1]);
    expect(code(() => t.table.handle('p1', { type: 'ready', value: true }))).toBe('INVALID_ACTION');
  });

  it('seats at most six and lets a late joiner spectate', () => {
    const t = createTable({ players: 5 });
    t.start();
    t.table.join(player(5));
    expect(t.seat(5).status).toBe('spectating');
    expect(code(() => t.table.join(player(6)))).toBe('ROOM_FULL');
    expect(code(() => t.table.handle('p5', { type: 'look' }))).toBe('INVALID_ACTION');
  });
});

describe('turns', () => {
  it('rejects duplicate, stale, off-turn and early actions', () => {
    const t = createTable();
    t.start();
    const seq = t.state().turnSeq;
    expect(code(() => t.table.handle('p2', { type: 'call', turnSeq: seq }))).toBe('NOT_YOUR_TURN');
    t.table.handle('p1', { type: 'call', turnSeq: seq });
    expect(code(() => t.table.handle('p1', { type: 'call', turnSeq: seq }))).toBe('STALE_ACTION');
    expect(code(() => t.turn({ type: 'compare', targetSeat: 0 }))).toBe('COMPARE_TOO_EARLY');
    expect(t.state().pot).toBe(4);
  });

  it('keeps a stale sequence number from the previous hand out of the next', () => {
    const t = createTable({ players: 2 });
    t.start();
    const old = t.state().turnSeq;
    t.turn({ type: 'fold' });
    t.clock.advance(t.timings.settle);
    t.deal();
    expect(t.state().turnSeq).toBeGreaterThan(old);
  });

  it('folds on timeout, and looking does not reset the countdown', () => {
    const t = createTable();
    t.start();
    const { deadline } = t.state();
    t.clock.advance(15_000);
    t.table.handle('p1', { type: 'look' });
    expect(t.state().deadline).toBe(deadline);
    t.clock.advance(5_000);
    expect(t.seat(1).status).toBe('folded');
    expect(t.state().turnSeat).toBe(2);
  });

  it('pauses while a compare plays', () => {
    const t = createTable();
    t.start();
    fullRound(t);
    t.turn({ type: 'compare', targetSeat: 2 });
    expect(t.state().phase).toBe('COMPARING');
    expect(code(() => t.table.handle('p0', { type: 'look' }))).toBe('INVALID_ACTION');
    t.clock.advance(t.timings.compare);
    expect(t.state().phase).toBe('BETTING');
    expect(t.state().deadline).toBe(t.clock.now() + t.timings.turn);
  });

  it('shows compare cards to the two duelists only and marks both as looked', () => {
    const t = createTable();
    t.start();
    fullRound(t);
    t.table.handle('p1', { type: 'look' });
    t.log.sent.length = 0;
    t.turn({ type: 'compare', targetSeat: 2 });
    expect(t.log.sent.filter((m) => m.type === 'compareResult').map((m) => m.to)).toEqual([
      'p1',
      'p2',
    ]);
    expect(Object.keys(t.last('compared')).sort()).toEqual(['seat', 'targetSeat', 'winnerSeat']);
    expect([t.seat(0).looked, t.seat(1).looked, t.seat(2).looked]).toEqual([false, true, true]);
    const seat2Cards = t.last('compareResult').hands.find((h: any) => h.seat === 2).cards;
    expect(t.log.sent.filter((m) => m.type === 'hand')).toEqual([
      { to: 'p2', type: 'hand', payload: { cards: seat2Cards } },
    ]);
    t.table.leave('p2');
    t.log.sent.length = 0;
    t.table.join(player(2));
    expect(t.log.sent).toEqual([{ to: 'p2', type: 'hand', payload: { cards: seat2Cards } }]);
  });
});

describe('settlement', () => {
  it('saves before announcing, then starts the next hand after 8 seconds', () => {
    const order: string[] = [];
    const t = createTable({
      saveHand: () => order.push('save'),
      onMessage: (m) => order.push(m.type),
    });
    t.start();
    t.turn({ type: 'fold' });
    t.turn({ type: 'fold' });
    expect(order).toEqual(['save', 'settle']);
    expect([t.seat(0).score, t.seat(1).score, t.seat(2).score]).toEqual([2, -1, -1]);
    t.clock.advance(t.timings.settle);
    expect([t.state().handNo, t.state().dealerSeat]).toEqual([2, 0]);
  });

  it('reveals all active players on max-round showdown and only the winner otherwise', () => {
    const foldTable = createTable({ players: 3 });
    foldTable.start();
    foldTable.turn({ type: 'fold' });
    foldTable.turn({ type: 'fold' });
    expect(foldTable.last('settle').hands).toEqual([
      { seat: 0, cards: foldTable.log.hands[0].cards.find((c) => c.seat === 0)!.cards },
    ]);

    const showdownTable = createTable({ players: 3 });
    showdownTable.start();
    while (showdownTable.state().phase === 'BETTING') showdownTable.turn({ type: 'call' });
    expect(showdownTable.state().phase).toBe('SETTLING');
    expect(showdownTable.last('settle').hands).toEqual(showdownTable.log.hands[0].cards);

    const compareTable = createTable({ players: 3 });
    compareTable.start();
    compareTable.turn({ type: 'fold' });
    fullRound(compareTable);
    const active = compareTable.state().players.filter((p) => p.status === 'active');
    const target = active.find((p) => p.seat !== compareTable.state().turnSeat)!.seat;
    compareTable.turn({ type: 'compare', targetSeat: target });
    compareTable.clock.advance(compareTable.timings.compare);
    const settled = compareTable.last('settle');
    expect(settled.winners).toHaveLength(1);
    expect(settled.hands).toEqual([
      { seat: settled.winners[0], cards: compareTable.log.hands[0].cards.find((c) => c.seat === settled.winners[0])!.cards },
    ]);
  });

  it('keeps scores unchanged when the hand cannot be saved', () => {
    const silenced = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = createTable({
      saveHand: () => {
        throw new Error('disk full');
      },
    });
    t.start();
    t.turn({ type: 'fold' });
    t.turn({ type: 'fold' });
    expect(t.state().players.map((p) => p.score)).toEqual([0, 0, 0]);
    silenced.mockRestore();
  });

  it('ends after the last hand, or after the current one when the host asks', () => {
    const t = createTable({ totalHands: 10 });
    t.start();
    t.table.handle('p0', { type: 'end' });
    expect(t.state().phase).toBe('BETTING');
    t.turn({ type: 'fold' });
    t.turn({ type: 'fold' });
    t.clock.advance(t.timings.settle);
    expect(t.state().phase).toBe('ENDED');
    expect(t.last('finalResult').ranking.map((r: any) => r.score)).toEqual([2, -1, -1]);
    t.clock.advance(t.timings.idleClose);
    expect([t.log.ended, t.log.closed]).toEqual([0, 0]);
    t.table.handle('p0', { type: 'rematch' });
    expect(t.state()).toMatchObject({ phase: 'WAITING', handNo: 0, dealerSeat: -1 });
    expect(t.state().players.map((p) => p.score)).toEqual([0, 0, 0]);
  });

  it('refuses to store deltas that do not sum to zero', () => {
    const db = openDatabase(':memory:');
    const hand = { handNo: 1, dealerSeat: 0, pot: 2, cards: [], actions: [] };
    expect(() =>
      db.saveHand('r', { ...hand, scores: [{ playerId: 'a', seat: 0, delta: 1 }] }),
    ).toThrow(/sum to zero/);
    expect(db.raw.prepare('SELECT count(*) n FROM hand').get()).toEqual({ n: 0 });
  });
});

describe('disconnects', () => {
  it('resends looked cards on return within the window', () => {
    const t = createTable();
    t.start();
    t.table.handle('p1', { type: 'look' });
    const cards = t.last('hand').cards;
    t.table.leave('p1');
    expect(t.seat(1).online).toBe(false);
    t.clock.advance(10_000);
    t.log.sent.length = 0;
    t.table.join(player(1));
    expect(t.log.sent).toEqual([{ to: 'p1', type: 'hand', payload: { cards } }]);
    expect(t.seat(1).status).toBe('active');
  });

  it('resends the settlement and its remaining time on return', () => {
    const t = createTable({ players: 2 });
    t.start();
    t.table.handle('p0', { type: 'look' });
    const { cards } = t.last('hand');
    t.table.leave('p0');
    t.turn({ type: 'fold' });
    const settled = t.last('settle');
    const { deadline } = t.state();
    expect(deadline).toBe(t.clock.now() + t.timings.settle);
    t.clock.advance(1_000);
    t.log.sent.length = 0;
    t.table.join(player(0));
    expect(t.log.sent).toEqual([
      { to: 'p0', type: 'hand', payload: { cards } },
      { to: 'p0', type: 'settle', payload: settled },
    ]);
    expect(t.state().deadline).toBe(deadline);
    t.clock.advance(t.timings.settle - 1_000);
    expect(t.state().phase).toBe('DEALING');
    expect(t.state().deadline).toBe(0);
  });

  it('keeps the countdown running while the actor is offline', () => {
    const t = createTable();
    t.start();
    t.table.leave('p1');
    t.clock.advance(t.timings.turn);
    expect(t.seat(1).status).toBe('folded');
  });

  it('folds an off-turn player after 60 seconds and skips them afterwards', () => {
    const t = createTable({ timings: { turn: 300_000 } });
    t.start();
    t.table.leave('p2');
    t.clock.advance(t.timings.reconnect);
    expect(t.seat(2).status).toBe('folded');
    expect(t.state().turnSeat).toBe(1);
    t.turn({ type: 'fold' });
    t.clock.advance(t.timings.settle);
    expect(t.seat(2).status).toBe('spectating');
    expect(t.seat(2).score).toBe(-1);
  });

  it('settles once when a disconnect ends the hand during a compare', () => {
    const t = createTable({ players: 3, timings: { compare: 120_000, turn: 300_000 } });
    t.start();
    fullRound(t);
    t.table.leave('p0');
    t.clock.advance(t.timings.reconnect - 1);
    t.turn({ type: 'compare', targetSeat: 2 });
    t.clock.advance(1);
    expect(t.state().phase).toBe('COMPARING');
    expect(t.log.hands).toHaveLength(1);
    t.clock.advance(t.timings.compare);
    expect(t.state().phase).toBe('SETTLING');
    expect(t.log.sent.filter((m) => m.type === 'settle')).toHaveLength(1);
  });

  it('hands the host role to the next online seat after the window', () => {
    const t = createTable();
    t.table.leave('p0');
    t.clock.advance(t.timings.reconnect - 1);
    expect(t.state().hostSeat).toBe(0);
    t.clock.advance(1);
    expect(t.state().hostSeat).toBe(1);
    // Never played, so the seat is free again.
    expect(t.state().players.map((p) => p.seat)).toEqual([1, 2]);
  });

  it('pauses below two online players and resumes on return', () => {
    const t = createTable({ players: 2 });
    t.start();
    t.table.leave('p1');
    t.clock.advance(t.timings.reconnect);
    t.clock.advance(t.timings.settle);
    expect([t.state().phase, t.state().handNo]).toEqual(['WAITING', 1]);
    expect(t.state().players).toHaveLength(2);
    t.table.join(player(1));
    t.deal();
    expect([t.state().phase, t.state().handNo, t.seat(1).score]).toEqual(['BETTING', 2, -1]);
  });

  it('closes ten minutes after everyone leaves, keeping finished hands', () => {
    const t = createTable();
    t.start();
    for (const id of ['p0', 'p1', 'p2']) t.table.leave(id);
    t.clock.advance(t.timings.idleClose);
    expect([t.log.hands.length, t.log.ended, t.log.closed]).toEqual([1, 1, 1]);
    expect(t.clock.pending).toBe(0);
  });

  it('gives the dealer to the next online player when the winner is gone', () => {
    const t = createTable();
    t.start();
    t.turn({ type: 'fold' });
    t.turn({ type: 'fold' });
    t.table.leave('p0');
    t.clock.advance(t.timings.settle);
    expect(t.state().dealerSeat).toBe(1);
  });
});

describe('emoji', () => {
  it('allows one every two seconds', () => {
    const t = createTable();
    t.table.handle('p1', { type: 'emoji', id: 3 });
    expect(code(() => t.table.handle('p1', { type: 'emoji', id: 3 }))).toBe('RATE_LIMITED');
    t.clock.advance(2_000);
    t.table.handle('p1', { type: 'emoji', id: 3 });
    expect(t.log.sent.filter((m) => m.type === 'emoji')).toHaveLength(2);
  });
});

describe('room options over http', () => {
  const port = 2900 + Math.floor(Math.random() * 90);
  const base = `http://127.0.0.1:${port}`;
  const dir = mkdtempSync(join(tmpdir(), 'fgf-options-'));
  let app: Awaited<ReturnType<typeof startServer>>;
  let token = '';

  const post = async (path: string, body: object) => {
    const response = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as any };
  };
  /** Creates a room, joins it and returns its first public state and stored config. */
  const open = async (options: object) => {
    const created = await post('/api/rooms', { totalHands: 10, ...options });
    expect(created.status).toBe(200);
    const client = new Client(base);
    client.auth.token = token;
    const room = await client.joinById(created.body.roomId);
    await vi.waitFor(() => expect((room.state as any).code).toBe(created.body.code));
    const state = (room.state as any).toJSON();
    await room.leave();
    const row = app.db.raw.prepare('SELECT config FROM room WHERE id = ?').get(created.body.roomId);
    return { state, config: JSON.parse((row as { config: string }).config) };
  };

  beforeAll(async () => {
    app = await startServer({
      port,
      databasePath: join(dir, 'game.db'),
      limits: { guests: 100, lookups: 100, rooms: 100, activeRooms: 100 },
    });
    token = (await post('/api/guest', { nickname: '房主', avatar: 1 })).body.token;
  });
  afterAll(async () => {
    await app.server.gracefullyShutdown(false);
    rmSync(dir, { recursive: true, force: true });
  });

  it('gives an old request the old rules', async () => {
    const { state, config } = await open({});
    expect(state).toMatchObject({ baseStake: 1, totalHands: 10, maxLevel: 8, maxRound: 20 });
    expect(config).toMatchObject({ maxLevel: 8, maxRound: 20, bigBlind: 2, ddzMode: 'score', ddzCap: 64 });
  });

  it('carries the chosen options to the table', async () => {
    const { state, config } = await open({ totalHands: 30, baseStake: 10, maxLevel: 32, maxRound: 10 });
    expect(state).toMatchObject({ totalHands: 30, baseStake: 10, maxLevel: 32, maxRound: 10 });
    expect(config).toMatchObject({ totalHands: 30, baseStake: 10, maxLevel: 32, maxRound: 10 });
  });

  it('carries blinds and buy-in to the holdem table', async () => {
    const plain = await open({ game: 'holdem' });
    expect(plain.state).toMatchObject({ bigBlind: 2, buyIn: 200 });
    const { state, config } = await open({ game: 'holdem', bigBlind: 10, buyInBB: 50 });
    expect(state).toMatchObject({ bigBlind: 10, buyIn: 500 });
    expect(state.players[0].stack).toBe(500);
    expect(config).toMatchObject({ bigBlind: 10, buyInBB: 50 });
  });

  it('stores defaults for the options of other games', async () => {
    const { config } = await open({ game: 'pdk', maxLevel: 32, bigBlind: 10, ddzMode: 'rob' });
    expect(config).toMatchObject({ maxLevel: 8, bigBlind: 2, ddzMode: 'score' });
  });

  it.each([
    { totalHands: 15 },
    { baseStake: 20 },
    { maxLevel: 64 },
    { maxRound: 40 },
    { game: 'holdem', bigBlind: 3 },
    { game: 'holdem', buyInBB: 500 },
    { game: 'ddz', ddzMode: 'other' },
    { game: 'ddz', ddzCap: 128 },
  ])('rejects %o', async (options) => {
    expect((await post('/api/rooms', { totalHands: 10, ...options })).status).toBe(400);
  });
});
