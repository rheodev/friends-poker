// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
export type Suit = 0 | 1 | 2 | 3;
export type Rank = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;
export type Card = { suit: Suit; rank: Rank };
export type HandCards = [Card, Card, Card];

export const MAX_SEATS = 6;
export const ANTE = 1;
export const LEVELS = [1, 2, 4, 8];
export const MAX_ROUND = 20;

export type Action =
  | { type: 'look' }
  | { type: 'call' }
  | { type: 'raise'; level: number }
  | { type: 'compare'; targetSeat: number }
  | { type: 'fold' };

export type Phase = 'WAITING' | 'DEALING' | 'BETTING' | 'COMPARING' | 'SETTLING' | 'ENDED';
export type PlayerStatus = 'spectating' | 'active' | 'folded' | 'lost';

export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'NOT_HOST'
  | 'NOT_READY'
  | 'NOT_YOUR_TURN'
  | 'STALE_ACTION'
  | 'INVALID_LEVEL'
  | 'INVALID_TARGET'
  | 'COMPARE_TOO_EARLY'
  | 'INVALID_ACTION'
  | 'RATE_LIMITED';

export class GameError extends Error {
  code: ErrorCode;
  constructor(code: ErrorCode) {
    super(code);
    this.code = code;
  }
}

export interface PublicPlayer {
  playerId: string;
  seat: number;
  nickname: string;
  avatar: number;
  online: boolean;
  ready: boolean;
  looked: boolean;
  status: PlayerStatus;
  bet: number;
  score: number;
}

export interface PublicState {
  code: string;
  phase: Phase;
  hostSeat: number;
  handNo: number;
  totalHands: number;
  rule235: boolean;
  dealerSeat: number;
  turnSeat: number;
  turnSeq: number;
  deadline: number;
  serverTime: number;
  round: number;
  level: number;
  pot: number;
  players: PublicPlayer[];
}

export interface SettleMessage {
  winners: number[];
  pot: number;
  deltas: { seat: number; delta: number }[];
  hands: { seat: number; cards: HandCards }[];
}

export interface RankEntry {
  playerId: string;
  nickname: string;
  avatar: number;
  score: number;
}
