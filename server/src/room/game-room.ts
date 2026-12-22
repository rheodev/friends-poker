import { Room, ServerError, type AuthContext, type Client } from '@colyseus/core';
import { GameError } from '@fgf/core';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { authenticate } from '../auth';
import type { Db, PlayerRecord } from '../db/index';
import { RoomState, syncState } from './schema';
import { Table, type Clock, type Command, type Timings } from './table';

/** Close code for a connection replaced by the same player in another page. */
export const REPLACED = 4100;

const turnSeq = z.number().int().nonnegative();
const COMMANDS = {
  ready: z.strictObject({ value: z.boolean() }),
  start: z.strictObject({}),
  end: z.strictObject({}),
  look: z.strictObject({}),
  call: z.strictObject({ turnSeq }),
  raise: z.strictObject({ turnSeq, level: z.number().int() }),
  compare: z.strictObject({ turnSeq, targetSeat: z.number().int() }),
  fold: z.strictObject({ turnSeq }),
  emoji: z.strictObject({ id: z.number().int().min(0).max(31) }),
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
  hands: number;
  rule235: boolean;
}

export function createGameRoom(deps: RoomDeps) {
  return class GameRoom extends Room {
    state = new RoomState();
    autoDispose = false;
    maxMessagesPerSecond = deps.maxMessagesPerSecond;
    code = '';
    private table!: Table;

    static async onAuth(token: string, _options: unknown, context: AuthContext) {
      const origin = context.headers.get('origin');
      const player = authenticate(deps.db, token);
      if (!player || (deps.publicOrigin && origin && origin !== deps.publicOrigin)) {
        throw new ServerError(401, 'UNAUTHORIZED');
      }
      return player;
    }

    onCreate({ host, hands, rule235 }: CreateOptions) {
      this.code = deps.db.createRoom(this.roomId, host.id, { hands, rule235 });
      this.table = new Table({
        code: this.code,
        host: { playerId: host.id, nickname: host.nickname, avatar: host.avatar },
        totalHands: hands,
        rule235,
        timings: deps.timings,
        clock,
        randomInt,
        io: {
          send: (playerId, type, payload) => this.clientOf(playerId)?.send(type, payload),
          broadcast: (type, payload) => this.broadcast(type, payload),
          changed: () => this.table && syncState(this.state, this.table.publicState()),
          saveHand: (hand) => deps.db.saveHand(this.roomId, hand),
          ended: () => deps.db.endRoom(this.roomId),
          close: () => void this.disconnect(),
        },
      });
      syncState(this.state, this.table.publicState());

      for (const [type, shape] of Object.entries(COMMANDS)) {
        this.onMessage(type, (client, payload) => {
          const parsed = shape.safeParse(payload ?? {});
          if (!parsed.success) return client.send('error', { code: 'INVALID_ACTION' });
          try {
            this.table.handle(client.auth.id, { type, ...parsed.data } as Command);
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
