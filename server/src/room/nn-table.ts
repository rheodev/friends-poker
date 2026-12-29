import {
  applyNnBet,
  applyNnRob,
  applyNnShow,
  autoNnAction,
  createNn,
  createNnDeck,
  dealNnFifth,
  DEFAULT_RULES,
  encodeCard,
  GameError,
  nextSeat,
  nnBankerMs,
  type RoomRules,
  nnDealMs,
  settleNn,
  shuffleDeck,
  type Card,
  type NnAction,
  type NnMode,
  type NnState,
} from '@fgf/core';
import {
  BaseTable,
  type BaseTableOptions,
  type GamePublicFields,
  type LobbyCommand,
  type Member,
  type PlayerPublicFields,
} from './base-table';

export type NnPlayCommand = NnAction;

export type NnCommand = LobbyCommand | NnPlayCommand;

export interface NnTableOptions extends BaseTableOptions {
  nnMode?: NnMode;
  nnBanker?: RoomRules['nnBanker'];
  nnFirst?: RoomRules['nnFirst'];
}

/** All three choice stages are simultaneous and share one countdown. */
export class NnTable extends BaseTable<NnPlayCommand> {
  private hand: NnState | null = null;
  private trustees = new Set<string>();
  private offlineTimers = new Map<string, { clear(): void }>();
  private missed = new Set<string>();
  private readonly mode: NnMode;
  private readonly banker: RoomRules['nnBanker'];
  private readonly first: RoomRules['nnFirst'];
  private retainBanker = false;
  private streak = 0;

  constructor(options: NnTableOptions) {
    super({ ...options, timings: { ...options.timings, settle: Math.min(options.timings.settle, 5_000) } });
    this.mode = options.nnMode ?? DEFAULT_RULES.nnMode;
    this.banker = options.nnBanker ?? DEFAULT_RULES.nnBanker;
    this.first = options.nnFirst ?? DEFAULT_RULES.nnFirst;
  }

  protected override isTurnPhase(): boolean {
    return false;
  }

  protected override hasSharedDeadline(): boolean {
    return this.phase === 'BIDDING' || this.phase === 'BETTING' ||
      (this.phase === 'PLAYING' && this.hand?.stage === 'show');
  }

  private nextBanker(seats: number[]): number {
    if (this.retainBanker && seats.includes(this.dealerSeat)) return this.dealerSeat;
    return nextSeat(seats, this.dealerSeat);
  }

  protected pickDealer(seats: number[]): number {
    if (this.banker === 'rob') return -1;
    if (this.handNo > 0) {
      const seat = this.nextBanker(seats);
      this.streak = seat === this.dealerSeat ? this.streak + 1 : 1;
      return seat;
    }
    this.streak = 1;
    if (this.first === 'host') return this.find(this.hostId)!.seat;
    return seats[this.options.randomInt(seats.length)];
  }

  protected beginHand(seats: number[]): void {
    this.hand = createNn({
      bankerSeat: this.banker === 'fixed' ? this.dealerSeat : undefined,
      seats,
      deck: shuffleDeck(createNnDeck(), this.options.randomInt),
      mode: this.mode,
    });
    if (this.banker === 'fixed') return this.startStage('BETTING');
    this.phase = 'DEALING';
    this.sendHands();
    this.timer = this.options.clock.setTimeout(() => {
      this.startStage('BIDDING');
      this.options.io.changed();
    }, this.options.timings.nnDeal ?? nnDealMs(seats.length));
  }

  protected play(member: Member, command: NnPlayCommand): void {
    const phase = { rob: 'BIDDING', bet: 'BETTING', show: 'PLAYING' }[command.type];
    if (!this.hand || this.phase !== phase) throw new GameError('INVALID_ACTION');
    this.apply(member.seat, command);
    this.missed.delete(member.playerId);
    this.trustees.delete(member.playerId);
    this.options.io.changed();
  }

  protected override onDisconnect(member: Member): void {
    if (!this.hasActiveHandSeat(member.seat) || this.hand?.stage === 'done') return;
    const { playerId } = member;
    this.offlineTimers.set(playerId, this.options.clock.setTimeout(() => {
      this.offlineTimers.delete(playerId);
      if (this.closed || member.online || !this.hand || this.hand.stage === 'done') return;
      this.trustees.add(playerId);
      // A pending core action may still be gated by a deal or banker reveal.
      if (this.phase === 'BIDDING' || this.phase === 'BETTING') this.autoPlay((m) => m === member);
      this.options.io.changed();
    }, 5_000));
  }

  protected onExpire(_member: Member): void {
    // Seat expiry is independent of the shorter in-hand offline timer.
  }

  protected onReconnect(member: Member): void {
    this.offlineTimers.get(member.playerId)?.clear();
    this.offlineTimers.delete(member.playerId);
    this.missed.delete(member.playerId);
    this.trustees.delete(member.playerId);
    const held = this.hand?.players.find((p) => p.seat === member.seat);
    if (this.banker === 'rob' && held && (this.hand!.stage !== 'done' || this.phase === 'PLAYING')) {
      this.options.io.send(member.playerId, 'hand', { handNo: this.handNo, cards: held.cards });
    }
  }

  protected onTimeout(): void {
    this.autoPlay(({ playerId }) => {
      if (this.missed.has(playerId)) this.trustees.add(playerId);
      this.missed.add(playerId);
      return true;
    });
  }

  protected hasActiveHandSeat(seat: number): boolean {
    return Boolean(this.hand?.players.some((p) => p.seat === seat));
  }

  private clearTrustees(): void {
    for (const timer of this.offlineTimers.values()) timer.clear();
    this.offlineTimers.clear();
    this.trustees.clear();
    this.missed.clear();
  }

  protected resetMatch(): void {
    this.streak = 0;
    this.retainBanker = false;
    this.clearTrustees();
  }

  override close(): void {
    this.clearTrustees();
    super.close();
  }

  protected clearHand(): void {
    this.clearTrustees();
    this.hand = null;
  }

  protected gamePublicFields(): GamePublicFields {
    // Recompute at deal time too: a player may disconnect during settlement.
    const seats = this.banker === 'fixed' && this.phase === 'SETTLING' &&
      !this.endRequested && this.handNo < this.options.totalHands
      ? this.online().map((m) => m.seat) : [];
    return {
      game: 'nn',
      nnBanker: this.banker,
      nnFirst: this.first,
      nnStreak: this.streak,
      nnNextSeat: seats.length >= this.minPlayers() ? this.nextBanker(seats) : -1,
      rule235: false,
      nnMode: this.mode,
      turnSeat: -1,
      round: 0,
      level: 0,
      pot: 0,
      board: [],
      currentBet: 0,
      minRaise: 0,
    };
  }

  protected playerPublicFields(member: Member): PlayerPublicFields {
    const seated = this.hand?.players.find((p) => p.seat === member.seat);
    // Simultaneous choices reveal only completion until everyone has committed.
    const robbing = this.phase === 'BIDDING';
    const betting = this.phase === 'BETTING';
    return {
      looked: false,
      status: seated ? 'active' : 'spectating',
      bet: 0,
      stack: 0,
      streetBet: 0,
      acted: !!seated && ((robbing && seated.rob >= 0) || (betting && seated.bet > 0)),
      cardCount: seated ? seated.cards.length : 0,
      bid: seated && !robbing ? seated.rob : -1,
      double: seated && !betting ? seated.bet : 0,
      open: seated?.shown ? seated.cards.map(encodeCard) : [],
      trustee: this.trustees.has(member.playerId),
    };
  }

  private sendHands(): void {
    for (const p of this.hand!.players) {
      this.options.io.send(this.members.get(p.seat)!.playerId, 'hand', {
        handNo: this.handNo,
        cards: p.cards,
      });
    }
  }

  private startStage(phase: 'BIDDING' | 'BETTING'): void {
    this.phase = phase;
    this.startTurn();
    this.autoPlay((member) => this.trustees.has(member.playerId));
  }

  private autoPlay(applies: (member: Member) => boolean): void {
    const stage = this.hand?.stage;
    for (const { seat } of this.hand?.players ?? []) {
      // The last choice moves the hand on; the next stage must get its own countdown.
      if (this.hand!.stage !== stage) return;
      const action = autoNnAction(this.hand!, seat);
      if (action && applies(this.members.get(seat)!)) this.apply(seat, action);
    }
  }

  private apply(seat: number, action: NnAction): void {
    const before = this.hand!;
    const next =
      action.type === 'rob'
        ? applyNnRob(before, seat, action.score, this.options.randomInt)
        : action.type === 'bet'
          ? applyNnBet(before, seat, action.factor)
          : applyNnShow(before, seat);
    this.hand = next;
    this.actions.push({ seat, ...action });
    if (next.stage === before.stage) return;

    if (next.stage === 'bet') {
      this.dealerSeat = next.bankerSeat;
      const highest = Math.max(...next.players.map((p) => p.rob));
      const tied = next.players.filter((p) => p.rob === highest).length;
      this.timer?.clear();
      this.phase = 'BANKER';
      this.timer = this.options.clock.setTimeout(() => {
        this.startStage('BETTING');
        this.options.io.changed();
      }, this.options.timings.nnBanker ?? nnBankerMs(tied));
    } else if (next.stage === 'deal') {
      this.timer?.clear();
      this.phase = 'DEALING';
      const fixed = this.banker === 'fixed';
      this.timer = this.options.clock.setTimeout(() => {
        this.hand = dealNnFifth(this.hand!);
        this.phase = 'PLAYING';
        if (fixed) {
          this.deadline = this.options.clock.now() + 5_000;
          this.timer = this.options.clock.setTimeout(() => {
            this.autoPlay(() => true);
            this.options.io.changed();
          }, 5_000);
        } else {
          this.sendHands();
          this.autoPlay(() => true);
        }
        this.options.io.changed();
      }, fixed ? this.options.timings.nnDeal ?? nnDealMs(next.players.length, 5) : this.options.timings.street ?? 1_000);
    } else {
      this.timer?.clear();
      this.timer = this.options.clock.setTimeout(() => {
        this.finish();
        this.options.io.changed();
      }, this.options.timings.show ?? 1_500);
    }
  }

  private finish(): void {
    this.clearTrustees();
    const result = settleNn(this.hand!);
    if (this.banker === 'fixed') {
      const banker = result.hands.find((h) => h.seat === result.bankerSeat)!;
      this.retainBanker = banker.type !== 'niu' || banker.niu > 0;
    }
    const seats = result.hands.map((h) => h.seat);
    const cards: { seat: number; cards: Card[] }[] = result.hands.map(({ seat, cards }) => ({
      seat,
      cards,
    }));
    const pot = Object.values(result.deltas).reduce((sum, d) => sum + Math.max(d, 0), 0);
    this.saved = true;
    const { savedOk, deltas } = this.saveHandResult({
      dealerSeat: result.bankerSeat,
      pot,
      cards,
      seats,
      deltas: result.deltas,
    });
    this.settleMessage = {
      winners: seats.filter((seat) => deltas[seat] > 0),
      ...(!savedOk && { saveFailed: true }),
      pot: savedOk ? pot * this.baseStake : 0,
      deltas: seats.map((seat) => ({ seat, delta: deltas[seat] })),
      hands: cards,
      meta: {
        banker: result.bankerSeat,
        robMultiplier: result.robMultiplier,
        bets: result.bets,
        hands: Object.fromEntries(
          result.hands.map(({ seat, type, niu, multiplier }) => [seat, { type, niu, multiplier }]),
        ),
      },
    };
    this.settle(savedOk);
  }
}
