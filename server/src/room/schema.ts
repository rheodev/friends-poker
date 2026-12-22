import { schema, t } from '@colyseus/schema';
import type { PublicState } from '@fgf/core';

export const PlayerSchema = schema(
  {
    playerId: t.string(),
    seat: t.int8(),
    nickname: t.string(),
    avatar: t.uint8(),
    online: t.boolean(),
    ready: t.boolean(),
    looked: t.boolean(),
    status: t.string(),
    bet: t.int32(),
    score: t.int32(),
    stack: t.int32(),
    streetBet: t.int32(),
    acted: t.boolean(),
  },
  'Player',
);

export const RoomState = schema(
  {
    code: t.string(),
    game: t.string(),
    phase: t.string(),
    hostSeat: t.int8(),
    handNo: t.uint8(),
    totalHands: t.uint8(),
    baseStake: t.uint8(),
    turnSeconds: t.uint8(),
    rule235: t.boolean(),
    dealerSeat: t.int8(),
    turnSeat: t.int8(),
    turnSeq: t.uint32(),
    deadline: t.number(),
    serverTime: t.number(),
    round: t.uint8(),
    level: t.uint8(),
    pot: t.int32(),
    board: t.array('uint8'),
    currentBet: t.int32(),
    minRaise: t.int32(),
    players: t.map(PlayerSchema),
  },
  'RoomState',
);

/** Copies the whitelisted public fields; the schema has no place for cards. */
export function syncState(target: InstanceType<typeof RoomState>, source: PublicState) {
  const { players, board, ...fields } = source;
  Object.assign(target, fields);
  if (
    target.board.length !== board.length ||
    board.some((code, i) => target.board[i] !== code)
  ) {
    target.board.splice(0, target.board.length, ...board);
  }
  const seats = new Set(players.map((p) => String(p.seat)));
  for (const key of [...target.players.keys()]) {
    if (!seats.has(key)) target.players.delete(key);
  }
  for (const player of players) {
    const key = String(player.seat);
    let entry = target.players.get(key);
    if (!entry) {
      entry = new PlayerSchema();
      target.players.set(key, entry);
    }
    Object.assign(entry, player);
  }
}
