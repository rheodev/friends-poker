import {
  applyAction,
  createHand,
  forfeit,
  GameError,
  MAX_SEATS,
  nextSeat,
  shuffle,
  type Action,
  type Applied,
  type HandEvent,
  type HandState,
  type Phase,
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

export type Command =
  | { type: 'ready'; value: boolean }
  | { type: 'start' }
  | { type: 'end' }
  | { type: 'look' }
  | { type: 'emoji'; id: number }
  | ({ turnSeq: number } & Exclude<Action, { type: 'look' }>);

interface Member {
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

export interface TableOptions {
  code: string;
  host: { playerId: string; nickname: string; avatar: number };
  totalHands: number;
  rule235: boolean;
  timings: Timings;
  clock: Clock;
  randomInt: RandomInt;
  io: TableHost;
}

export class Table {
  private members = new Map<number, Member>();
  private phase: Phase = 'WAITING';
  private hostId: string;
  private handNo = 0;
  private hand: HandState | null = null;
  private saved = true;
  private settleMessage: SettleMessage | null = null;
  private actions: HandEvent[] = [];
  private lastWinner: number | null = null;
  private dealerSeat = -1;
  private turnSeq = 0;
  private deadline = 0;
  private endRequested = false;
  private closed = false;
  private timer?: { clear(): void };
  private idle?: { clear(): void };

  constructor(private readonly options: TableOptions) {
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
    }
    member.grace?.clear();
    member.online = true;
    member.expired = false;
    this.idle?.clear();
    this.idle = undefined;
    this.reassignHost();

    const held = this.hand?.players.find((p) => p.seat === member.seat);
    if (held?.looked && !this.hand!.result) {
      this.options.io.send(member.playerId, 'hand', { cards: held.cards });
    }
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

  handle(playerId: string, command: Command): void {
    const member = this.find(playerId);
    if (!member) throw new GameError('INVALID_ACTION');

    switch (command.type) {
      case 'ready':
        if (this.phase !== 'WAITING' || this.handNo > 0) throw new GameError('INVALID_ACTION');
        member.ready = command.value;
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
        this.options.io.broadcast('emoji', { seat: member.seat, id: command.id });
        return;
      }
      default:
        this.play(member, command);
        return;
    }
    this.options.io.changed();
  }

  publicState(): PublicState {
    const hand = this.hand;
    return {
      code: this.options.code,
      phase: this.phase,
      hostSeat: this.find(this.hostId)?.seat ?? -1,
      handNo: this.handNo,
      totalHands: this.options.totalHands,
      rule235: this.options.rule235,
      dealerSeat: this.dealerSeat,
      turnSeat: this.phase === 'BETTING' && hand ? hand.turnSeat : -1,
      turnSeq: this.turnSeq,
      deadline: this.phase === 'BETTING' ? this.deadline : 0,
      serverTime: this.options.clock.now(),
      round: hand?.round ?? 0,
      level: hand?.level ?? 0,
      pot: hand?.pot ?? 0,
      players: [...this.members.values()].map((m) => {
        const seated = hand?.players.find((p) => p.seat === m.seat);
        return {
          playerId: m.playerId,
          seat: m.seat,
          nickname: m.nickname,
          avatar: m.avatar,
          online: m.online,
          ready: m.ready,
          looked: seated?.looked ?? false,
          status: seated?.status ?? 'spectating',
          bet: seated?.bet ?? 0,
          score: m.score,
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

  private seatMember(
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

  private find(playerId: string) {
    return [...this.members.values()].find((m) => m.playerId === playerId);
  }

  private online() {
    return [...this.members.values()].filter((m) => m.online);
  }

  private requireHost(member: Member) {
    if (member.playerId !== this.hostId) throw new GameError('NOT_HOST');
  }

  private startGrace(member: Member) {
    member.grace?.clear();
    member.grace = this.options.clock.setTimeout(
      () => this.expire(member),
      this.options.timings.reconnect,
    );
  }

  private watchIdle() {
    if (this.online().length || this.idle) return;
    this.idle = this.options.clock.setTimeout(() => this.close(), this.options.timings.idleClose);
  }

  private expire(member: Member) {
    member.expired = true;
    const inHand = this.hand && !this.hand.result;
    if (inHand) this.apply(forfeit(this.hand!, member.seat));
    this.releaseSeats();
    this.reassignHost();
    this.options.io.changed();
  }

  private releaseSeats() {
    for (const m of [...this.members.values()]) {
      // Cleared by the next deal; until settlement a participant has no score record yet.
      const holding = this.hand?.players.some((p) => p.seat === m.seat);
      if (m.expired && !m.played && !holding) this.members.delete(m.seat);
    }
  }

  private reassignHost() {
    const host = this.find(this.hostId);
    if (host && !host.expired) return;
    const seats = this.online().map((m) => m.seat);
    if (seats.length) this.hostId = this.members.get(nextSeat(seats, host?.seat ?? -1))!.playerId;
  }

  private startHand() {
    this.timer?.clear();
    this.hand = null;
    this.settleMessage = null;
    const seats = this.online().map((m) => m.seat);
    if (seats.length < 2) {
      this.phase = 'WAITING';
      this.options.io.changed();
      return;
    }

    if (this.lastWinner === null) {
      this.dealerSeat = seats[this.options.randomInt(seats.length)];
    } else {
      this.dealerSeat = seats.includes(this.lastWinner)
        ? this.lastWinner
        : nextSeat(seats, this.lastWinner);
    }
    for (const m of this.members.values()) m.ready = false;
    this.handNo++;
    this.saved = false;
    this.actions = [];
    this.hand = createHand({
      seats,
      dealerSeat: this.dealerSeat,
      deck: shuffle(this.options.randomInt),
      rule235: this.options.rule235,
      turnSeq: this.turnSeq + 1,
    });
    this.turnSeq = this.hand.turnSeq;
    this.phase = 'DEALING';
    this.timer = this.options.clock.setTimeout(
      () => this.resume(),
      seats.length * 3 * this.options.timings.deal,
    );
    this.options.io.changed();
  }

  private play(member: Member, command: Extract<Command, { type: Action['type'] }>) {
    const hand = this.hand;
    if (this.phase !== 'BETTING' || !hand) throw new GameError('INVALID_ACTION');
    if (command.type !== 'look') {
      if (command.turnSeq !== this.turnSeq) throw new GameError('STALE_ACTION');
    }
    this.apply(applyAction(hand, member.seat, command));
    this.options.io.changed();
  }

  private apply({ state, events }: Applied) {
    if (!events.length) return;
    const turnChanged = state.turnSeq !== this.turnSeq;
    this.hand = state;
    this.turnSeq = state.turnSeq;
    let compared = false;

    for (const event of events) {
      if (event.type !== 'end') this.actions.push(event);
      if (event.type === 'look') {
        const player = state.players.find((p) => p.seat === event.seat)!;
        const { playerId } = this.members.get(event.seat)!;
        this.options.io.send(playerId, 'hand', { cards: player.cards });
      }
      if (event.type === 'compare') {
        compared = true;
        const duelists = [event.seat, event.targetSeat];
        const result = {
          seat: event.seat,
          targetSeat: event.targetSeat,
          winnerSeat: event.winnerSeat,
        };
        const hands = duelists.map((seat) => ({
          seat,
          cards: state.players.find((p) => p.seat === seat)!.cards,
        }));
        for (const seat of duelists) {
          this.options.io.send(this.members.get(seat)!.playerId, 'compareResult', {
            ...result,
            hands,
          });
        }
        this.options.io.broadcast('compared', result);
      }
    }

    if (state.result) this.record(state);

    if (compared) {
      this.timer?.clear();
      this.phase = 'COMPARING';
      this.timer = this.options.clock.setTimeout(() => this.resume(), this.options.timings.compare);
    } else if (state.result) {
      // A compare animation still playing will settle when it finishes.
      if (this.phase !== 'COMPARING') this.settle();
    } else if (turnChanged && this.phase === 'BETTING') {
      this.startTurn();
    }
  }

  /** Persists a finished hand before anyone is told the outcome. */
  private record(state: HandState) {
    if (this.saved) return;
    this.saved = true;
    const result = state.result!;
    const seats = state.players.map((p) => p.seat);
    let deltas = result.deltas;
    try {
      this.options.io.saveHand({
        handNo: this.handNo,
        dealerSeat: state.dealerSeat,
        pot: state.pot,
        cards: state.players.map((p) => ({ seat: p.seat, cards: p.cards })),
        actions: this.actions,
        scores: seats.map((seat) => ({
          playerId: this.members.get(seat)!.playerId,
          seat,
          delta: deltas[seat],
        })),
      });
    } catch (error) {
      console.error('hand not saved, scores unchanged:', (error as Error).message);
      deltas = Object.fromEntries(seats.map((seat) => [seat, 0]));
    }
    this.settleMessage = {
      winners: result.winners,
      pot: state.pot,
      deltas: seats.map((seat) => ({ seat, delta: deltas[seat] })),
      hands: Object.entries(result.revealed).map(([seat, cards]) => ({ seat: Number(seat), cards })),
    };
    this.lastWinner = nextSeat(result.winners, state.dealerSeat);
  }

  /** Continues after the deal or a compare animation. */
  private resume() {
    if (this.hand?.result) {
      this.settle();
    } else {
      this.phase = 'BETTING';
      this.startTurn();
    }
    this.options.io.changed();
  }

  private startTurn() {
    this.timer?.clear();
    this.deadline = this.options.clock.now() + this.options.timings.turn;
    this.timer = this.options.clock.setTimeout(() => {
      this.apply(applyAction(this.hand!, this.hand!.turnSeat, { type: 'fold' }));
      this.options.io.changed();
    }, this.options.timings.turn);
  }

  private settle() {
    const message = this.settleMessage!;
    this.timer?.clear();
    this.phase = 'SETTLING';
    for (const { seat, delta } of message.deltas) {
      const member = this.members.get(seat)!;
      member.score += delta;
      member.played = true;
    }
    this.options.io.changed();
    this.options.io.broadcast('settle', message);
    this.timer = this.options.clock.setTimeout(() => {
      if (this.endRequested || this.handNo >= this.options.totalHands) this.end();
      else this.startHand();
    }, this.options.timings.settle);
  }

  private ranking(): RankEntry[] {
    const all = [...this.members.values()];
    const played = all.filter((m) => m.played);
    return (played.length ? played : all)
      .sort((a, b) => b.score - a.score || a.seat - b.seat)
      .map(({ playerId, nickname, avatar, score }) => ({ playerId, nickname, avatar, score }));
  }

  private end() {
    this.timer?.clear();
    this.phase = 'ENDED';
    this.hand = null;
    this.options.io.ended();
    this.options.io.changed();
    this.options.io.broadcast('finalResult', { ranking: this.ranking() });
    this.timer = this.options.clock.setTimeout(() => this.close(), this.options.timings.linger);
  }
}
