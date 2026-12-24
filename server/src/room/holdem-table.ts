import {
  advanceStreet,
  applyHoldem,
  createHoldem,
  DEFAULT_RULES,
  encodeCard,
  forfeitHoldem,
  GameError,
  holdemOptions,
  nextSeat,
  shuffle,
  type HoldemAction,
  type HoldemApplied,
  type HoldemState,
  type SettleMessage,
} from '@fgf/core';
import {
  BaseTable,
  type BaseTableOptions,
  type GamePublicFields,
  type LobbyCommand,
  type Member,
  type PlayerPublicFields,
} from './base-table';

export type HoldemPlayCommand = { turnSeq: number } & HoldemAction;
export type HoldemCommand = LobbyCommand | HoldemPlayCommand;

export interface HoldemTableOptions extends BaseTableOptions {
  bigBlind?: number;
  /** Buy-in counted in big blinds. */
  buyInBB?: number;
  runTwice?: boolean;
}

export class HoldemTable extends BaseTable<HoldemPlayCommand> {
  private hand: HoldemState | null = null;
  private stacks = new Map<string, number>();
  private preHandStacks = new Map<number, number>();
  private dealingHole = false;
  private lastSavedOk = true;
  private readonly bigBlind: number;
  private readonly buyIn: number;
  private readonly runTwice: boolean;

  constructor(options: HoldemTableOptions) {
    super(options);
    this.bigBlind = options.bigBlind ?? DEFAULT_RULES.bigBlind;
    this.buyIn = this.bigBlind * (options.buyInBB ?? DEFAULT_RULES.buyInBB);
    this.runTwice = options.runTwice ?? DEFAULT_RULES.runTwice;
  }

  protected pickDealer(seats: number[]): number {
    if (this.dealerSeat < 0) {
      return seats[this.options.randomInt(seats.length)];
    }
    return nextSeat(seats, this.dealerSeat);
  }

  protected beginHand(seats: number[]): void {
    this.preHandStacks.clear();
    const seated = seats.map((seat) => {
      const member = this.members.get(seat)!;
      let stack = this.stackOf(member.playerId);
      if (stack === 0) {
        stack = this.buyIn;
        this.stacks.set(member.playerId, stack);
      }
      this.preHandStacks.set(seat, stack);
      return { seat, stack };
    });

    const applied = createHoldem({
      players: seated,
      dealerSeat: this.dealerSeat,
      deck: shuffle(this.options.randomInt),
      turnSeq: this.turnSeq + 1,
      bigBlind: this.bigBlind,
      runTwice: this.runTwice,
    });
    this.hand = applied.state;
    this.turnSeq = applied.state.turnSeq;
    this.phase = 'DEALING';
    this.dealingHole = true;

    for (const p of this.hand.players) {
      this.options.io.send(this.members.get(p.seat)!.playerId, 'hand', {
        handNo: this.handNo,
        cards: p.cards,
      });
    }

    for (const event of applied.events) {
      if (event.type === 'reveal') {
        this.broadcastReveal(event.hands);
      } else if (event.type !== 'end') {
        this.actions.push(event);
      }
    }

    this.timer = this.options.clock.setTimeout(
      () => this.afterDeal(),
      seats.length * 2 * this.options.timings.deal,
    );
  }

  protected play(member: Member, command: HoldemPlayCommand): void {
    const hand = this.hand;
    if (this.phase !== 'BETTING' || !hand) throw new GameError('INVALID_ACTION');
    if (command.turnSeq !== this.turnSeq) throw new GameError('STALE_ACTION');
    this.apply(applyHoldem(hand, member.seat, command));
    this.options.io.changed();
  }

  protected onExpire(member: Member): void {
    if (this.hand && !this.hand.result) this.apply(forfeitHoldem(this.hand, member.seat));
  }

  protected onReconnect(member: Member): void {
    if (!this.hand) return;
    const held = this.hand.players.find((p) => p.seat === member.seat);
    if (held) {
      this.options.io.send(member.playerId, 'hand', {
        handNo: this.handNo,
        cards: held.cards,
      });
    }
    // After the result, the settle message carries the revealed hands.
    if (this.hand.revealed && !this.hand.result) {
      const hands = this.hand.players
        .filter((p) => p.status !== 'folded')
        .map((p) => ({ seat: p.seat, cards: p.cards }));
      this.options.io.send(member.playerId, 'reveal', { handNo: this.handNo, hands });
    }
  }

  protected onTimeout(): void {
    const hand = this.hand!;
    const opts = holdemOptions(hand, hand.turnSeat);
    this.apply(applyHoldem(hand, hand.turnSeat, { type: opts.canCheck ? 'check' : 'fold' }));
  }

  protected onSettled(message: SettleMessage, savedOk: boolean): void {
    this.dealingHole = false;
    for (const { seat, delta } of message.deltas) {
      const member = this.members.get(seat)!;
      const before = this.preHandStacks.get(seat) ?? this.buyIn;
      this.stacks.set(member.playerId, savedOk ? before + delta / this.baseStake : before);
    }
  }

  protected hasActiveHandSeat(seat: number): boolean {
    return Boolean(this.hand?.players.some((p) => p.seat === seat));
  }

  protected resetMatch(): void {
    this.stacks.clear();
    this.preHandStacks.clear();
  }

  protected clearHand(): void {
    this.hand = null;
    this.dealingHole = false;
  }

  protected gamePublicFields(): GamePublicFields {
    const hand = this.hand;
    return {
      game: 'holdem',
      rule235: false,
      bigBlind: this.bigBlind,
      buyIn: this.buyIn,
      runTwice: this.runTwice,
      turnSeat: hand?.turnSeat ?? -1,
      round: 0,
      level: 0,
      pot: hand?.pot ?? 0,
      board: hand ? hand.board.map(encodeCard) : [],
      board2: hand ? hand.board2.map(encodeCard) : [],
      currentBet: hand?.currentBet ?? 0,
      minRaise: hand?.minRaise ?? 0,
    };
  }

  protected playerPublicFields(member: Member): PlayerPublicFields {
    const hand = this.hand;
    const seated = hand?.players.find((p) => p.seat === member.seat);
    const live = hand && !hand.result && seated;
    return {
      looked: false,
      status: seated?.status ?? 'spectating',
      bet: seated?.bet ?? 0,
      stack: live ? seated.stack : this.stackOf(member.playerId),
      streetBet: seated?.streetBet ?? 0,
      acted: seated?.acted ?? false,
    };
  }

  private stackOf(playerId: string): number {
    return this.stacks.get(playerId) ?? this.buyIn;
  }

  private broadcastReveal(hands: Record<number, [import('@fgf/core').Card, import('@fgf/core').Card]>) {
    this.options.io.broadcast('reveal', {
      handNo: this.handNo,
      hands: Object.entries(hands).map(([seat, cards]) => ({ seat: Number(seat), cards })),
    });
  }

  private apply({ state, events }: HoldemApplied, fromAdvance = false) {
    if (!events.length) return;
    const turnChanged = state.turnSeq !== this.turnSeq;
    this.hand = state;
    this.turnSeq = state.turnSeq;

    for (const event of events) {
      if (event.type === 'reveal') {
        this.broadcastReveal(event.hands);
      } else if (event.type !== 'end') {
        this.actions.push(event);
      }
    }

    if (state.result) {
      this.record(state);
      this.settle(this.lastSavedOk);
    } else if (state.pending) {
      if (!this.dealingHole && (fromAdvance || this.phase !== 'DEALING')) {
        this.scheduleStreet();
      }
    } else if (fromAdvance) {
      this.phase = 'BETTING';
      this.startTurn();
    } else if (turnChanged && this.phase === 'BETTING') {
      this.startTurn();
    }
  }

  private afterDeal() {
    this.dealingHole = false;
    if (!this.hand) return;
    if (this.hand.result) {
      this.settle(this.lastSavedOk);
    } else if (this.hand.pending) {
      this.scheduleStreet();
    } else {
      this.phase = 'BETTING';
      this.startTurn();
    }
    this.options.io.changed();
  }

  private scheduleStreet() {
    this.timer?.clear();
    this.phase = 'DEALING';
    const delay = this.hand!.revealed
      ? (this.options.timings.runout ?? 1_800)
      : (this.options.timings.street ?? 1_000);
    this.timer = this.options.clock.setTimeout(() => this.advance(), delay);
  }

  private advance() {
    if (!this.hand || !this.hand.pending || this.hand.result) return;
    this.apply(advanceStreet(this.hand), true);
    this.options.io.changed();
  }

  private record(state: HoldemState) {
    if (this.saved) return;
    this.saved = true;
    const result = state.result!;
    const seats = state.players.map((p) => p.seat);
    const { savedOk, deltas } = this.saveHandResult({
      dealerSeat: state.dealerSeat,
      pot: state.pot,
      cards: state.players.map((p) => ({ seat: p.seat, cards: p.cards })),
      seats,
      deltas: result.deltas,
    });
    this.lastSavedOk = savedOk;
    this.settleMessage = {
      winners: result.winners,
      pot: state.pot,
      pots: result.pots,
      ...(result.runs && { runs: result.runs }),
      deltas: seats.map((seat) => ({ seat, delta: deltas[seat] })),
      hands: Object.entries(result.revealed).map(([seat, cards]) => ({
        seat: Number(seat),
        cards,
      })),
    };
  }
}
