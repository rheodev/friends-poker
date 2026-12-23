// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
export type Suit = 0 | 1 | 2 | 3;
export type Rank = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16;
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

export type GameType = 'zjh' | 'holdem' | 'ddz' | 'pdk';

export function isGameType(value: unknown): value is GameType {
  return value === 'zjh' || value === 'holdem' || value === 'ddz' || value === 'pdk';
}

export type LobbyCommand =
  | { type: 'ready'; value: boolean }
  | { type: 'start' | 'end' | 'rematch' }
  | { type: 'transferHost' | 'kick'; seat: number }
  | { type: 'emoji' | 'chat'; id: number }
  | { type: 'gift'; id: number; targetSeat: number };

export type Phase =
  | 'WAITING'
  | 'DEALING'
  | 'BIDDING'
  | 'PLAYING'
  | 'BETTING'
  | 'COMPARING'
  | 'SETTLING'
  | 'ENDED';
export type PlayerStatus = 'spectating' | 'active' | 'folded' | 'lost' | 'allin';

export function encodeCard(card: Card): number {
  if (card.rank === 15) return 52;
  if (card.rank === 16) return 53;
  return card.suit * 13 + card.rank - 2;
}

export function decodeCard(code: number): Card {
  if (code === 52) return { suit: 0, rank: 15 };
  if (code === 53) return { suit: 1, rank: 16 };
  return { suit: Math.floor(code / 13) as Suit, rank: ((code % 13) + 2) as Rank };
}

export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'NOT_HOST'
  | 'NOT_READY'
  | 'NOT_YOUR_TURN'
  | 'STALE_ACTION'
  | 'INVALID_LEVEL'
  | 'INVALID_AMOUNT'
  | 'INVALID_TARGET'
  | 'INVALID_PLAY'
  | 'MUST_PLAY'
  | 'INVALID_BID'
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
  stack: number;
  streetBet: number;
  acted: boolean;
  cardCount: number;
  bid: number;
  passed: boolean;
  lastPlayed: number[];
  trustee: boolean;
}

export interface PublicState {
  code: string;
  game: GameType;
  phase: Phase;
  hostSeat: number;
  handNo: number;
  totalHands: number;
  baseStake: number;
  turnSeconds: number;
  rule235: boolean;
  dealerSeat: number;
  turnSeat: number;
  turnSeq: number;
  deadline: number;
  serverTime: number;
  round: number;
  level: number;
  pot: number;
  board: number[];
  currentBet: number;
  minRaise: number;
  lastPlay: number[];
  lastPlaySeat: number;
  landlordSeat: number;
  bid: number;
  multiplier: number;
  players: PublicPlayer[];
}

export interface SettleMeta {
  landlordSeat?: number;
  bid?: number;
  multiplier?: number;
  spring?: 'spring' | 'anti-spring';
  bombCount?: number;
  fullShutSeats?: number[];
}

export interface SettleMessage {
  winners: number[];
  pot: number;
  pots?: { amount: number; winners: number[] }[];
  deltas: { seat: number; delta: number }[];
  hands: { seat: number; cards: Card[] }[];
  meta?: SettleMeta;
}

export interface RankEntry {
  playerId: string;
  nickname: string;
  avatar: number;
  score: number;
}
