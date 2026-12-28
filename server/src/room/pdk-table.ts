import {
  applyPdkPass,
  applyPdkPlay,
  autoPdkAction,
  createPdk,
  createPdkDeck,
  decodeCard,
  encodeCard,
  GameError,
  pdkOptions,
  shuffleDeck,
  type Card,
  type PdkApplied,
  type PdkState,
} from '@fgf/core';
import {
  BaseTable,
  type BaseTableOptions,
  type GamePublicFields,
  type LobbyCommand,
  type Member,
  type PlayerPublicFields,
} from './base-table';

export type PdkPlayCommand =
  | { type: 'play'; turnSeq: number; cards: number[] }
  | { type: 'pass'; turnSeq: number };

export type PdkCommand = LobbyCommand | PdkPlayCommand;

export class PdkTable extends BaseTable<PdkPlayCommand> {
  private hand: PdkState | null = null;
  private initialCards: { seat: number; cards: Card[] }[] = [];
  private trustees = new Set<string>();
  private lastSavedOk = true;

  constructor(options: BaseTableOptions) {
    super(options);
  }

  protected override minPlayers(): number {
    return 3;
  }

  protected override maxSeats(): number {
    return 3;
  }

  protected override isTurnPhase(): boolean {
    return this.phase === 'PLAYING';
  }

  protected pickDealer(seats: number[]): number {
    // Actual firstSeat (Spade 3 holder) is assigned in beginHand.
    return seats[0];
  }

  protected beginHand(seats: number[]): void {
    const applied = createPdk({
      seats,
      deck: shuffleDeck(createPdkDeck(), this.options.randomInt),
      turnSeq: this.turnSeq + 1,
    });
    this.hand = applied.state;
    this.dealerSeat = applied.state.firstSeat;
    this.turnSeq = applied.state.turnSeq;
    this.initialCards = applied.state.players.map((p) => ({
      seat: p.seat,
      cards: p.cards.slice(),
    }));
    this.phase = 'DEALING';

    for (const p of this.hand.players) {
      this.options.io.send(this.members.get(p.seat)!.playerId, 'hand', {
        handNo: this.handNo,
        cards: p.cards,
      });
    }

    const perCard = Math.min(this.options.timings.deal, 25);
    this.timer = this.options.clock.setTimeout(
      () => this.afterDeal(),
      seats.length * 16 * perCard,
    );
  }

  protected play(member: Member, command: PdkPlayCommand): void {
    const hand = this.hand;
    if (!hand || this.phase !== 'PLAYING') throw new GameError('INVALID_ACTION');
    if (command.turnSeq !== this.turnSeq) throw new GameError('STALE_ACTION');

    this.trustees.delete(member.playerId);

    if (command.type === 'pass') {
      this.apply(applyPdkPass(hand, member.seat));
    } else {
      if (new Set(command.cards).size !== command.cards.length) {
        throw new GameError('INVALID_PLAY');
      }
      const cards = command.cards.map(decodeCard);
      this.apply(applyPdkPlay(hand, member.seat, cards));
    }
    this.options.io.changed();
  }

  protected onExpire(member: Member): void {
    if (!this.hand || this.hand.result) return;
    this.trustees.add(member.playerId);
    if (this.phase === 'PLAYING' && this.hand.turnSeat === member.seat) {
      this.scheduleTurn();
    }
  }

  protected onReconnect(member: Member): void {
    this.trustees.delete(member.playerId);
    if (!this.hand) return;
    const held = this.hand.players.find((p) => p.seat === member.seat);
    if (held && !this.hand.result) {
      this.options.io.send(member.playerId, 'hand', {
        handNo: this.handNo,
        cards: held.cards,
      });
      if (this.phase === 'PLAYING' && this.hand.turnSeat === member.seat) {
        this.scheduleTurn();
      }
    }
  }

  protected onTimeout(): void {
    const hand = this.hand;
    if (!hand || hand.result) return;
    const auto = autoPdkAction(hand);
    if (auto.type === 'pass') {
      this.apply(applyPdkPass(hand, hand.turnSeat));
    } else {
      this.apply(applyPdkPlay(hand, hand.turnSeat, auto.cards));
    }
  }

  protected hasActiveHandSeat(seat: number): boolean {
    return Boolean(this.hand?.players.some((p) => p.seat === seat));
  }

  protected resetMatch(): void {
    this.trustees.clear();
  }

  protected clearHand(): void {
    this.hand = null;
    this.initialCards = [];
  }

  protected gamePublicFields(): GamePublicFields {
    const hand = this.hand;
    return {
      game: 'pdk',
      rule235: false,
      turnSeat: hand?.turnSeat ?? -1,
      round: hand?.firstPlayDone ? 1 : 0,
      level: 0,
      pot: 0,
      board: [],
      currentBet: 0,
      minRaise: 0,
      lastPlay: hand?.lastPlay ? hand.lastPlay.cards.map(encodeCard) : [],
      lastPlaySeat: hand?.lastPlay?.seat ?? -1,
      landlordSeat: -1,
      bid: 0,
      multiplier: hand ? hand.players.reduce((sum, p) => sum + p.bombCount, 0) : 0,
    };
  }

  protected playerPublicFields(member: Member): PlayerPublicFields {
    const hand = this.hand;
    const seated = hand?.players.find((p) => p.seat === member.seat);
    return {
      looked: false,
      status: seated ? 'active' : 'spectating',
      bet: 0,
      stack: 0,
      streetBet: 0,
      acted: false,
      cardCount: seated ? seated.cards.length : 0,
      bid: -1,
      passed: seated ? seated.passed : false,
      lastPlayed: seated ? seated.lastPlayed.map(encodeCard) : [],
      trustee: this.trustees.has(member.playerId),
    };
  }

  private scheduleTurn(): void {
    const hand = this.hand;
    if (!hand || hand.result || hand.turnSeat < 0) return;
    const member = this.members.get(hand.turnSeat);
    if (member && this.trustees.has(member.playerId)) {
      const delay = this.options.timings.trustee ?? 1_500;
      this.timer?.clear();
      this.deadline = this.options.clock.now() + delay;
      this.timer = this.options.clock.setTimeout(() => {
        this.onTimeout();
        this.options.io.changed();
      }, delay);
      return;
    }
    const { mustPlay } = pdkOptions(hand, hand.turnSeat);
    super.startTurn(mustPlay ? undefined : this.options.timings.noBeat);
  }

  private afterDeal(): void {
    if (!this.hand || this.hand.result) return;
    this.phase = 'PLAYING';
    this.scheduleTurn();
    this.options.io.changed();
  }

  private apply({ state, events }: PdkApplied): void {
    this.hand = state;
    this.turnSeq = state.turnSeq;

    for (const event of events) {
      if (event.type === 'end') continue;
      this.actions.push(event);
      if (event.type === 'play') {
        const member = this.members.get(event.seat)!;
        const player = state.players.find((p) => p.seat === event.seat)!;
        this.options.io.send(member.playerId, 'hand', {
          handNo: this.handNo,
          cards: player.cards,
        });
      }
    }

    if (state.result) {
      this.record(state);
      this.settle(this.lastSavedOk);
    } else {
      this.scheduleTurn();
    }
  }

  private record(state: PdkState): void {
    if (this.saved) return;
    this.saved = true;
    const result = state.result!;
    const seats = state.players.map((p) => p.seat);
    const totalBombs = Object.values(result.bombCounts).reduce((a, b) => a + b, 0);
    const winnerDelta = result.deltas[result.winner];
    const { savedOk, deltas } = this.saveHandResult({
      dealerSeat: state.firstSeat,
      pot: Math.max(0, winnerDelta),
      cards: this.initialCards,
      seats,
      deltas: result.deltas,
    });
    this.lastSavedOk = savedOk;
    this.settleMessage = {
      winners: result.winners,
      pot: Math.max(0, deltas[result.winner]),
      deltas: seats.map((seat) => ({ seat, delta: deltas[seat] })),
      hands: Object.entries(result.revealed).map(([seat, cards]) => ({
        seat: Number(seat),
        cards,
      })),
      meta: {
        bombCount: totalBombs,
        ...(result.fullShutSeats.length ? { fullShutSeats: result.fullShutSeats } : {}),
      },
    };
  }
}
