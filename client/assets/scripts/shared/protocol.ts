// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.
import type { NnType } from './nn-evaluate';

export type Suit = 0 | 1 | 2 | 3;
export type Rank = 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16;
export type Card = { suit: Suit; rank: Rank };
export type HandCards = [Card, Card, Card];

export const MAX_SEATS = 6;
export const ANTE = 1;
export const LEVELS = [1, 2, 4, 8];
export const MAX_ROUND = 20;

export function zjhLevels(maxLevel: number): number[] {
  const levels = [LEVELS[0]];
  while (levels[levels.length - 1] < maxLevel) levels.push(levels[levels.length - 1] * 2);
  return levels;
}

export type Action =
  | { type: 'look' }
  | { type: 'call' }
  | { type: 'raise'; level: number }
  | { type: 'compare'; targetSeat: number }
  | { type: 'fold' };

export type GameType = 'zjh' | 'holdem' | 'ddz' | 'pdk' | 'nn';

export function isGameType(value: unknown): value is GameType {
  return value === 'zjh' || value === 'holdem' || value === 'ddz' || value === 'pdk' || value === 'nn';
}

export type DdzMode = 'score' | 'rob';
export type NnMode = 'classic' | 'crazy';
export type DdzDouble = 1 | 2 | 4;

export interface RoomRules {
  maxLevel: 8 | 16 | 32;
  maxRound: 10 | 20 | 30;
  bigBlind: 2 | 4 | 10;
  buyInBB: 50 | 100 | 200;
  runTwice: boolean;
  ddzMode: DdzMode;
  ddzDouble: boolean;
  ddzShow: boolean;
  /** 0 means no limit. */
  ddzCap: 64 | 256 | 0;
  nnMode: NnMode;
  nnBanker: 'rob' | 'fixed';
  nnFirst: 'random' | 'host';
}

export const DEFAULT_RULES: RoomRules = {
  maxLevel: 8,
  maxRound: 20,
  bigBlind: 2,
  buyInBB: 100,
  runTwice: false,
  ddzMode: 'score',
  ddzDouble: false,
  ddzShow: false,
  ddzCap: 64,
  nnMode: 'classic',
  nnBanker: 'rob',
  nnFirst: 'random',
};

export const GAME_RULES: Record<GameType, (keyof RoomRules)[]> = {
  zjh: ['maxLevel', 'maxRound'],
  holdem: ['bigBlind', 'buyInBB', 'runTwice'],
  ddz: ['ddzMode', 'ddzDouble', 'ddzShow', 'ddzCap'],
  pdk: [],
  nn: ['nnMode', 'nnBanker', 'nnFirst'],
};

/** The rules that apply to `game`; anything another game owns is dropped. */
export function gameRules(game: GameType, source: Partial<RoomRules>): Partial<RoomRules> {
  return Object.fromEntries(GAME_RULES[game].map((key) => [key, source[key]]));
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
  | 'BANKER'
  | 'DOUBLING'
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
  | 'INVALID_DOUBLE'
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
  /** Rob mode: -1 not yet asked, 0 passed, 1 called, 2 robbed, 3 declined to rob. */
  robAct: number;
  double: number;
  open: number[];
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
  maxLevel: number;
  maxRound: number;
  bigBlind: number;
  buyIn: number;
  runTwice: boolean;
  ddzMode: string;
  ddzDouble: boolean;
  ddzShow: boolean;
  ddzCap: number;
  nnMode: string;
  nnBanker: string;
  nnFirst: string;
  nnStreak: number;
  nnNextSeat: number;
  robCount: number;
  dealerSeat: number;
  turnSeat: number;
  turnSeq: number;
  deadline: number;
  serverTime: number;
  round: number;
  level: number;
  pot: number;
  board: number[];
  /** The second board when the hand is run twice, otherwise empty. */
  board2: number[];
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
  robCount?: number;
  multipliers?: Record<number, number>;
  doubles?: Record<number, number>;
  shown?: boolean;
  fullShutSeats?: number[];
  banker?: number;
  robMultiplier?: number;
  bets?: Record<number, number>;
  /** Niu-niu hand type and payout multiplier per seat. */
  hands?: Record<number, { type: NnType; niu: number; multiplier: number }>;
}

export interface SettleRun {
  board: Card[];
  pots: { amount: number; winners: number[] }[];
}

export interface SettleMessage {
  saveFailed?: boolean;
  winners: number[];
  pot: number;
  pots?: { amount: number; winners: number[] }[];
  runs?: SettleRun[];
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
