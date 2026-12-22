import {
  GameError,
  MAX_SEATS,
  nextSeat,
  type Card,
  type GameType,
  type Phase,
  type PlayerStatus,
  type PublicState,
  type RandomInt,
  type RankEntry,
  type SettleMessage,
} from '@fgf/core';
import type { HandRecord } from '../db/index';

export interface Timings {
  turn: number;
  /** Per dealt card. */
  deal: number;
  compare: number;
  settle: number;
  reconnect: number;
  idleClose: number;
  /** How long a finished room stays open to show the ranking. */
  linger: number;
  emojiCooldown: number;
  /** Pause between end of betting street and dealing next community cards (Hold'em). */
  street?: number;
  /** Pause between community streets during all-in runout (Hold'em). */
  runout?: number;
}

export const DEFAULT_TIMINGS: Timings = {
  turn: 20_000,
  deal: 120,
  compare: 2_500,
  settle: 8_000,
  reconnect: 60_000,
  idleClose: 600_000,
  linger: 60_000,
  emojiCooldown: 2_000,
  street: 1_000,
  runout: 1_800,
};

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): { clear(): void };
}

export interface TableHost {
  send(playerId: string, type: string, payload: unknown): void;
  broadcast(type: string, payload: unknown): void;
  /** Public state may have changed. */
  changed(): void;
  saveHand(hand: HandRecord): void;
  /** The room is over; its code becomes free. */
  ended(): void;
  close(): void;
}

export type LobbyCommand =
  | { type: 'ready'; value: boolean }
  | { type: 'start' }
  | { type: 'end' }
  | { type: 'emoji'; id: number };

export interface Member {
  playerId: string;
  nickname: string;
  avatar: number;
  seat: number;
  online: boolean;
  ready: boolean;
  score: number;
  /** A member with a score record keeps the seat until the room ends. */
  played: boolean;
  /** Offline for longer than the reconnect window. */
  expired: boolean;
  lastEmoji: number;
  grace?: { clear(): void };
}

export interface BaseTableOptions {
  code: string;
  host: { playerId: string; nickname: string; avatar: number };
  totalHands: number;
  timings: Timings;
  clock: Clock;
  randomInt: RandomInt;
  io: TableHost;
}

export interface GamePublicFields {
  game: GameType;
  rule235: boolean;
  turnSeat: number;
  round: number;
  level: number;
  pot: number;
  board: number[];
  currentBet: number;
  minRaise: number;
}

export interface PlayerPublicFields {
  looked: boolean;
  status: PlayerStatus;
  bet: number;
  stack: number;
  streetBet: number;
  acted: boolean;
}

export abstract class BaseTable<TPlayCommand extends { type: string }> {
  protected members = new Map<number, Member>();
  protected phase: Phase = 'WAITING';
  protected hostId: string;
  protected handNo = 0;
  protected saved = true;
  protected settleMessage: SettleMessage | null = null;
  protected actions: unknown[] = [];
  protected dealerSeat = -1;
  protected turnSeq = 0;
  protected deadline = 0;
  protected endRequested = false;
  protected closed = false;
  protected timer?: { clear(): void };
  protected idle?: { clear(): void };

  constructor(protected readonly options: BaseTableOptions) {
    this.hostId = options.host.playerId;
    const host = this.seatMember(options.host, 0);
    this.startGrace(host);
    this.watchIdle();
  }

  join(player: { playerId: string; nickname: string; avatar: number }): void {
    let member = this.find(player.playerId);
    if (!member) {
      const seat = [...Array(MAX_SEATS).keys()].find((s) => !this.members.has(s));
      if (seat === undefined) throw new GameError('ROOM_FULL');
      member = this.seatMember(player, seat);
      this.onSeatCreated(member);
    }
    member.grace?.clear();
    member.online = true;
    member.expired = false;
    this.idle?.clear();
    this.idle = undefined;
    this.reassignHost();

    this.onReconnect(member);
    if (this.phase === 'ENDED') {
      this.options.io.send(member.playerId, 'finalResult', { ranking: this.ranking() });
    } else if (this.phase === 'WAITING' && this.handNo > 0) {
      this.startHand();
    }
    this.options.io.changed();
  }

  leave(playerId: string): void {
    const member = this.find(playerId);
    if (!member || !member.online || this.closed) return;
    member.online = false;
    member.ready = false;
    this.startGrace(member);
    this.watchIdle();
    this.options.io.changed();
  }

  handle(playerId: string, command: LobbyCommand | TPlayCommand): void {
    const member = this.find(playerId);
    if (!member) throw new GameError('INVALID_ACTION');

    switch (command.type) {
      case 'ready':
        if (this.phase !== 'WAITING' || this.handNo > 0) throw new GameError('INVALID_ACTION');
        member.ready = (command as Extract<LobbyCommand, { type: 'ready' }>).value;
        break;
      case 'start': {
        this.requireHost(member);
        if (this.phase !== 'WAITING' || this.handNo > 0) throw new GameError('INVALID_ACTION');
        const online = this.online();
        if (online.length < 2 || online.some((m) => m !== member && !m.ready)) {
          throw new GameError('NOT_READY');
        }
        this.startHand();
        break;
      }
      case 'end':
        this.requireHost(member);
        if (this.phase === 'ENDED') throw new GameError('INVALID_ACTION');
        this.endRequested = true;
        if (this.phase === 'WAITING') this.end();
        break;
      case 'emoji': {
        const now = this.options.clock.now();
        if (now - member.lastEmoji < this.options.timings.emojiCooldown) {
          throw new GameError('RATE_LIMITED');
        }
        member.lastEmoji = now;
        this.options.io.broadcast('emoji', {
          seat: member.seat,
          id: (command as Extract<LobbyCommand, { type: 'emoji' }>).id,
        });
        return;
      }
      default:
        this.play(member, command as TPlayCommand);
        return;
    }
    this.options.io.changed();
  }

  publicState(): PublicState {
    const game = this.gamePublicFields();
    return {
      code: this.options.code,
      game: game.game,
      phase: this.phase,
      hostSeat: this.find(this.hostId)?.seat ?? -1,
      handNo: this.handNo,
      totalHands: this.options.totalHands,
      rule235: game.rule235,
      dealerSeat: this.dealerSeat,
      turnSeat: this.phase === 'BETTING' ? game.turnSeat : -1,
      turnSeq: this.turnSeq,
      deadline: this.phase === 'BETTING' ? this.deadline : 0,
      serverTime: this.options.clock.now(),
      round: game.round,
      level: game.level,
      pot: game.pot,
      board: game.board,
      currentBet: game.currentBet,
      minRaise: game.minRaise,
      players: [...this.members.values()].map((m) => ({
        playerId: m.playerId,
        seat: m.seat,
        nickname: m.nickname,
        avatar: m.avatar,
        online: m.online,
        ready: m.ready,
        score: m.score,
        ...this.playerPublicFields(m),
      })),
    };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.timer?.clear();
    this.idle?.clear();
    for (const m of this.members.values()) m.grace?.clear();
    this.options.io.ended();
    this.options.io.close();
  }

  protected onSeatCreated(_member: Member): void {}
  protected onSettled(_message: SettleMessage, _savedOk: boolean): void {}

  protected abstract pickDealer(seats: number[]): number;
  protected abstract beginHand(seats: number[]): void;
  protected abstract play(member: Member, command: TPlayCommand): void;
  protected abstract onExpire(member: Member): void;
  protected abstract onReconnect(member: Member): void;
  protected abstract onTimeout(): void;
  protected abstract hasActiveHandSeat(seat: number): boolean;
  protected abstract clearHand(): void;
  protected abstract gamePublicFields(): GamePublicFields;
  protected abstract playerPublicFields(member: Member): PlayerPublicFields;

  protected seatMember(
    player: { playerId: string; nickname: string; avatar: number },
    seat: number,
  ): Member {
    const member: Member = {
      playerId: player.playerId,
      nickname: player.nickname,
      avatar: player.avatar,
      seat,
      online: false,
      ready: false,
      score: 0,
      played: false,
      expired: false,
      lastEmoji: -Infinity,
    };
    this.members.set(seat, member);
    return member;
  }

  protected find(playerId: string) {
    return [...this.members.values()].find((m) => m.playerId === playerId);
  }

  protected online() {
    return [...this.members.values()].filter((m) => m.online);
  }

  protected requireHost(member: Member) {
    if (member.playerId !== this.hostId) throw new GameError('NOT_HOST');
  }

  protected startGrace(member: Member) {
    member.grace?.clear();
    member.grace = this.options.clock.setTimeout(
      () => this.expire(member),
      this.options.timings.reconnect,
    );
  }

  protected watchIdle() {
    if (this.online().length || this.idle) return;
    this.idle = this.options.clock.setTimeout(() => this.close(), this.options.timings.idleClose);
  }

  protected expire(member: Member) {
    member.expired = true;
    this.onExpire(member);
    this.releaseSeats();
    this.reassignHost();
    this.options.io.changed();
  }

  protected releaseSeats() {
    for (const m of [...this.members.values()]) {
      // Cleared by the next deal; until settlement a participant has no score record yet.
      if (m.expired && !m.played && !this.hasActiveHandSeat(m.seat)) this.members.delete(m.seat);
    }
  }

  protected reassignHost() {
    const host = this.find(this.hostId);
    if (host && !host.expired) return;
    const seats = this.online().map((m) => m.seat);
    if (seats.length) this.hostId = this.members.get(nextSeat(seats, host?.seat ?? -1))!.playerId;
  }

  protected startHand() {
    this.timer?.clear();
    this.clearHand();
    this.settleMessage = null;
    const seats = this.online().map((m) => m.seat);
    if (seats.length < 2) {
      this.phase = 'WAITING';
      this.options.io.changed();
      return;
    }

    this.dealerSeat = this.pickDealer(seats);
    for (const m of this.members.values()) m.ready = false;
    this.handNo++;
    this.saved = false;
    this.actions = [];
    this.beginHand(seats);
    this.options.io.changed();
  }

  protected saveHandResult(params: {
    dealerSeat: number;
    pot: number;
    cards: { seat: number; cards: Card[] }[];
    seats: number[];
    deltas: Record<number, number>;
  }): { savedOk: boolean; deltas: Record<number, number> } {
    let deltas = params.deltas;
    let savedOk = true;
    try {
      this.options.io.saveHand({
        handNo: this.handNo,
        dealerSeat: params.dealerSeat,
        pot: params.pot,
        cards: params.cards,
        actions: this.actions,
        scores: params.seats.map((seat) => ({
          playerId: this.members.get(seat)!.playerId,
          seat,
          delta: deltas[seat],
        })),
      });
    } catch (error) {
      console.error('hand not saved, scores unchanged:', (error as Error).message);
      deltas = Object.fromEntries(params.seats.map((seat) => [seat, 0]));
      savedOk = false;
    }
    return { savedOk, deltas };
  }

  protected startTurn() {
    this.timer?.clear();
    this.deadline = this.options.clock.now() + this.options.timings.turn;
    this.timer = this.options.clock.setTimeout(() => {
      this.onTimeout();
      this.options.io.changed();
    }, this.options.timings.turn);
  }

  protected settle(savedOk = true) {
    const message = this.settleMessage!;
    this.timer?.clear();
    this.phase = 'SETTLING';
    for (const { seat, delta } of message.deltas) {
      const member = this.members.get(seat)!;
      member.score += delta;
      member.played = true;
    }
    this.onSettled(message, savedOk);
    this.options.io.changed();
    this.options.io.broadcast('settle', message);
    this.timer = this.options.clock.setTimeout(() => {
      if (this.endRequested || this.handNo >= this.options.totalHands) this.end();
      else this.startHand();
    }, this.options.timings.settle);
  }

  protected ranking(): RankEntry[] {
    const all = [...this.members.values()];
    const played = all.filter((m) => m.played);
    return (played.length ? played : all)
      .sort((a, b) => b.score - a.score || a.seat - b.seat)
      .map(({ playerId, nickname, avatar, score }) => ({ playerId, nickname, avatar, score }));
  }

  protected end() {
    this.timer?.clear();
    this.phase = 'ENDED';
    this.clearHand();
    this.options.io.ended();
    this.options.io.changed();
    this.options.io.broadcast('finalResult', { ranking: this.ranking() });
    this.timer = this.options.clock.setTimeout(() => this.close(), this.options.timings.linger);
  }
}
