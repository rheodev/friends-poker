import { matchMaker } from '@colyseus/core';
import { Client } from '@colyseus/sdk';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { startServer } from '../src/app';

const port = 2900 + Math.floor(Math.random() * 300);
const base = `http://127.0.0.1:${port}`;
let app: Awaited<ReturnType<typeof startServer>>;

beforeAll(async () => {
  app = await startServer({
    port,
    databasePath: ':memory:',
    timings: { deal: 1, settle: 20 },
  });
});
afterAll(() => app.server.gracefullyShutdown(false));

const post = async (path: string, body: object, token = '') => {
  const response = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as any };
};
const guest = async (nickname: string): Promise<string> =>
  (await post('/api/guest', { nickname, avatar: 0 })).body.token;
const create = (token: string, requestId?: string) =>
  post('/api/rooms', { game: 'zjh', totalHands: 5, requestId }, token);

async function connect(token: string, roomId: string) {
  const client = new Client(base);
  client.auth.token = token;
  const room = await client.joinById(roomId);
  room.reconnection.enabled = false;
  const seen = { left: false };
  room.onMessage('*', () => {});
  room.onLeave(() => (seen.left = true));
  return { room, seen, state: () => (room.state as any).toJSON() };
}

it('closes only the room that fails, whether in a timer or in a message', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const tokens = [await guest('甲'), await guest('乙')];
  const rooms = [];
  for (let i = 0; i < 3; i++) {
    const { roomId } = (await create(tokens[0])).body;
    const [a, b] = [await connect(tokens[0], roomId), await connect(tokens[1], roomId)];
    b.room.send('ready', { value: true });
    await vi.waitUntil(() => a.state().players?.[1]?.ready);
    rooms.push({ roomId, a, b });
  }
  const [timer, message, healthy] = rooms;
  const boom = () => {
    throw new Error('boom');
  };
  const tableOf = (roomId: string) => (matchMaker.getLocalRoomById(roomId) as any).table;
  tableOf(timer.roomId).resume = boom;
  tableOf(message.roomId).play = boom;

  timer.a.room.send('start', {});
  message.a.room.send('look', {});
  await vi.waitUntil(() => [timer, message].every(({ a, b }) => a.seen.left && b.seen.left));
  await vi.waitUntil(() => !matchMaker.getLocalRoomById(timer.roomId) && !matchMaker.getLocalRoomById(message.roomId));
  await expect(connect(tokens[0], timer.roomId)).rejects.toThrow(/not found/);
  for (const { roomId } of [timer, message]) {
    expect(app.db.raw.prepare('SELECT ended_at FROM room WHERE id = ?').get(roomId)).not.toEqual({ ended_at: null });
    expect(log.mock.calls.some(([text]) => String(text).includes(roomId))).toBe(true);
  }

  healthy.a.room.send('start', {});
  await vi.waitUntil(() => healthy.a.state().phase === 'BETTING');
  const { turnSeat, turnSeq } = healthy.a.state();
  [healthy.a, healthy.b][turnSeat].room.send('fold', { turnSeq });
  await vi.waitUntil(() => healthy.a.state().handNo === 2);
  log.mockRestore();
});

it('caps open rooms per player and creations per address', async () => {
  // A minute boundary inside this test would reset the count per address.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  const token = await guest('丙');
  const first = await create(token, 'tap');
  for (let i = 0; i < 4; i++) expect((await create(token)).status).toBe(200);
  expect(await create(token)).toEqual({ status: 429, body: { error: 'RATE_LIMITED' } });
  expect(await create(token, 'tap')).toEqual(first);

  const other = await guest('丁');
  const statuses = [];
  for (let i = 0; i < 5; i++) statuses.push((await create(other)).status);
  expect(statuses).toContain(429);
  vi.useRealTimers();
});
