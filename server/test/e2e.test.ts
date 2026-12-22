import { Client, type Room } from '@colyseus/sdk';
import { holdemOptions } from '@fgf/core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from '../src/app';

const port = 2600 + Math.floor(Math.random() * 300);
const base = `http://127.0.0.1:${port}`;
const dir = mkdtempSync(join(tmpdir(), 'fgf-'));
let app: Awaited<ReturnType<typeof startServer>>;

beforeAll(async () => {
  app = await startServer({
    port,
    databasePath: join(dir, 'game.db'),
    publicOrigin: 'https://game.example',
    timings: { deal: 1, compare: 20, settle: 20, street: 10, runout: 10 },
    limits: { guests: 8, lookups: 4 },
    maxMessagesPerSecond: 1000,
  });
});
afterAll(async () => {
  await app.server.gracefullyShutdown(false);
  rmSync(dir, { recursive: true, force: true });
});

const api = async (path: string, body?: object, token?: string) => {
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as any };
};

async function connect(token: string, roomId: string) {
  const client = new Client(base);
  client.auth.token = token;
  const room = await client.joinById(roomId);
  const inbox: { type: string; payload: any }[] = [];
  room.onMessage('*', (type, payload) => inbox.push({ type: String(type), payload }));
  return { room, inbox };
}

const until = async (check: () => unknown) => {
  const deadline = Date.now() + 3_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out: ${check}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};
const view = (room: Room) => (room.state as any).toJSON();

describe('over the network', () => {
  const tokens: string[] = [];
  let code = '';
  let roomId = '';

  it('issues guests, validates input and creates rooms', async () => {
    expect((await api('/healthz')).body).toEqual({ ok: true });
    expect((await api('/api/guest', { nickname: '   ', avatar: 1 })).status).toBe(400);
    expect((await api('/api/guest', { nickname: 'x'.repeat(13), avatar: 1 })).status).toBe(400);
    for (let i = 0; i < 6; i++) {
      const guest = await api('/api/guest', { nickname: `玩家${i}`, avatar: i });
      tokens.push(guest.body.token);
    }
    expect((await api('/api/guest', { nickname: 'late', avatar: 1 })).status).toBe(429);
    const stored = app.db.raw.prepare('SELECT token_hash FROM player').all() as any[];
    expect(stored.map((r) => r.token_hash)).not.toContain(tokens[0]);

    expect((await api('/api/rooms', { hands: 10, rule235: false })).status).toBe(401);
    expect((await api('/api/rooms', { hands: 11, rule235: false }, tokens[0])).status).toBe(400);
    const created = await api('/api/rooms', { hands: 10, rule235: true }, tokens[0]);
    ({ code, roomId } = created.body);
    expect(code).toMatch(/^\d{6}$/);
    expect((await api(`/api/rooms/${code}`, undefined, tokens[1])).body).toEqual({
      roomId,
      game: 'zjh',
    });
    expect((await api(`/api/rooms/abc`, undefined, tokens[1])).status).toBe(404);
  });

  it('rejects bad tokens and direct room creation', async () => {
    const stranger = new Client(base);
    stranger.auth.token = 'forged';
    await expect(stranger.joinById(roomId)).rejects.toThrow();
    stranger.auth.token = tokens[1];
    await expect(stranger.create('game', {})).rejects.toThrow();
    await expect(stranger.joinOrCreate('game', {})).rejects.toThrow();
  });

  it('plays 10 hands with 6 clients without leaking cards', async () => {
    const seats: Awaited<ReturnType<typeof connect>>[] = [];
    for (const token of tokens) seats.push(await connect(token, roomId));
    const [host, ...others] = seats;
    const hostView = () => view(seats[0].room);
    await until(() => Object.keys(view(host.room).players).length === 6);

    others[0].room.send('call', { turnSeq: 'x' });
    others[0].room.send('nonsense', {});
    others[0].room.send('start', {});
    await until(() => others[0].inbox.filter((m) => m.type === 'error').length === 3);
    expect(others[0].inbox.map((m) => m.payload.code)).toEqual([
      'INVALID_ACTION',
      'INVALID_ACTION',
      'NOT_HOST',
    ]);

    for (const { room } of others) room.send('ready', { value: true });
    await until(() => Object.values<any>(view(host.room).players).filter((p) => p.ready).length === 5);
    host.room.send('start', {});

    let replaced = -1;
    let lastSeq = -1;
    const deadline = Date.now() + 20_000;
    while (hostView().phase !== 'ENDED') {
      if (Date.now() > deadline) throw new Error('game did not finish');
      const state = hostView();
      if (state.phase === 'BETTING' && state.turnSeq !== lastSeq) {
        lastSeq = state.turnSeq;
        const actor = seats[state.turnSeat];
        await until(() => view(actor.room).turnSeq === state.turnSeq);

        if (replaced < 0 && state.handNo === 2) {
          // Same player in a second page: the old connection is dropped and cards are resent.
          replaced = state.turnSeat;
          actor.room.send('look', {});
          await until(() => actor.inbox.some((m) => m.type === 'hand'));
          const cards = actor.inbox.findLast((m) => m.type === 'hand')!.payload.cards;
          let closeCode = 0;
          actor.room.onLeave((value) => (closeCode = value));
          const fresh = await connect(tokens[state.turnSeat], roomId);
          await until(() => closeCode && fresh.inbox.some((m) => m.type === 'hand'));
          expect(closeCode).toBe(4100);
          expect(fresh.inbox.find((m) => m.type === 'hand')!.payload.cards).toEqual(cards);
          seats[state.turnSeat] = fresh;
          expect(view(fresh.room).players[state.turnSeat].online).toBe(true);
          lastSeq = -1;
          continue;
        }

        const rivals = Object.values<any>(state.players).filter(
          (p) => p.status === 'active' && p.seat !== state.turnSeat,
        );
        const current = seats[state.turnSeat];
        if (state.round >= 2) {
          current.room.send('compare', { turnSeq: state.turnSeq, targetSeat: rivals[0].seat });
        } else {
          current.room.send('call', { turnSeq: state.turnSeq });
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    // A connection that lived through the whole game.
    expect(replaced).toBeGreaterThanOrEqual(0);
    const watcher = seats[replaced === 5 ? 4 : 5];
    await until(() => watcher.inbox.some((m) => m.type === 'finalResult'));
    expect(watcher.inbox.filter((m) => m.type === 'settle')).toHaveLength(10);
    const ranking = watcher.inbox.find((m) => m.type === 'finalResult')!.payload.ranking;
    expect(ranking.reduce((sum: number, r: any) => sum + r.score, 0)).toBe(0);
    expect(JSON.stringify(view(watcher.room))).not.toMatch(/"(cards|suit|rank|hands)"/);
    for (const { inbox } of seats) {
      for (const m of inbox) {
        if (m.type === 'compared') expect(Object.keys(m.payload)).not.toContain('hands');
        if (m.type === 'settle') expect(m.payload.hands).toEqual([]);
      }
    }
    expect(app.db.raw.prepare('SELECT count(*) n FROM hand').get()).toEqual({ n: 10 });
    expect((await api(`/api/rooms/${code}`, undefined, tokens[1])).status).toBe(404);
  }, 30_000);

  it('plays 10 holdem hands with 6 clients over the network', async () => {
    const created = await api(
      '/api/rooms',
      { game: 'holdem', hands: 10, rule235: false },
      tokens[0],
    );
    expect(created.status).toBe(200);
    const { code: hCode, roomId: hRoomId } = created.body;
    expect((await api(`/api/rooms/${hCode}`, undefined, tokens[1])).body).toEqual({
      roomId: hRoomId,
      game: 'holdem',
    });

    const seats: Awaited<ReturnType<typeof connect>>[] = [];
    for (const token of tokens) seats.push(await connect(token, hRoomId));
    const [host, ...others] = seats;
    const hostView = () => view(seats[0].room);
    await until(() => Object.keys(hostView().players).length === 6);
    expect(hostView().game).toBe('holdem');

    // Reject ZJH commands on Hold'em room.
    others[0].room.send('look', {});
    others[0].room.send('compare', { turnSeq: 1, targetSeat: 0 });
    others[0].room.send('raise', { turnSeq: 1, level: 2 });
    await until(() => others[0].inbox.filter((m) => m.type === 'error').length === 3);
    expect(others[0].inbox.map((m) => m.payload.code)).toEqual([
      'INVALID_ACTION',
      'INVALID_ACTION',
      'INVALID_ACTION',
    ]);

    for (const { room } of others) room.send('ready', { value: true });
    await until(() => Object.values<any>(hostView().players).filter((p) => p.ready).length === 5);
    host.room.send('start', {});

    let lastSeq = -1;
    const deadline = Date.now() + 20_000;
    while (hostView().phase !== 'ENDED') {
      if (Date.now() > deadline) throw new Error('holdem game did not finish');
      const state = hostView();
      if (state.phase === 'BETTING' && state.turnSeq !== lastSeq) {
        lastSeq = state.turnSeq;
        const actor = seats[state.turnSeat];
        await until(() => view(actor.room).turnSeq === state.turnSeq);
        const s = view(actor.room);
        const players = Object.values<any>(s.players);
        const opts = holdemOptions(
          { currentBet: s.currentBet, minRaise: s.minRaise, players },
          s.turnSeat,
        );
        if (s.handNo === 3 && opts.canRaise && s.board.length === 0 && s.currentBet === 2) {
          actor.room.send('raise', { turnSeq: s.turnSeq, amount: opts.maxRaiseTo });
        } else if (opts.canCheck) {
          actor.room.send('check', { turnSeq: s.turnSeq });
        } else {
          actor.room.send('call', { turnSeq: s.turnSeq });
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    await until(() => seats[5].inbox.some((m) => m.type === 'finalResult'));
    expect(seats[5].inbox.filter((m) => m.type === 'settle')).toHaveLength(10);
    expect(seats[5].inbox.filter((m) => m.type === 'hand').length).toBeGreaterThanOrEqual(10);
    const ranking = seats[5].inbox.find((m) => m.type === 'finalResult')!.payload.ranking;
    expect(ranking.reduce((sum: number, r: any) => sum + r.score, 0)).toBe(0);
    expect(JSON.stringify(view(seats[5].room))).not.toMatch(/"(cards|suit|rank|hands|runout)"/);
    expect(app.db.raw.prepare('SELECT count(*) n FROM hand').get()).toEqual({ n: 20 });

    // Verify lookup rate limit still works.
    const statuses = [];
    for (let i = 0; i < 5; i++) {
      statuses.push((await api(`/api/rooms/${hCode}`, undefined, tokens[1])).status);
    }
    expect(statuses).toContain(429);
  }, 30_000);
});
