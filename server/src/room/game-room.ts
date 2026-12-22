import { Room, ServerError, type AuthContext, type Client } from '@colyseus/core';
import { GameError, MAX_SEATS, type GameType } from '@fgf/core';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { authenticate } from '../auth';
import type { Db, PlayerRecord } from '../db/index';
import type { BaseTable, Clock, Timings } from './base-table';
import { HoldemTable } from './holdem-table';
import { RoomState, syncState } from './schema';
import { Table } from './table';

/** Close code for a connection replaced by the same player in another page. */
export const REPLACED = 4100;

const turnSeq = z.number().int().nonnegative();
const seat = z.number().int().min(0).lt(MAX_SEATS);
const COMMON_COMMANDS = {
  transferHost: z.strictObject({ seat }),
  kick: z.strictObject({ seat }),
  rematch: z.strictObject({}),
  chat: z.strictObject({ id: z.number().int().min(0).max(5) }),
  gift: z.strictObject({ id: z.number().int().min(0).max(2), targetSeat: seat }),
  ready: z.strictObject({ value: z.boolean() }),
  start: z.strictObject({}),
  end: z.strictObject({}),
  emoji: z.strictObject({ id: z.number().int().min(0).max(31) }),
};
const ZJH_COMMANDS: Record<string, z.ZodTypeAny> = {
  ...COMMON_COMMANDS,
  look: z.strictObject({}),
  call: z.strictObject({ turnSeq }),
  raise: z.strictObject({ turnSeq, level: z.number().int() }),
  compare: z.strictObject({ turnSeq, targetSeat: z.number().int() }),
  fold: z.strictObject({ turnSeq }),
};
const HOLDEM_COMMANDS: Record<string, z.ZodTypeAny> = {
  ...COMMON_COMMANDS,
  check: z.strictObject({ turnSeq }),
  call: z.strictObject({ turnSeq }),
  raise: z.strictObject({ turnSeq, amount: z.number().int() }),
  fold: z.strictObject({ turnSeq }),
};

const clock: Clock = {
  now: Date.now,
  setTimeout(fn, ms) {
    const handle = setTimeout(fn, ms);
    return { clear: () => clearTimeout(handle) };
  },
};

export interface RoomDeps {
  db: Db;
  timings: Timings;
  publicOrigin?: string;
  maxMessagesPerSecond: number;
}

export interface CreateOptions {
  host: PlayerRecord;
  game?: GameType;
  totalHands: number;
  baseStake: number;
  turnSeconds: number;
  rule235: boolean;
}

export function createGameRoom(deps: RoomDeps) {
  return class GameRoom extends Room {
    state = new RoomState();
    autoDispose = false;
    maxMessagesPerSecond = deps.maxMessagesPerSecond;
    code = '';
    private table!: BaseTable<any>;

    static async onAuth(token: string, _options: unknown, context: AuthContext) {
      const origin = context.headers.get('origin');
      const player = authenticate(deps.db, token);
      if (!player || (deps.publicOrigin && origin && origin !== deps.publicOrigin)) {
        throw new ServerError(401, 'UNAUTHORIZED');
      }
      return player;
    }

    onCreate({ host, game = 'zjh', totalHands, baseStake, turnSeconds, rule235 }: CreateOptions) {
      const normalized235 = game === 'holdem' ? false : rule235;
      this.code = deps.db.createRoom(this.roomId, host.id, {
        game,
        totalHands,
        baseStake,
        turnSeconds,
        rule235: normalized235,
      });
      const baseOptions = {
        code: this.code,
        host: { playerId: host.id, nickname: host.nickname, avatar: host.avatar },
        totalHands,
        baseStake,
        turnSeconds,
        timings: deps.timings,
        clock,
        randomInt,
        io: {
          send: (playerId: string, type: string, payload: unknown) =>
            this.clientOf(playerId)?.send(type, payload),
          disconnect: (playerId: string) => this.clientOf(playerId)?.leave(4101),
          broadcast: (type: string, payload: unknown) => this.broadcast(type, payload),
          changed: () => this.table && syncState(this.state, this.table.publicState()),
          saveHand: (hand: import('../db/index').HandRecord) => deps.db.saveHand(this.roomId, hand),
          ended: () => deps.db.endRoom(this.roomId),
          close: () => void this.disconnect(),
        },
      };
      this.table =
        game === 'holdem'
          ? new HoldemTable(baseOptions)
          : new Table({ ...baseOptions, rule235: normalized235 });
      syncState(this.state, this.table.publicState());

      const commands = game === 'holdem' ? HOLDEM_COMMANDS : ZJH_COMMANDS;
      for (const [type, shape] of Object.entries(commands)) {
        this.onMessage(type, (client, payload) => {
          if (this.clientOf(client.auth.id) !== client) return;
          const parsed = shape.safeParse(payload ?? {});
          if (!parsed.success) return client.send('error', { code: 'INVALID_ACTION' });
          try {
            this.table.handle(client.auth.id, { type, ...(parsed.data as object) });
          } catch (error) {
            if (!(error instanceof GameError)) throw error;
            client.send('error', { code: error.code });
          }
        });
      }
      this.onMessage('*', (client) => client.send('error', { code: 'INVALID_ACTION' }));
    }

    onJoin(client: Client) {
      const player = client.auth as PlayerRecord;
      const previous = this.clients.find((c) => c !== client && c.auth?.id === player.id);
      try {
        this.table.join({ playerId: player.id, nickname: player.nickname, avatar: player.avatar });
      } catch (error) {
        if (error instanceof GameError) throw new ServerError(409, error.code);
        throw error;
      }
      previous?.leave(REPLACED);
    }

    onLeave(client: Client) {
      const id = client.auth?.id;
      if (id && !this.clients.some((c) => c !== client && c.auth?.id === id)) this.table.leave(id);
    }

    onDispose() {
      this.table?.close();
    }

    private clientOf(playerId: string) {
      // The newest connection wins while an older one is still closing.
      return this.clients.findLast((c) => c.auth?.id === playerId);
    }
  };
}
