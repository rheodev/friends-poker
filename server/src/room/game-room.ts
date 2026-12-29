import { Room, ServerError, type AuthContext, type Client } from '@colyseus/core';
import { DEFAULT_RULES, gameRules, GameError, MAX_SEATS, type GameType, type RoomRules } from '@fgf/core';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { authenticate } from '../auth';
import type { Db, PlayerRecord } from '../db/index';
import type { BaseTable, Clock, Timings } from './base-table';
import { DdzTable } from './ddz-table';
import { HoldemTable } from './holdem-table';
import { NnTable } from './nn-table';
import { PdkTable } from './pdk-table';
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
const DDZ_COMMANDS: Record<string, z.ZodTypeAny> = {
  ...COMMON_COMMANDS,
  bid: z.strictObject({
    turnSeq,
    score: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  }),
  rob: z.strictObject({ turnSeq, want: z.boolean() }),
  double: z.strictObject({ factor: z.union([z.literal(1), z.literal(2), z.literal(4)]) }),
  show: z.strictObject({ turnSeq }),
  play: z.strictObject({
    turnSeq,
    cards: z.array(z.number().int().min(0).max(53)).min(1).max(20),
  }),
  pass: z.strictObject({ turnSeq }),
};
const PDK_COMMANDS: Record<string, z.ZodTypeAny> = {
  ...COMMON_COMMANDS,
  play: z.strictObject({
    turnSeq,
    cards: z.array(z.number().int().min(0).max(51)).min(1).max(16),
  }),
  pass: z.strictObject({ turnSeq }),
};

const NN_COMMANDS: Record<string, z.ZodTypeAny> = {
  ...COMMON_COMMANDS,
  rob: z.strictObject({ score: z.literal([0, 1, 2, 3, 4]) }),
  bet: z.strictObject({ factor: z.literal([1, 2, 3, 5]) }),
  show: z.strictObject({}),
};
/** A rejected choice value reports the game's own error instead of INVALID_ACTION. */
const CHOICE_ERRORS: Record<string, [field: string, code: string]> = {
  double: ['factor', 'INVALID_DOUBLE'],
  'nn:rob': ['score', 'INVALID_BID'],
  'nn:bet': ['factor', 'INVALID_AMOUNT'],
};

export interface RoomDeps {
  db: Db;
  timings: Timings;
  publicOrigin?: string;
  maxMessagesPerSecond: number;
}

export interface CreateOptions extends Partial<RoomRules> {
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

    onCreate(options: CreateOptions) {
      const { host, game = 'zjh', totalHands, baseStake, turnSeconds, rule235 } = options;
      const rules: RoomRules = { ...DEFAULT_RULES, ...gameRules(game, options) };
      const normalized235 = game === 'zjh' ? rule235 : false;
      this.code = deps.db.createRoom(this.roomId, host.id, {
        game,
        totalHands,
        baseStake,
        turnSeconds,
        rule235: normalized235,
        ...rules,
      });
      const clock: Clock = {
        now: Date.now,
        setTimeout: (fn, ms) => {
          const handle = setTimeout(() => this.guard(fn), ms);
          return { clear: () => clearTimeout(handle) };
        },
      };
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
          ? new HoldemTable({
              ...baseOptions,
              bigBlind: rules.bigBlind,
              buyInBB: rules.buyInBB,
              runTwice: rules.runTwice,
            })
          : game === 'ddz'
            ? new DdzTable({
                ...baseOptions,
                ddzMode: rules.ddzMode,
                ddzDouble: rules.ddzDouble,
                ddzShow: rules.ddzShow,
                ddzCap: rules.ddzCap,
              })
            : game === 'pdk'
              ? new PdkTable(baseOptions)
              : game === 'nn'
                ? new NnTable({ ...baseOptions, nnMode: rules.nnMode, nnBanker: rules.nnBanker, nnFirst: rules.nnFirst })
                : new Table({
                  ...baseOptions,
                  rule235: normalized235,
                  maxLevel: rules.maxLevel,
                  maxRound: rules.maxRound,
                });
      syncState(this.state, this.table.publicState());

      const commands =
        game === 'holdem'
          ? HOLDEM_COMMANDS
          : game === 'ddz'
            ? DDZ_COMMANDS
            : game === 'pdk'
              ? PDK_COMMANDS
              : game === 'nn'
                ? NN_COMMANDS
                : ZJH_COMMANDS;
      for (const [type, shape] of Object.entries(commands)) {
        this.onMessage(type, (client, payload) => {
          if (this.clientOf(client.auth.id) !== client) return;
          const parsed = shape.safeParse(payload ?? {});
          if (!parsed.success) {
            const [field, choiceError] = CHOICE_ERRORS[game === 'nn' ? `nn:${type}` : type] ?? [];
            const code = field && parsed.error.issues.some((issue) => issue.path[0] === field)
              ? choiceError
              : 'INVALID_ACTION';
            return client.send('error', { code });
          }
          this.guard(() => {
            try {
              this.table.handle(client.auth.id, { type, ...(parsed.data as object) });
            } catch (error) {
              if (!(error instanceof GameError)) throw error;
              client.send('error', { code: error.code });
            }
          });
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
        this.fail(error);
        throw error;
      }
      previous?.leave(REPLACED);
    }

    onLeave(client: Client) {
      const id = client.auth?.id;
      if (id && !this.clients.some((c) => c !== client && c.auth?.id === id)) {
        this.guard(() => this.table.leave(id));
      }
    }

    onDispose() {
      this.table?.close();
    }

    /** An uncaught error would shut down the process and every other room with it. */
    private guard(fn: () => void) {
      try {
        fn();
      } catch (error) {
        this.fail(error);
      }
    }

    private fail(error: unknown) {
      console.error(`room ${this.roomId} closed after an error:`, error);
      try {
        this.table.close();
      } catch (closeError) {
        console.error(`room ${this.roomId} did not close cleanly:`, closeError);
        void this.disconnect();
      }
    }

    private clientOf(playerId: string) {
      // The newest connection wins while an older one is still closing.
      return this.clients.findLast((c) => c.auth?.id === playerId);
    }
  };
}
