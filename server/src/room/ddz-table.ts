import {
  applyDdzBid,
  applyDdzDouble,
  applyDdzPass,
  applyDdzPlay,
  applyDdzRob,
  applyDdzShow,
  autoDdzAction,
  createDdz,
  createDdzDeck,
  ddzCurrentMultiplier,
  decodeCard,
  DEFAULT_RULES,
  encodeCard,
  findDdzBeatingPlays,
  finishDdzDoubling,
  GameError,
  nextSeat,
  shuffleDeck,
  type Card,
  type DdzApplied,
  type DdzDouble,
  type DdzMode,
  type DdzState,
} from '@fgf/core';
import {
  BaseTable,
  type BaseTableOptions,
  type GamePublicFields,
  type LobbyCommand,
  type Member,
  type PlayerPublicFields,
} from './base-table';

export type DdzPlayCommand =
  | { type: 'bid'; turnSeq: number; score: 0 | 1 | 2 | 3 }
  | { type: 'rob'; turnSeq: number; want: boolean }
  | { type: 'double'; factor: DdzDouble }
  | { type: 'show'; turnSeq: number }
  | { type: 'play'; turnSeq: number; cards: number[] }
  | { type: 'pass'; turnSeq: number };

export type DdzCommand = LobbyCommand | DdzPlayCommand;

export interface DdzTableOptions extends BaseTableOptions {
  ddzMode?: DdzMode;
  ddzDouble?: boolean;
  ddzShow?: boolean;
  ddzCap?: number;
}

export class DdzTable extends BaseTable<DdzPlayCommand> {
  private hand: DdzState | null = null;
  private initialCards: { seat: number; cards: Card[] }[] = [];
  private trustees = new Set<string>();
  private lastSavedOk = true;
  private redealCount = 0;
  private pendingSeats: number[] = [];

  private readonly mode: DdzMode;
  private readonly doubleEnabled: boolean;
  private readonly showEnabled: boolean;
  private readonly cap: number;

  constructor(options: DdzTableOptions) {
    super(options);
    this.mode = options.ddzMode ?? DEFAULT_RULES.ddzMode;
    this.doubleEnabled = options.ddzDouble ?? DEFAULT_RULES.ddzDouble;
    this.showEnabled = options.ddzShow ?? DEFAULT_RULES.ddzShow;
    this.cap = options.ddzCap ?? DEFAULT_RULES.ddzCap;
  }

  protected override minPlayers(): number {
    return 3;
  }

  protected override maxSeats(): number {
    return 3;
  }

  protected override isTurnPhase(): boolean {
    return this.phase === 'BIDDING' || this.phase === 'PLAYING';
  }

  protected pickDealer(seats: number[]): number {
    if (this.dealerSeat < 0) {
      return seats[this.options.randomInt(seats.length)];
    }
    return nextSeat(seats, this.dealerSeat);
  }

  protected beginHand(seats: number[]): void {
    this.redealCount = 0;
    this.pendingSeats = seats.slice();
    this.dealRound(seats);
  }

  private dealRound(seats: number[]): void {
    const applied = createDdz({
      seats,
      firstBidderSeat: this.dealerSeat,
      deck: shuffleDeck(createDdzDeck(), this.options.randomInt),
      turnSeq: this.turnSeq + 1,
      redealCount: this.redealCount,
      mode: this.mode,
      double: this.doubleEnabled,
      show: this.showEnabled,
      cap: this.cap,
    });
    this.hand = applied.state;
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
      seats.length * 17 * perCard,
    );
  }

  protected play(member: Member, command: DdzPlayCommand): void {
    const hand = this.hand;
    if (!hand) throw new GameError('INVALID_ACTION');
    if (command.type === 'double') {
      if (this.phase !== 'DOUBLING') throw new GameError('INVALID_ACTION');
      this.apply(applyDdzDouble(hand, member.seat, command.factor));
      this.options.io.changed();
      return;
    }
    if (!this.isTurnPhase()) throw new GameError('INVALID_ACTION');
    if (command.turnSeq !== this.turnSeq) throw new GameError('STALE_ACTION');

    // Explicit human action cancels trustee status.
    this.trustees.delete(member.playerId);

    if (command.type === 'bid') {
      this.apply(applyDdzBid(hand, member.seat, command.score));
    } else if (command.type === 'rob') {
      this.apply(applyDdzRob(hand, member.seat, command.want));
    } else if (command.type === 'show') {
      this.apply(applyDdzShow(hand, member.seat));
    } else if (command.type === 'pass') {
      this.apply(applyDdzPass(hand, member.seat));
    } else {
      if (new Set(command.cards).size !== command.cards.length) {
        throw new GameError('INVALID_PLAY');
      }
      const cards = command.cards.map(decodeCard);
      this.apply(applyDdzPlay(hand, member.seat, cards));
    }
    this.options.io.changed();
  }

  protected override onDisconnect(member: Member): void {
    this.autoDouble(member.seat);
  }

  protected onExpire(member: Member): void {
    if (!this.hand || this.hand.result) return;
    this.trustees.add(member.playerId);
    if (this.isTurnPhase() && this.hand.turnSeat === member.seat) {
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
      if (this.isTurnPhase() && this.hand.turnSeat === member.seat) {
        this.scheduleTurn();
      }
    }
  }

  protected onTimeout(): void {
    const hand = this.hand;
    if (!hand || hand.result) return;
    if (hand.stage === 'doubling') {
      this.apply(finishDdzDoubling(hand));
      return;
    }
    const auto = autoDdzAction(hand);
    if (auto.type === 'bid') {
      this.apply(applyDdzBid(hand, hand.turnSeat, auto.score));
    } else if (auto.type === 'rob') {
      this.apply(applyDdzRob(hand, hand.turnSeat, auto.want));
    } else if (auto.type === 'pass') {
      this.apply(applyDdzPass(hand, hand.turnSeat));
    } else if (auto.type === 'play') {
      this.apply(applyDdzPlay(hand, hand.turnSeat, auto.cards));
    }
  }

  protected hasActiveHandSeat(seat: number): boolean {
    return Boolean(this.hand?.players.some((p) => p.seat === seat));
  }

  protected resetMatch(): void {
    this.trustees.clear();
    this.redealCount = 0;
  }

  protected clearHand(): void {
    this.hand = null;
    this.initialCards = [];
    this.redealCount = 0;
  }

  protected gamePublicFields(): GamePublicFields {
    const hand = this.hand;
    return {
      game: 'ddz',
      rule235: false,
      ddzMode: this.mode,
      ddzDouble: this.doubleEnabled,
      ddzShow: this.showEnabled,
      ddzCap: this.cap,
      robCount: hand?.robCount ?? 0,
      turnSeat: hand?.turnSeat ?? -1,
      round: 0,
      level: 0,
      pot: 0,
      board: hand && hand.kittyRevealed ? hand.kitty.map(encodeCard) : [],
      currentBet: 0,
      minRaise: 0,
      lastPlay: hand?.lastPlay ? hand.lastPlay.cards.map(encodeCard) : [],
      lastPlaySeat: hand?.lastPlay?.seat ?? -1,
      landlordSeat: hand?.landlordSeat ?? -1,
      bid: hand?.highestBid ?? 0,
      multiplier: hand ? ddzCurrentMultiplier(hand) : 0,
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
      bid: seated ? seated.bid : -1,
      robAct: seated ? seated.robAct : -1,
      double: seated?.double ?? 0,
      open: seated && hand?.shown && !hand.result && hand.landlordSeat === member.seat
        ? seated.cards.map(encodeCard)
        : [],
      passed: seated ? seated.passed : false,
      lastPlayed: seated ? seated.lastPlayed.map(encodeCard) : [],
      trustee: this.trustees.has(member.playerId),
    };
  }

  private startDoubling(): void {
    this.phase = 'DOUBLING';
    for (const member of this.members.values()) {
      if (!member.online || this.trustees.has(member.playerId)) this.autoDouble(member.seat);
    }
    if (this.phase !== 'DOUBLING') return;
    const delay = this.options.timings.doubling ?? 5_000;
    this.deadline = this.options.clock.now() + delay;
    this.timer = this.options.clock.setTimeout(() => {
      this.onTimeout();
      this.options.io.changed();
    }, delay);
  }

  private autoDouble(seat: number): void {
    const hand = this.hand;
    if (this.phase === 'DOUBLING' && hand?.players.some((p) => p.seat === seat && p.double === 0)) {
      this.apply(applyDdzDouble(hand, seat, 1));
    }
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
    const { lastPlay, turnSeat } = hand;
    const noBeat = lastPlay !== null && lastPlay.seat !== turnSeat && findDdzBeatingPlays(
      hand.players.find((p) => p.seat === turnSeat)!.cards,
      lastPlay.pattern,
    ).length === 0;
    super.startTurn(noBeat ? this.options.timings.noBeat : undefined);
  }

  private afterDeal(): void {
    if (!this.hand || this.hand.result) return;
    this.phase = 'BIDDING';
    this.scheduleTurn();
    this.options.io.changed();
  }

  private apply({ state, events }: DdzApplied): void {
    const turnChanged = this.turnSeq !== state.turnSeq;
    this.hand = state;
    this.turnSeq = state.turnSeq;
    let redealing = false;
    let revealingKitty = false;

    for (const event of events) {
      if (event.type === 'end') continue;
      this.actions.push(event);
      if (event.type === 'redeal') {
        redealing = true;
        this.redealCount = event.count;
        this.options.io.broadcast('redeal', { handNo: this.handNo, count: event.count });
      } else if (event.type === 'landlord') {
        revealingKitty = true;
        const landlordMember = this.members.get(event.seat)!;
        const landlordPlayer = state.players.find((p) => p.seat === event.seat)!;
        this.options.io.send(landlordMember.playerId, 'hand', {
          handNo: this.handNo,
          cards: landlordPlayer.cards,
        });
      } else if (event.type === 'play') {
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
    } else if (redealing) {
      this.timer?.clear();
      this.phase = 'DEALING';
      const delay = this.options.timings.redeal ?? 1_200;
      this.timer = this.options.clock.setTimeout(() => {
        if (!this.hand || this.closed) return;
        this.actions = [];
        this.dealRound(this.pendingSeats);
        this.options.io.changed();
      }, delay);
    } else if (revealingKitty) {
      this.timer?.clear();
      this.phase = 'DEALING';
      const delay = this.options.timings.kittyReveal ?? 1_200;
      this.timer = this.options.clock.setTimeout(() => {
        if (!this.hand || this.hand.result || this.closed) return;
        if (this.hand.stage === 'doubling') {
          this.startDoubling();
        } else {
          this.phase = 'PLAYING';
          this.scheduleTurn();
        }
        this.options.io.changed();
      }, delay);
    } else if (turnChanged) {
      if (this.phase === 'DOUBLING') this.phase = 'PLAYING';
      this.scheduleTurn();
    }
  }

  private record(state: DdzState): void {
    if (this.saved) return;
    this.saved = true;
    const result = state.result!;
    const seats = state.players.map((p) => p.seat);
    const pot = Math.abs(result.deltas[result.landlordSeat]);
    const { savedOk, deltas } = this.saveHandResult({
      dealerSeat: result.landlordSeat,
      pot,
      cards: this.initialCards,
      seats,
      deltas: result.deltas,
    });
    this.lastSavedOk = savedOk;
    this.settleMessage = {
      winners: result.winners,
      pot: pot * this.baseStake,
      deltas: seats.map((seat) => ({ seat, delta: deltas[seat] })),
      hands: Object.entries(result.revealed).map(([seat, cards]) => ({
        seat: Number(seat),
        cards,
      })),
      meta: {
        landlordSeat: result.landlordSeat,
        bid: result.bid,
        multiplier: result.multiplier,
        bombCount: result.bombCount,
        ...(state.mode === 'rob' && { robCount: state.robCount }),
        ...((state.doubleEnabled || state.showEnabled || state.cap !== DEFAULT_RULES.ddzCap) && {
          multipliers: result.multipliers,
        }),
        ...(state.doubleEnabled && {
          doubles: Object.fromEntries(state.players.map((p) => [p.seat, p.double])),
        }),
        ...(state.showEnabled && { shown: state.shown }),
        ...(result.spring ? { spring: result.spring } : {}),
      },
    };
  }
}
