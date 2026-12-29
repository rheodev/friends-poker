import { Client, type Room } from '@colyseus/sdk';
import {
  analyzeDdzPlay,
  analyzePdkPlay,
  decodeCard,
  encodeCard,
  findDdzBeatingPlays,
  findPdkBeatingPlays,
  HOLDEM,
  holdemOptions,
  nextSeat,
  SPADE_3,
} from '@fgf/core';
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
    timings: { deal: 1, compare: 20, settle: 20, street: 10, runout: 10, redeal: 10, kittyReveal: 10 },
    limits: { guests: 8, lookups: 4, rooms: 100, activeRooms: 100 },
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

    const repeat = (token: string, requestId = 'tap-1') =>
      api('/api/rooms', { hands: 10, requestId }, token);
    const [first, second] = await Promise.all([repeat(tokens[0]), repeat(tokens[0])]);
    expect(first.status).toBe(200);
    expect(second.body).toEqual(first.body);
    expect((await repeat(tokens[0])).body).toEqual(first.body);
    expect((await repeat(tokens[1])).body.code).not.toBe(first.body.code);
    expect((await repeat(tokens[0], 'tap-2')).body.code).not.toBe(first.body.code);
  });

  it('allows only the public origin across origins', async () => {
    const origin = 'https://evil.example';
    const preflight = await fetch(base + '/api/guest', {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
    });
    const response = await fetch(base + '/healthz', { headers: { Origin: origin } });
    for (const r of [preflight, response]) {
      expect(r.headers.get('access-control-allow-origin')).toBe('https://game.example');
    }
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
          const seenHands = actor.inbox.filter((m) => m.type === 'hand').length;
          actor.room.send('look', {});
          await until(() => actor.inbox.filter((m) => m.type === 'hand').length > seenHands);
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
        if (m.type === 'settle') {
          expect(m.payload.hands.map((h: any) => h.seat)).toEqual(m.payload.winners);
          expect(m.payload.hands[0].cards).toHaveLength(3);
        }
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

  it.each(['zjh', 'holdem'])('manages the lobby and replays in the same %s room', async (game) => {
    const config = { game, totalHands: 5, baseStake: 5, turnSeconds: 10 };
    for (const bad of [{ totalHands: 6 }, { baseStake: 3 }, { turnSeconds: 15 }]) {
      expect((await api('/api/rooms', { ...config, ...bad }, tokens[0])).status).toBe(400);
    }
    const created = await api('/api/rooms', config, tokens[0]);
    const id = created.body.roomId;
    const a = await connect(tokens[0], id);
    const b = await connect(tokens[1], id);
    const c = await connect(tokens[2], id);
    const state = () => view(a.room);
    await until(() => state().players[2]);
    expect(state()).toMatchObject(config);
    b.room.send('transferHost', { seat: 1 });
    b.room.send('kick', { seat: 2 });
    b.room.send('chat', { id: 6 });
    b.room.send('gift', { id: 0, targetSeat: 1 });
    b.room.send('gift', { id: 0, targetSeat: 0, seat: 2 });
    b.room.send('chat', { id: 5 });
    b.room.send('chat', { id: 0 });
    b.room.send('gift', { id: 2, targetSeat: 0 });
    b.room.send('gift', { id: 2, targetSeat: 0 });
    const errors = () => b.inbox.filter((m) => m.type === 'error').map((m) => m.payload.code);
    await until(() => errors().length === 7);
    expect(errors()).toEqual(['NOT_HOST', 'NOT_HOST', 'INVALID_ACTION', 'INVALID_TARGET',
      'INVALID_ACTION', 'RATE_LIMITED', 'RATE_LIMITED']);
    await until(() => a.inbox.length >= 2);
    expect(a.inbox).toEqual([
      { type: 'chat', payload: { seat: 1, id: 5 } },
      { type: 'gift', payload: { seat: 1, id: 2, targetSeat: 0 } },
    ]);
    a.room.send('transferHost', { seat: 1 });
    c.room.send('ready', { value: true });
    await until(() => state().hostSeat === 1 && state().players[2].ready);
    b.room.send('kick', { seat: 2 });
    await until(() => errors().length === 8);
    expect(errors().at(-1)).toBe('INVALID_ACTION');
    c.room.send('ready', { value: false });
    await until(() => !state().players[2].ready);
    let disconnected = false;
    c.room.onLeave(() => (disconnected = true));
    b.room.send('kick', { seat: 2 });
    await until(() => disconnected && !state().players[2]);
    expect(c.inbox.at(-1)).toEqual({ type: 'kicked', payload: {} });

    const original = Object.values<any>(state().players).map((p) => p.playerId);
    for (let match = 1; match <= 2; match++) {
      a.room.send('ready', { value: true });
      await until(() => state().players[0].ready);
      b.room.send('start', {});
      await until(() => state().phase === 'BETTING');
      const { deadline, serverTime, turnSeat, turnSeq } = state();
      expect(deadline - serverTime).toBeGreaterThan(9500);
      expect(deadline - serverTime).toBeLessThanOrEqual(10000);
      b.room.send('end', {});
      [a, b][turnSeat].room.send('fold', { turnSeq });
      await until(() => state().phase === 'ENDED');
      expect(state().handNo).toBe(1);
      expect(Math.abs(state().players[0].score)).toBe(5);
      if (game === 'holdem') expect(Math.abs(state().players[0].stack - HOLDEM.stack)).toBe(1);
      expect(a.inbox.findLast((m) => m.type === 'settle')!.payload.deltas.map(
        (d: any) => d.delta).sort()).toEqual([-5, 5]);
      a.room.send('rematch', {});
      await until(() => a.inbox.filter((m) => m.type === 'error').length === match);
      b.room.send('rematch', {});
      await until(() => state().phase === 'WAITING');
      expect(a.inbox.at(-1)).toEqual({ type: 'rematch', payload: {} });
      expect(state()).toMatchObject({ ...config, handNo: 0, hostSeat: 1, board: [] });
      expect(Object.values<any>(state().players).map((p) => p.playerId)).toEqual(original);
      for (const p of Object.values(state().players)) {
        expect(p).toMatchObject({ ready: false, score: 0, stack: game === 'holdem' ? HOLDEM.stack : 0 });
      }
    }
    expect(app.db.raw.prepare(`SELECT hand_no, sum(abs(delta)) points FROM hand
      JOIN hand_score ON hand.id = hand_id WHERE room_id = ? GROUP BY hand_no ORDER BY hand_no`).all(id))
      .toEqual([{ hand_no: 1, points: 10 }, { hand_no: 2, points: 10 }]);
  });

  it.each([
    { ddzMode: 'score', enhanced: false },
    { ddzMode: 'rob', enhanced: false },
    { ddzMode: 'rob', enhanced: true },
  ] as const)('plays 5 ddz hands in $ddzMode mode (double/show=$enhanced), including reconnect', async ({ ddzMode, enhanced }) => {
    const created = await api('/api/rooms', {
      game: 'ddz', totalHands: 5, baseStake: 1, ddzMode,
      ...(enhanced && { ddzDouble: true, ddzShow: true, ddzCap: 0 }),
    }, tokens[0]);
    const id = created.body.roomId;
    const seats = [await connect(tokens[0], id), await connect(tokens[1], id), await connect(tokens[2], id)];
    const state = () => view(seats[0].room);
    await until(() => Object.keys(state().players ?? {}).length === 3);
    expect(state()).toMatchObject({
      game: 'ddz', ddzMode, ddzDouble: enhanced, ddzShow: enhanced, ddzCap: enhanced ? 0 : 64,
    });
    seats[1].room.send('ready', { value: true });
    seats[2].room.send('ready', { value: true });
    await until(() => state().players?.[1]?.ready && state().players?.[2]?.ready);
    seats[0].room.send('start', {});

    let reconnected = false;
    let shownHand = 0;
    while (state().phase !== 'ENDED') {
      const s = state();
      expect(JSON.stringify(s)).not.toMatch(/"(cards|suit|rank|hands|runout)"/);
      if (s.phase === 'BIDDING') {
        const actor = seats[s.turnSeat];
        const seq = s.turnSeq;
        await until(() => view(actor.room).turnSeq === seq);
        if (ddzMode === 'rob') actor.room.send('rob', { turnSeq: seq, want: true });
        else actor.room.send('bid', { turnSeq: seq, score: s.bid < 3 ? s.bid + 1 : 0 });
        await until(() => state().turnSeq !== seq || state().phase !== 'BIDDING');
      } else if (s.phase === 'DOUBLING') {
        expect(enhanced).toBe(true);
        expect(s.players[s.landlordSeat].open).toEqual([]);
        if (!reconnected && s.handNo === 2) {
          const oldHand = seats[1].inbox.findLast((m) => m.type === 'hand')!.payload.cards;
          const fresh = await connect(tokens[1], id);
          await until(() => fresh.inbox.some((m) => m.type === 'hand') && view(fresh.room).phase === 'DOUBLING');
          expect(fresh.inbox.findLast((m) => m.type === 'hand')!.payload.cards).toEqual(oldHand);
          expect(view(fresh.room).deadline).toBe(s.deadline);
          seats[1] = fresh;
          reconnected = true;
        }
        if (s.handNo === 1) {
          seats[1].room.send('double', { factor: 3 });
          await until(() => seats[1].inbox.some((m) => m.type === 'error' && m.payload.code === 'INVALID_DOUBLE'));
        }
        for (const [seat, factor] of [[1, 4], [2, 1], [0, 2]]) seats[seat].room.send('double', { factor });
        await until(() => state().phase === 'PLAYING');
        expect([0, 1, 2].map((i) => state().players[i].double)).toEqual([2, 4, 1]);
      } else if (s.phase === 'PLAYING') {
        if (!enhanced && !reconnected && s.handNo === 2 && s.turnSeat !== 0) {
          reconnected = true;
          const seatIdx = s.turnSeat;
          const oldHand = seats[seatIdx].inbox.findLast((m) => m.type === 'hand')!.payload.cards;
          const fresh = await connect(tokens[seatIdx], id);
          await until(() => fresh.inbox.some((m) => m.type === 'hand'));
          expect(fresh.inbox.findLast((m) => m.type === 'hand')!.payload.cards).toEqual(oldHand);
          seats[seatIdx] = fresh;
          continue;
        }
        const actor = seats[s.turnSeat];
        const myCards = actor.inbox.findLast((m) => m.type === 'hand')!.payload.cards;
        if (enhanced && shownHand !== s.handNo) {
          if (s.handNo === 1) {
            actor.room.send('show', { turnSeq: s.turnSeq - 1 });
            await until(() => actor.inbox.some((m) => m.type === 'error' && m.payload.code === 'STALE_ACTION'));
          }
          actor.room.send('show', { turnSeq: s.turnSeq });
          const peer = seats[(s.landlordSeat + 1) % 3];
          await until(() => view(peer.room).players?.[s.landlordSeat]?.open?.length === 20);
          const observed = view(peer.room);
          expect(observed.players[s.landlordSeat].open).toEqual(myCards.map(encodeCard));
          expect(Object.values<any>(observed.players).filter((p) => p.seat !== s.landlordSeat).map((p) => p.open)).toEqual([[], []]);
          expect(observed).toMatchObject({ turnSeq: s.turnSeq, deadline: s.deadline });
          shownHand = s.handNo;
        }
        const isLead = s.lastPlaySeat === -1 || s.lastPlaySeat === s.turnSeat;
        const target = isLead ? null : analyzeDdzPlay(s.lastPlay.map(decodeCard));
        const hints = findDdzBeatingPlays(myCards, target);
        const seq = s.turnSeq;
        if (hints.length === 0) actor.room.send('pass', { turnSeq: seq });
        else actor.room.send('play', { turnSeq: seq, cards: hints[0].map(encodeCard) });
        await until(() => state().turnSeq !== seq || state().phase !== 'PLAYING');
        if (enhanced && s.turnSeat === s.landlordSeat && state().phase === 'PLAYING') {
          expect(state().players[s.landlordSeat].open).toHaveLength(state().players[s.landlordSeat].cardCount);
        }
      } else {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    expect(reconnected).toBe(true);
    await until(() => seats[0].inbox.some((m) => m.type === 'finalResult'));
    if (ddzMode === 'rob') {
      const settles = seats[0].inbox.filter((m) => m.type === 'settle');
      expect(settles.map((m) => m.payload.meta.robCount)).toEqual([3, 3, 3, 3, 3]);
      expect(settles.map((m) => m.payload.meta.bid)).toEqual([1, 1, 1, 1, 1]);
      if (enhanced) {
        for (const { payload } of settles) {
          const { landlordSeat, multipliers, shown, doubles } = payload.meta;
          expect(shown).toBe(true);
          expect(doubles).toEqual({ 0: 2, 1: 4, 2: 1 });
          const landlord = payload.deltas.find((d: { seat: number }) => d.seat === landlordSeat);
          expect(payload.pot).toBe(Math.abs(landlord.delta));
          expect(payload.deltas.reduce((sum: number, d: { delta: number }) => sum + d.delta, 0)).toBe(0);
          for (const d of payload.deltas) {
            if (d.seat !== landlordSeat) expect(Math.abs(d.delta)).toBe(multipliers[d.seat]);
          }
        }
      }
    }
    const ranking = seats[0].inbox.find((m) => m.type === 'finalResult')!.payload.ranking;
    expect(ranking.reduce((sum: number, r: any) => sum + r.score, 0)).toBe(0);
  }, 30_000);

  it('plays 5 pdk hands with 3 clients over the network including reconnect', async () => {
    const created = await api('/api/rooms', { game: 'pdk', totalHands: 5, baseStake: 1 }, tokens[0]);
    const id = created.body.roomId;
    const seats = await Promise.all([0, 1, 2].map((i) => connect(tokens[i], id)));
    const state = () => view(seats[0].room);
    await until(() => Object.keys(state().players ?? {}).length === 3);
    expect(state().game).toBe('pdk');
    seats[1].room.send('ready', { value: true });
    seats[2].room.send('ready', { value: true });
    await until(() => state().players?.[1]?.ready && state().players?.[2]?.ready);
    seats[0].room.send('start', {});

    let reconnected = false;
    while (state().phase !== 'ENDED') {
      const s = state();
      expect(JSON.stringify(s)).not.toMatch(/"(cards|suit|rank|hands|runout)"/);
      if (s.phase === 'PLAYING') {
        if (!reconnected && s.handNo === 2) {
          reconnected = true;
          const seatIdx = s.turnSeat;
          const oldHand = seats[seatIdx].inbox.findLast((m) => m.type === 'hand')!.payload.cards;
          const fresh = await connect(tokens[seatIdx], id);
          await until(() => fresh.inbox.some((m) => m.type === 'hand'));
          expect(fresh.inbox.findLast((m) => m.type === 'hand')!.payload.cards).toEqual(oldHand);
          seats[seatIdx] = fresh;
          continue;
        }
        const actor = seats[s.turnSeat];
        const myCards = actor.inbox.findLast((m) => m.type === 'hand')!.payload.cards;
        const isLead = s.lastPlaySeat === -1 || s.lastPlaySeat === s.turnSeat;
        const next = nextSeat([0, 1, 2], s.turnSeat);
        const nextPlayerSingle = s.players[next].cardCount === 1;
        const mustContain = s.round === 0 ? SPADE_3 : undefined;
        const target = isLead ? null : analyzePdkPlay(s.lastPlay.map(decodeCard));
        const hints = findPdkBeatingPlays(myCards, target, { mustContain, nextPlayerSingle });
        const seq = s.turnSeq;
        if (hints.length === 0) actor.room.send('pass', { turnSeq: seq });
        else actor.room.send('play', { turnSeq: seq, cards: hints[0].map(encodeCard) });
        await until(() => state().turnSeq !== seq || state().phase !== 'PLAYING');
      } else {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    expect(reconnected).toBe(true);
    const ranking = seats[0].inbox.find((m) => m.type === 'finalResult')!.payload.ranking;
    expect(ranking.reduce((sum: number, r: any) => sum + r.score, 0)).toBe(0);
  }, 30_000);

  it('validates fixed banker options and starts directly with a host banker', async () => {
    const config = { game: 'nn', totalHands: 5, nnBanker: 'fixed', nnFirst: 'host' };
    expect((await api('/api/rooms', { ...config, nnFirst: 'other' }, tokens[0])).status).toBe(400);
    const { body } = await api('/api/rooms', config, tokens[0]);
    const host = await connect(tokens[0], body.roomId);
    const guest = await connect(tokens[1], body.roomId);
    const state = () => view(host.room);
    guest.room.send('ready', { value: true });
    await until(() => state().players?.[1]?.ready);
    host.room.send('start', {});
    await until(() => state().phase === 'BETTING');
    expect(state()).toMatchObject({ ...config, dealerSeat: 0, nnStreak: 1, nnNextSeat: -1 });
    guest.room.send('bet', { factor: 2 });
    await until(() => state().phase === 'PLAYING');
    host.room.send('show', {});
    await until(() => state().players[0].open.length === 5);
    expect(state().players[1].open).toHaveLength(0);
    guest.room.send('show', {});
    await until(() => state().handNo === 2);
    const { meta } = host.inbox.find((m) => m.type === 'settle')!.payload;
    const hand = meta.hands[0];
    expect(state().dealerSeat).toBe(hand.type === 'niu' && !hand.niu ? 1 : 0);
    host.room.send('end', {});
    await guest.room.leave();
    await host.room.leave();
  });

  it('plays 5 nn hands with 4 clients over the network including reconnect', async () => {
    const created = await api('/api/rooms', { game: 'nn', totalHands: 5, nnMode: 'crazy' }, tokens[0]);
    const id = created.body.roomId;
    const seats: Awaited<ReturnType<typeof connect>>[] = [];
    for (const token of tokens.slice(0, 4)) seats.push(await connect(token, id));
    const state = () => view(seats[0].room);
    await until(() => Object.keys(state().players ?? {}).length === 4);
    expect(state()).toMatchObject({ game: 'nn', nnMode: 'crazy' });
    for (const s of seats.slice(1)) s.room.send('ready', { value: true });
    await until(() => [1, 2, 3].every((i) => state().players[i].ready));
    seats[0].room.send('start', {});

    seats[1].room.send('rob', { score: 9 });
    seats[1].room.send('bet', { factor: 4 });
    await until(() => seats[1].inbox.filter((m) => m.type === 'error').length === 2);
    expect(seats[1].inbox.filter((m) => m.type === 'error').map((m) => m.payload.code)).toEqual([
      'INVALID_BID',
      'INVALID_AMOUNT',
    ]);

    let reconnected = false;
    while (state().phase !== 'ENDED') {
      const s = state();
      expect(JSON.stringify(s)).not.toMatch(/"(cards|suit|rank|hands|runout)"/);
      if (s.phase === 'BIDDING') {
        seats.forEach((seat, i) => seat.room.send('rob', { score: i }));
        await until(() => state().phase !== 'BIDDING');
      } else if (s.phase === 'BETTING') {
        expect(s.dealerSeat).toBe(3);
        seats.slice(0, 3).forEach((seat) => seat.room.send('bet', { factor: 2 }));
        await until(() => state().phase !== 'BETTING');
      } else if (s.phase === 'PLAYING') {
        if (!reconnected && s.handNo === 2) {
          const held = () => seats[1].inbox.findLast((m) => m.type === 'hand')!.payload.cards;
          await until(() => held().length === 5);
          const fresh = await connect(tokens[1], id);
          await until(() => fresh.inbox.some((m) => m.type === 'hand'));
          expect(fresh.inbox.findLast((m) => m.type === 'hand')!.payload.cards).toEqual(held());
          seats[1] = fresh;
          reconnected = true;
        }
        await until(() => state().phase !== 'PLAYING');
      } else {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    }
    expect(reconnected).toBe(true);
    await until(() => seats[0].inbox.some((m) => m.type === 'finalResult'));
    const settles = seats[0].inbox.filter((m) => m.type === 'settle');
    expect(settles).toHaveLength(5);
    for (const { payload } of settles) {
      expect(payload.meta).toMatchObject({ banker: 3, robMultiplier: 3 });
      expect(payload.deltas.reduce((sum: number, d: any) => sum + d.delta, 0)).toBe(0);
    }
  }, 30_000);

  it('runs holdem all-ins twice over the network', async () => {
    const config = { game: 'holdem', totalHands: 5, bigBlind: 10, buyInBB: 50, runTwice: true };
    const id = (await api('/api/rooms', config, tokens[0])).body.roomId;
    // One at a time, so that seats follow the token order.
    const seats: Awaited<ReturnType<typeof connect>>[] = [];
    for (const token of tokens.slice(0, 3)) seats.push(await connect(token, id));
    const state = () => view(seats[0].room);
    await until(() => Object.keys(state().players ?? {}).length === 3);
    expect(state()).toMatchObject({ bigBlind: 10, buyIn: 500, runTwice: true });
    seats[1].room.send('ready', { value: true });
    seats[2].room.send('ready', { value: true });
    await until(() => state().players?.[1]?.ready && state().players?.[2]?.ready);
    seats[0].room.send('start', {});

    while (state().phase !== 'ENDED') {
      const s = state();
      expect(JSON.stringify(s)).not.toMatch(/"(cards|suit|rank|hands|runout2?)"/);
      if (s.phase === 'BETTING') {
        const actor = seats[s.turnSeat];
        const seq = s.turnSeq;
        await until(() => view(actor.room).turnSeq === seq);
        const opts = holdemOptions(
          { currentBet: s.currentBet, minRaise: s.minRaise, players: Object.values<any>(s.players) },
          s.turnSeat,
        );
        if (opts.canRaise) actor.room.send('raise', { turnSeq: seq, amount: opts.maxRaiseTo });
        else actor.room.send(opts.canCheck ? 'check' : 'call', { turnSeq: seq });
        await until(() => state().turnSeq !== seq || state().phase !== 'BETTING');
      } else {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    }

    await until(() => seats[2].inbox.some((m) => m.type === 'finalResult'));
    const settles = seats[2].inbox.filter((m) => m.type === 'settle');
    expect(settles).toHaveLength(5);
    for (const { payload } of settles) {
      expect(payload.runs).toHaveLength(2);
      expect(payload.runs.map((run: any) => run.board.length)).toEqual([5, 5]);
      expect(payload.deltas.reduce((sum: number, d: any) => sum + d.delta, 0)).toBe(0);
    }
  }, 30_000);
});
