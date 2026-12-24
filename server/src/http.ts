import { matchMaker } from '@colyseus/core';
import { DEFAULT_RULES, gameRules } from '@fgf/core';
import express, { type Application, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { authenticate, createGuest } from './auth';
import type { Db, PlayerRecord } from './db/index';

export interface Limits {
  /** Per IP and minute. */
  guests: number;
  /** Per IP and minute. */
  lookups: number;
  /** Per IP and minute. */
  rooms: number;
  /** Rooms one player may have open at a time. */
  activeRooms: number;
}

const guestBody = z.object({
  nickname: z
    .string()
    .trim()
    .refine((s) => s.length > 0 && [...s].length <= 12 && !/\p{Cc}/u.test(s)),
  avatar: z.number().int().min(0).max(31),
});
const hands = z.literal([5, 10, 20, 30]);
const roomBody = z.object({
  game: z.enum(['zjh', 'holdem', 'ddz', 'pdk']).default('zjh'),
  totalHands: hands.optional(),
  hands: hands.optional(), // Legacy clients
  baseStake: z.literal([1, 2, 5, 10]).default(1),
  turnSeconds: z.union([z.literal(10), z.literal(20), z.literal(30)]).default(20),
  rule235: z.boolean().default(false),
  maxLevel: z.literal([8, 16, 32]).default(DEFAULT_RULES.maxLevel),
  maxRound: z.literal([10, 20, 30]).default(DEFAULT_RULES.maxRound),
  bigBlind: z.literal([2, 4, 10]).default(DEFAULT_RULES.bigBlind),
  buyInBB: z.literal([50, 100, 200]).default(DEFAULT_RULES.buyInBB),
  runTwice: z.boolean().default(DEFAULT_RULES.runTwice),
  ddzMode: z.enum(['score', 'rob']).default(DEFAULT_RULES.ddzMode),
  ddzDouble: z.boolean().default(DEFAULT_RULES.ddzDouble),
  ddzShow: z.boolean().default(DEFAULT_RULES.ddzShow),
  ddzCap: z.literal([64, 256, 0]).default(DEFAULT_RULES.ddzCap),
  requestId: z.string().min(1).max(64).optional(),
}).refine(({ totalHands, hands }) =>
  totalHands === undefined ? hands !== undefined : hands === undefined || hands === totalHands,
);

function rateLimit(perMinute: number) {
  let window = 0;
  const hits = new Map<string, number>();
  return (req: Request, res: Response, next: NextFunction) => {
    const current = Math.floor(Date.now() / 60_000);
    if (current !== window) {
      window = current;
      hits.clear();
    }
    const count = (hits.get(req.ip ?? '') ?? 0) + 1;
    hits.set(req.ip ?? '', count);
    if (count > perMinute) return void res.status(429).json({ error: 'RATE_LIMITED' });
    next();
  };
}

export function registerRoutes(
  app: Application,
  { db, limits, publicOrigin }: { db: Db; limits: Limits; publicOrigin?: string },
) {
  // Only the reverse proxy on the private network may set the client address.
  app.set('trust proxy', 'loopback, uniquelocal');

  app.use('/api', (req, res, next) => {
    if (publicOrigin) {
      res.set({
        'Access-Control-Allow-Origin': publicOrigin,
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      });
    }
    if (req.method === 'OPTIONS') return void res.sendStatus(204);
    next();
  });
  app.use('/api', express.json({ limit: '2kb' }));

  const requirePlayer = (req: Request, res: Response, next: NextFunction) => {
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    const player = authenticate(db, token);
    if (!player) return void res.status(401).json({ error: 'UNAUTHORIZED' });
    res.locals.player = player;
    next();
  };

  app.get('/healthz', (_req, res) => {
    db.raw.prepare('SELECT 1').get();
    res.json({ ok: true });
  });

  app.post('/api/guest', rateLimit(limits.guests), (req, res) => {
    const body = guestBody.safeParse(req.body);
    if (!body.success) return void res.status(400).json({ error: 'INVALID_ACTION' });
    res.json(createGuest(db, body.data.nickname, body.data.avatar));
  });

  // A client that lost the response repeats its requestId and gets the same room back.
  const created = new Map<string, Promise<{ code: string; roomId: string }>>();

  app.post('/api/rooms', rateLimit(limits.rooms), requirePlayer, async (req, res) => {
    const body = roomBody.safeParse(req.body);
    if (!body.success) return void res.status(400).json({ error: 'INVALID_ACTION' });
    const host = res.locals.player as PlayerRecord;
    const config = {
      game: body.data.game,
      totalHands: body.data.totalHands ?? body.data.hands!,
      baseStake: body.data.baseStake,
      turnSeconds: body.data.turnSeconds,
      rule235: body.data.game === 'zjh' ? body.data.rule235 : false,
      ...DEFAULT_RULES,
      ...gameRules(body.data.game, body.data),
    };
    const create = async () => {
      const { roomId } = await matchMaker.createRoom('game', { host, ...config });
      // SAFETY: the local 'game' handler always assigns its public code during onCreate.
      const { code } = matchMaker.getLocalRoomById(roomId) as unknown as { code: string };
      return { code, roomId };
    };
    const key = body.data.requestId && `${host.id}:${body.data.requestId}`;
    let room = key ? created.get(key) : undefined;
    if (!room) {
      if (db.countActiveRooms(host.id) >= limits.activeRooms) {
        return void res.status(429).json({ error: 'RATE_LIMITED' });
      }
      room = create();
      if (key) {
        created.set(key, room);
        room.catch(() => created.delete(key));
        setTimeout(() => created.delete(key), 5 * 60_000).unref();
      }
    }
    res.json(await room);
  });

  app.get('/api/rooms/:code', rateLimit(limits.lookups), requirePlayer, (req, res) => {
    const found = db.findActiveRoom(String(req.params.code));
    const room = found && matchMaker.getLocalRoomById(found.roomId);
    if (!room || ('phase' in room.state && room.state.phase === 'ENDED')) {
      return void res.status(404).json({ error: 'ROOM_NOT_FOUND' });
    }
    res.json(found);
  });

  app.use((error: { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    if (!error.status || error.status >= 500) console.error(error);
    res.status(error.status ?? 500).json({ error: 'INVALID_ACTION' });
  });
}
