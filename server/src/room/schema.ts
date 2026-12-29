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
    cardCount: t.uint8(),
    bid: t.int8(),
    robAct: t.int8(),
    passed: t.boolean(),
    lastPlayed: t.array('uint8'),
    trustee: t.boolean(),
    double: t.int8(),
    open: t.array('uint8'),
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
    maxLevel: t.uint8(),
    maxRound: t.uint8(),
    bigBlind: t.uint16(),
    buyIn: t.int32(),
    runTwice: t.boolean(),
    ddzMode: t.string(),
    robCount: t.uint8(),
    dealerSeat: t.int8(),
    turnSeat: t.int8(),
    turnSeq: t.uint32(),
    deadline: t.number(),
    serverTime: t.number(),
    round: t.uint8(),
    level: t.uint8(),
    pot: t.int32(),
    board: t.array('uint8'),
    board2: t.array('uint8'),
    currentBet: t.int32(),
    minRaise: t.int32(),
    lastPlay: t.array('uint8'),
    lastPlaySeat: t.int8(),
    landlordSeat: t.int8(),
    bid: t.uint8(),
    multiplier: t.uint32(),
    players: t.map(PlayerSchema),
    ddzDouble: t.boolean(),
    ddzShow: t.boolean(),
    ddzCap: t.uint16(),
    nnMode: t.string(),
    nnBanker: t.string(),
    nnFirst: t.string(),
    nnStreak: t.uint16(),
    nnNextSeat: t.int8(),
  },
  'RoomState',
);

function syncUint8Array(
  target: { length: number; [index: number]: number; splice: (start: number, deleteCount: number, ...items: number[]) => unknown },
  source: number[],
) {
  if (
    target.length !== source.length ||
    source.some((code, i) => target[i] !== code)
  ) {
    target.splice(0, target.length, ...source);
  }
}

/** Copies the whitelisted public fields; private cards are sent separately. */
export function syncState(target: InstanceType<typeof RoomState>, source: PublicState) {
  const { players, board, board2, lastPlay, ...fields } = source;
  Object.assign(target, fields);
  syncUint8Array(target.board, board);
  syncUint8Array(target.board2, board2);
  syncUint8Array(target.lastPlay, lastPlay);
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
    const { lastPlayed, open, ...playerFields } = player;
    Object.assign(entry, playerFields);
    syncUint8Array(entry.lastPlayed, lastPlayed);
    syncUint8Array(entry.open, open);
  }
}
