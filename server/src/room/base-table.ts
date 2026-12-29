import {
  GameError,
  MAX_SEATS,
  nextSeat,
  type Card,
  type GameType,
  type LobbyCommand,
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
  emojiCooldown: number;
  /** Pause between end of betting street and dealing next community cards (Hold'em). */
  street?: number;
  /** Pause between community streets during all-in runout (Hold'em). */
  runout?: number;
  /** Delay between automatic actions while a climbing-game player is in trustee mode. */
  trustee?: number;
  /** Pause after revealing the 3 kitty cards in Dou Dizhu. */
  kittyReveal?: number;
  /** Pause before redealing after all three players pass bidding in Dou Dizhu. */
  redeal?: number;
  /** Shared countdown for the Dou Dizhu doubling choices. */
  doubling?: number;
  /** Turn limit for a climbing-game player who holds nothing that beats the last play. */
  noBeat?: number;
  show?: number;
  nnDeal?: number;
  nnBanker?: number;
}

export const DEFAULT_TIMINGS: Timings = {
  turn: 20_000,
  deal: 120,
  compare: 2_500,
  settle: 8_000,
  reconnect: 60_000,
  idleClose: 600_000,
  emojiCooldown: 2_000,
  street: 1_000,
  runout: 1_800,
  trustee: 1_500,
  kittyReveal: 1_200,
  redeal: 1_200,
  doubling: 5_000,
  noBeat: 5_000,
  show: 1_500,
};

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): { clear(): void };
}

export interface TableHost {
  send(playerId: string, type: string, payload: unknown): void;
  disconnect?(playerId: string): void;
  broadcast(type: string, payload: unknown): void;
  /** Public state may have changed. */
  changed(): void;
  saveHand(hand: HandRecord): void;
  /** The room is over; its code becomes free. */
  ended(): void;
  close(): void;
}

export type { LobbyCommand };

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
  lastSent: Partial<Record<'emoji' | 'chat' | 'gift', number>>;
  grace?: { clear(): void };
}

export interface BaseTableOptions {
  code: string;
  host: { playerId: string; nickname: string; avatar: number };
  totalHands: number;
  baseStake?: number;
  turnSeconds?: number;
  timings: Timings;
  clock: Clock;
  randomInt: RandomInt;
  io: TableHost;
}

export interface GamePublicFields {
  game: GameType;
  rule235: boolean;
  maxLevel?: number;
  maxRound?: number;
  bigBlind?: number;
  buyIn?: number;
  runTwice?: boolean;
  ddzMode?: string;
  ddzDouble?: boolean;
  ddzShow?: boolean;
  ddzCap?: number;
  nnMode?: string;
  nnBanker?: string;
  nnFirst?: string;
  nnStreak?: number;
  nnNextSeat?: number;
  robCount?: number;
  turnSeat: number;
  round: number;
  level: number;
  pot: number;
  board: number[];
  board2?: number[];
  currentBet: number;
  minRaise: number;
  lastPlay?: number[];
  lastPlaySeat?: number;
  landlordSeat?: number;
  bid?: number;
  multiplier?: number;
}

export interface PlayerPublicFields {
  looked: boolean;
  status: PlayerStatus;
  bet: number;
  stack: number;
  streetBet: number;
  acted: boolean;
  cardCount?: number;
  bid?: number;
  robAct?: number;
  double?: number;
  open?: number[];
  passed?: boolean;
  lastPlayed?: number[];
  trustee?: boolean;
}

export abstract class BaseTable<TPlayCommand extends { type: string }> {
  protected members = new Map<number, Member>();
  protected phase: Phase = 'WAITING';
  protected hostId: string;
  protected handNo = 0;
  private priorHands = 0;
  private readonly kicked = new Set<string>();
  /** Players whose seat was freed mid-match; their score still counts in the ranking. */
  private readonly departed = new Map<string, Member>();
  protected readonly baseStake: number;
  private readonly turnMs: number;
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
    this.baseStake = options.baseStake ?? 1;
    this.turnMs = options.turnSeconds === undefined ? options.timings.turn : options.turnSeconds * 1000;
    const host = this.seatMember(options.host, 0);
    this.startGrace(host);
    this.watchIdle();
  }

  join(player: { playerId: string; nickname: string; avatar: number }): void {
    if (this.kicked.has(player.playerId)) throw new GameError('UNAUTHORIZED');
    let member = this.find(player.playerId);
    if (!member) {
      if (this.phase === 'ENDED') throw new GameError('ROOM_NOT_FOUND');
      const seat = [...Array(this.maxSeats()).keys()].find((s) => !this.members.has(s));
      if (seat === undefined) throw new GameError('ROOM_FULL');
      member = this.seatMember(player, seat);
      const departed = this.departed.get(player.playerId);
      if (departed) {
        member.score = departed.score;
        member.played = true;
        this.departed.delete(player.playerId);
      }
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
    } else if (this.phase === 'SETTLING') {
      this.options.io.send(member.playerId, 'settle', this.settleMessage);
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
    this.onDisconnect(member);
    this.options.io.changed();
  }

  handle(playerId: string, command: LobbyCommand | TPlayCommand): void {
    const member = this.find(playerId);
    if (!member?.online || this.closed) throw new GameError('INVALID_ACTION');

    const lobby = command as LobbyCommand;
    switch (lobby.type) {
      case 'transferHost':
      case 'kick': {
        this.requireHost(member);
        const target = this.members.get(lobby.seat);
        if (!target || target === member) throw new GameError('INVALID_TARGET');
        if (lobby.type === 'transferHost') {
          if (!target.online) throw new GameError('INVALID_TARGET');
          this.hostId = target.playerId;
          member.ready = target.ready = false;
        } else {
          // A fixed-size table cannot go on without a substitute for an absent player.
          const substitute = this.handNo > 0;
          const allowed = substitute
            ? !target.online && this.minPlayers() === this.maxSeats()
            : !target.ready;
          if (this.phase !== 'WAITING' || !allowed) throw new GameError('INVALID_ACTION');
          target.grace?.clear();
          this.members.delete(target.seat);
          if (substitute) {
            if (target.played) this.departed.set(target.playerId, target);
            break;
          }
          this.kicked.add(target.playerId);
          this.options.io.send(target.playerId, 'kicked', {});
          this.options.io.disconnect?.(target.playerId);
        }
        break;
      }
      case 'rematch':
        this.requireHost(member);
        if (this.phase !== 'ENDED') throw new GameError('INVALID_ACTION');
        this.options.io.broadcast('rematch', {});
        this.priorHands += this.handNo;
        this.handNo = 0;
        this.dealerSeat = -1;
        this.endRequested = false;
        this.settleMessage = null;
        this.actions = [];
        this.phase = 'WAITING';
        this.departed.clear();
        this.resetMatch();
        for (const m of this.members.values()) {
          m.score = 0;
          m.ready = m.played = false;
          if (!m.online) this.startGrace(m);
        }
        break;
      case 'ready':
        if (this.phase !== 'WAITING' || this.handNo > 0) throw new GameError('INVALID_ACTION');
        member.ready = lobby.value;
        break;
      case 'start': {
        this.requireHost(member);
        if (this.phase !== 'WAITING' || this.handNo > 0) throw new GameError('INVALID_ACTION');
        const online = this.online();
        if (online.length < this.minPlayers() || online.some((m) => m !== member && !m.ready)) {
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
      case 'chat':
      case 'gift':
      case 'emoji': {
        const { type, id } = lobby;
        const max = type === 'gift' ? 2 : type === 'chat' ? 5 : 31;
        if (!Number.isInteger(id) || id < 0 || id > max) throw new GameError('INVALID_ACTION');
        if (lobby.type === 'gift' &&
            (lobby.targetSeat === member.seat || !this.members.get(lobby.targetSeat)?.online)) {
          throw new GameError('INVALID_TARGET');
        }
        const now = this.options.clock.now();
        if (now - (member.lastSent[type] ?? -Infinity) < this.options.timings.emojiCooldown) {
          throw new GameError('RATE_LIMITED');
        }
        member.lastSent[type] = now;
        this.options.io.broadcast(type, {
          seat: member.seat, id,
          ...(lobby.type === 'gift' && { targetSeat: lobby.targetSeat }),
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
    const turning = this.isTurnPhase();
    return {
      code: this.options.code,
      game: game.game,
      phase: this.phase,
      hostSeat: this.find(this.hostId)?.seat ?? -1,
      handNo: this.handNo,
      totalHands: this.options.totalHands,
      baseStake: this.baseStake,
      turnSeconds: this.turnMs / 1000,
      rule235: game.rule235,
      maxLevel: game.maxLevel ?? 0,
      maxRound: game.maxRound ?? 0,
      bigBlind: game.bigBlind ?? 0,
      buyIn: game.buyIn ?? 0,
      runTwice: game.runTwice ?? false,
      ddzMode: game.ddzMode ?? '',
      ddzDouble: game.ddzDouble ?? false,
      ddzShow: game.ddzShow ?? false,
      ddzCap: game.ddzCap ?? 0,
      nnMode: game.nnMode ?? '',
      nnBanker: game.nnBanker ?? '',
      nnFirst: game.nnFirst ?? '',
      nnStreak: game.nnStreak ?? 0,
      nnNextSeat: game.nnNextSeat ?? -1,
      robCount: game.robCount ?? 0,
      dealerSeat: this.dealerSeat,
      turnSeat: turning ? game.turnSeat : -1,
      turnSeq: this.turnSeq,
      deadline: turning || this.hasSharedDeadline() || this.phase === 'SETTLING' ? this.deadline : 0,
      serverTime: this.options.clock.now(),
      round: game.round,
      level: game.level,
      pot: game.pot,
      board: game.board,
      board2: game.board2 ?? [],
      currentBet: game.currentBet,
      minRaise: game.minRaise,
      lastPlay: game.lastPlay ?? [],
      lastPlaySeat: game.lastPlaySeat ?? -1,
      landlordSeat: game.landlordSeat ?? -1,
      bid: game.bid ?? 0,
      multiplier: game.multiplier ?? 0,
      players: [...this.members.values()].map((m) => {
        const extra = this.playerPublicFields(m);
        return {
          playerId: m.playerId,
          seat: m.seat,
          nickname: m.nickname,
          avatar: m.avatar,
          online: m.online,
          ready: m.ready,
          score: m.score,
          looked: extra.looked,
          status: extra.status,
          bet: extra.bet,
          stack: extra.stack,
          streetBet: extra.streetBet,
          acted: extra.acted,
          cardCount: extra.cardCount ?? 0,
          bid: extra.bid ?? -1,
          robAct: extra.robAct ?? -1,
          double: extra.double ?? 0,
          open: extra.open ?? [],
          passed: extra.passed ?? false,
          lastPlayed: extra.lastPlayed ?? [],
          trustee: extra.trustee ?? false,
        };
      }),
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

  protected minPlayers(): number { return 2; }
  protected maxSeats(): number { return MAX_SEATS; }
  protected isTurnPhase(): boolean { return this.phase === 'BETTING'; }
  /** Phases where everyone acts at once against `deadline`. */
  protected hasSharedDeadline(): boolean { return this.phase === 'DOUBLING'; }

  protected onSeatCreated(_member: Member): void {}
  protected onDisconnect(_member: Member): void {}
  protected onSettled(_message: SettleMessage, _savedOk: boolean): void {}

  protected abstract pickDealer(seats: number[]): number;
  protected abstract beginHand(seats: number[]): void;
  protected abstract play(member: Member, command: TPlayCommand): void;
  protected abstract onExpire(member: Member): void;
  protected abstract onReconnect(member: Member): void;
  protected abstract onTimeout(): void;
  protected abstract hasActiveHandSeat(seat: number): boolean;
  protected abstract clearHand(): void;
  protected abstract resetMatch(): void;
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
      lastSent: {},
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
    if (seats.length < this.minPlayers()) {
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
    // Bets and stacks are chips; only scored and persisted deltas are points.
    let deltas = Object.fromEntries(params.seats.map((s) => [s, params.deltas[s] * this.baseStake]));
    let savedOk = true;
    try {
      this.options.io.saveHand({
        // The same database room spans rematches; hand numbers must stay unique.
        handNo: this.priorHands + this.handNo,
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

  protected startTurn(limit = this.turnMs) {
    this.timer?.clear();
    const ms = Math.min(this.turnMs, limit);
    this.deadline = this.options.clock.now() + ms;
    this.timer = this.options.clock.setTimeout(() => {
      this.onTimeout();
      this.options.io.changed();
    }, ms);
  }

  protected settle(savedOk = true) {
    const message = this.settleMessage!;
    this.timer?.clear();
    this.phase = 'SETTLING';
    this.deadline = this.options.clock.now() + this.options.timings.settle;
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
    const all = [...this.members.values(), ...this.departed.values()];
    const played = all.filter((m) => m.played);
    return (played.length ? played : all)
      .sort((a, b) => b.score - a.score || a.seat - b.seat)
      .map(({ playerId, nickname, avatar, score }) => ({ playerId, nickname, avatar, score }));
  }

  protected end() {
    this.timer?.clear();
    this.phase = 'ENDED';
    this.clearHand();
    this.options.io.changed();
    this.options.io.broadcast('finalResult', { ranking: this.ranking() });
  }
}
