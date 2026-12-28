import {
  applyAction,
  createHand,
  DEFAULT_RULES,
  forfeit,
  GameError,
  nextSeat,
  shuffle,
  type Action,
  type Applied,
  type HandState,
} from '@fgf/core';
import {
  BaseTable,
  DEFAULT_TIMINGS,
  type BaseTableOptions,
  type Clock,
  type GamePublicFields,
  type LobbyCommand,
  type Member,
  type PlayerPublicFields,
  type TableHost,
  type Timings,
} from './base-table';

export { DEFAULT_TIMINGS, type Clock, type TableHost, type Timings };

export type ZjhPlayCommand =
  | { type: 'look' }
  | ({ turnSeq: number } & Exclude<Action, { type: 'look' }>);

export type Command = LobbyCommand | ZjhPlayCommand;

export interface TableOptions extends BaseTableOptions {
  rule235: boolean;
  maxLevel?: number;
  maxRound?: number;
}

export class Table extends BaseTable<ZjhPlayCommand> {
  private readonly rule235: boolean;
  private readonly maxLevel: number;
  private readonly maxRound: number;
  private hand: HandState | null = null;
  private lastWinner: number | null = null;

  constructor(options: TableOptions) {
    super(options);
    this.rule235 = options.rule235;
    this.maxLevel = options.maxLevel ?? DEFAULT_RULES.maxLevel;
    this.maxRound = options.maxRound ?? DEFAULT_RULES.maxRound;
  }

  protected pickDealer(seats: number[]): number {
    if (this.lastWinner === null) {
      return seats[this.options.randomInt(seats.length)];
    }
    return seats.includes(this.lastWinner) ? this.lastWinner : nextSeat(seats, this.lastWinner);
  }

  protected beginHand(seats: number[]): void {
    this.hand = createHand({
      seats,
      dealerSeat: this.dealerSeat,
      deck: shuffle(this.options.randomInt),
      rule235: this.rule235,
      turnSeq: this.turnSeq + 1,
      maxLevel: this.maxLevel,
      maxRound: this.maxRound,
    });
    this.turnSeq = this.hand.turnSeq;
    this.phase = 'DEALING';
    this.timer = this.options.clock.setTimeout(
      () => this.resume(),
      seats.length * 3 * this.options.timings.deal,
    );
  }

  protected play(member: Member, command: ZjhPlayCommand): void {
    const hand = this.hand;
    if (this.phase !== 'BETTING' || !hand) throw new GameError('INVALID_ACTION');
    if (command.type !== 'look' && command.turnSeq !== this.turnSeq) {
      throw new GameError('STALE_ACTION');
    }
    this.apply(applyAction(hand, member.seat, command));
    this.options.io.changed();
  }

  protected onExpire(member: Member): void {
    if (this.hand && !this.hand.result) this.apply(forfeit(this.hand, member.seat));
  }

  protected onReconnect(member: Member): void {
    const held = this.hand?.players.find((p) => p.seat === member.seat);
    if (held?.looked) {
      this.options.io.send(member.playerId, 'hand', { cards: held.cards });
    }
  }

  protected onTimeout(): void {
    this.apply(applyAction(this.hand!, this.hand!.turnSeat, { type: 'fold' }));
  }

  protected hasActiveHandSeat(seat: number): boolean {
    return Boolean(this.hand?.players.some((p) => p.seat === seat));
  }

  protected resetMatch(): void {
    this.lastWinner = null;
  }

  protected clearHand(): void {
    this.hand = null;
  }

  protected gamePublicFields(): GamePublicFields {
    const hand = this.hand;
    return {
      game: 'zjh',
      rule235: this.rule235,
      maxLevel: this.maxLevel,
      maxRound: this.maxRound,
      turnSeat: hand?.turnSeat ?? -1,
      round: hand?.round ?? 0,
      level: hand?.level ?? 0,
      pot: hand?.pot ?? 0,
      board: [],
      currentBet: 0,
      minRaise: 0,
    };
  }

  protected playerPublicFields(member: Member): PlayerPublicFields {
    const seated = this.hand?.players.find((p) => p.seat === member.seat);
    return {
      looked: seated?.looked ?? false,
      status: seated?.status ?? 'spectating',
      bet: seated?.bet ?? 0,
      stack: 0,
      streetBet: 0,
      acted: false,
    };
  }

  private apply({ state, events }: Applied) {
    if (!events.length) return;
    const prev = this.hand;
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
        for (const { seat, cards } of hands) {
          if (!prev?.players.find((p) => p.seat === seat)?.looked) {
            this.options.io.send(this.members.get(seat)!.playerId, 'hand', { cards });
          }
        }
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
    const { deltas } = this.saveHandResult({
      dealerSeat: state.dealerSeat,
      pot: state.pot,
      cards: state.players.map((p) => ({ seat: p.seat, cards: p.cards })),
      seats,
      deltas: result.deltas,
    });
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
}
