import { Label, Node, tween, Vec3 } from 'cc';
import { NN_PACING, nnHops } from '../shared/nn';
import { evaluateNn, NN_BET_CHOICES, NN_ROB_CHOICES, NN_SPECIAL_MULTIPLIERS, nnName, type NnHand } from '../shared/nn-evaluate';
import type { Card, NnMode, PublicPlayer, SettleMessage } from '../shared/protocol';
import { card, chipColor, decodeCards, fly } from '../widgets/pieces';
import { sfx } from '../widgets/sound';
import { badge, button, label, node, onTap, rect, reducedMotion, ring, THEME, type ButtonOptions } from '../widgets/ui';
import { TableView, type DockStatus, type SeatCards, type SeatSide } from './table';

const special = (hand: NnHand) => hand.type !== 'niu' || hand.niu === 10;

/** x offsets of five cards with a gap between the two groups of the split. */
function groupedXs(hand: NnHand, step: number, gap: number): number[] {
  const first = hand.type === 'niu' && !hand.niu ? 5 : hand.split[0].length;
  const spread = first < 5 ? gap : 0;
  return [0, 1, 2, 3, 4].map((i) => (i - 2) * step + (i >= first ? spread / 2 : -spread / 2));
}

export class NnView extends TableView {
  private cardsHandNo = 0;
  /** Cards in my last drawn hand, so that only a newly dealt fifth card flips. */
  private drawnCount = 0;
  private revealOrigin: number | null = null;
  private results = new Map<number, { result: SettleMessage; names: Map<number, string> }>();

  protected override topGameTag(): string {
    return this.state.nnBanker === 'fixed' ? '固定坐庄' : '抢庄牛牛';
  }

  protected override showPot(): boolean {
    return false;
  }

  protected override isTurnPhase(): boolean {
    return false;
  }

  protected override onHandChanged(handNo: number) {
    // The new hand may arrive before the state that announces it.
    if (this.cardsHandNo !== handNo) this.cards = null;
    this.settle = null;
    this.drawnCount = 0;
    this.revealOrigin = null;
  }

  protected override onGameMessage(type: string, payload: any): boolean {
    if (type !== 'hand') return false;
    this.cards = payload.cards;
    this.cardsHandNo = payload.handNo;
    this.render();
    return true;
  }

  protected override onStateChanged(previous: any, state: any) {
    // The settlement resend can precede the initial snapshot on reconnect.
    if (!previous && state.phase === 'SETTLING' && this.settle) this.recordHand(this.settle);
    if (!previous || document.hidden || reducedMotion()) return;
    if (state.nnBanker === 'fixed') {
      if (previous.phase === 'BETTING' && state.phase === 'DEALING') this.dealRounds(5);
    } else if (state.handNo > previous.handNo) this.dealRounds(4);
  }

  private dealRounds(rounds: number, only?: number[]) {
    const wide = this.isWide();
    const me = this.me();
    const players = this.players().filter((p) => p.status === 'active' && (!only || only.includes(p.seat)));
    let order = 0;
    for (let round = 0; round < rounds; round++) {
      for (const player of players) {
        const own = player.seat === me?.seat;
        const [x, y] = this.position(player.seat);
        const offset = round - (rounds - 1) / 2;
        const to: [number, number] = own ? [offset * (wide ? 58 : 74), this.handY()] : [x + offset * 10, y];
        const width = own ? (wide ? 54 : 64) : wide ? 30 : 36;
        fly(this.fx, `card:${width}`, (p) => card(p, 0, 0, width), this.potPos(), to,
          NN_PACING.flight / 1000, order++ * NN_PACING.dealStep / 1000,
          () => sfx.play('deal'), 180);
      }
    }
  }

  protected override animateAction(previous: any, state: any) {
    const before = (seat: number) => previous.players[String(seat)];
    let rob = false;
    let bet = false;
    for (const player of this.players()) {
      const prev = before(player.seat);
      if (!prev) continue;
      rob ||= player.bid >= 0 && prev.bid < 0;
      bet ||= player.double > 0 && !prev.double;
      if (player.open?.length === 5 && !prev.open?.length) {
        if (player.seat === this.me()?.seat && this.revealOrigin !== null && !reducedMotion()) continue;
        const hand = evaluateNn(decodeCards(player.open), state.nnMode as NnMode);
        sfx.play(special(hand) ? 'bigHand' : 'flip');
        if (special(hand)) this.burstSparkles(...this.position(player.seat), 14, THEME.goldBright);
      }
    }
    if (rob) sfx.play('bid');
    if (bet) sfx.play('chip');
    if (previous.phase !== 'BANKER' && state.phase === 'BANKER') this.announceBanker(state.dealerSeat);
  }

  /** A highlight hops between the tied robbers and stops on the banker. */
  private announceBanker(banker: number) {
    sfx.play('raise');
    if (reducedMotion()) return;
    const players = this.players().filter((p) => p.status === 'active');
    const top = Math.max(...players.map((p) => p.bid));
    const tied = players.filter((p) => p.bid === top).map((p) => p.seat);
    const radius = this.isWide() ? 46 : 54;
    const [bx, by] = this.position(banker);
    const halo = ring(this.fx, bx, by, radius, THEME.goldBright, 5, 255);
    let chain = tween(halo);
    if (tied.length > 1) {
      for (let i = 0; i < nnHops(tied.length); i++) {
        const [x, y] = this.position(tied[i % tied.length]);
        chain = chain.call(() => {
          halo.setPosition(x, y);
          sfx.play('tick');
        }).delay(NN_PACING.hop / 1000);
      }
    }
    chain
      .call(() => halo.setPosition(bx, by))
      .to(NN_PACING.pulse / 1000, { scale: new Vec3(1.25, 1.25, 1) }, { easing: 'quadOut' })
      .to(NN_PACING.pulse / 1000, { scale: new Vec3(1, 1, 1) })
      .delay(NN_PACING.hold / 1000)
      .call(() => halo.destroy())
      .start();
  }

  /** Losers pay the banker first, then the banker pays the winners. */
  protected override showWin({ deltas, meta }: SettleMessage) {
    if (document.hidden) return;
    sfx.play('win');
    if (reducedMotion() || meta?.banker === undefined) return;
    const wide = this.isWide();
    const banker = this.position(meta.banker);
    for (const { seat, delta } of deltas) {
      if (seat === meta.banker || !delta) continue;
      const seatPos = this.position(seat);
      const [from, to] = delta < 0 ? [seatPos, banker] : [banker, seatPos];
      for (let i = 0; i < 5; i++) {
        this.flyChip(wide ? 14 : 17, chipColor(Math.abs(delta)), [from[0] + (i - 2) * 9, from[1]], to,
          0.52, (delta > 0 ? 0.55 : 0) + i * 0.05, 90 + i * 24);
      }
    }
    const mine = this.me()?.seat;
    if ((deltas.find((d) => d.seat === mine)?.delta ?? 0) > 0) {
      this.burstSparkles(...this.position(mine), 16, THEME.goldBright);
    }
  }

  private handBadge(parent: Node, hand: NnHand, x: number, y: number, size: number) {
    const text = `${nnName(hand)} ×${hand.multiplier}`;
    const strong = special(hand);
    return badge(parent, text, x, y, {
      fill: strong ? '#6e1d19' : hand.niu >= 7 ? '#16523d' : THEME.panel,
      textFill: hand.niu || strong ? THEME.goldBright : THEME.muted,
      border: strong || hand.niu >= 7 ? THEME.gold : THEME.border,
      size,
      width: text.length * size + 20,
      height: size + 10,
    });
  }

  private settledCards(seat: number): Card[] | undefined {
    return this.settle?.hands.find((h) => h.seat === seat)?.cards;
  }

  private canShow(me: any) {
    return this.state.nnBanker === 'fixed' && this.state.phase === 'PLAYING' &&
      me?.status === 'active' && !me.open?.length;
  }

  private reveal(index: number) {
    if (this.blocked || !this.canShow(this.me())) return;
    this.revealOrigin = index;
    if (sfx.vibration && typeof navigator !== 'undefined') navigator.vibrate?.(16);
    this.submit('show');
  }

  protected override renderHand() {
    const wide = this.isWide();
    const hy = this.handY();
    const me = this.me();
    const { phase, handNo, nnMode } = this.state;
    const width = wide ? 84 : 112;
    const step = wide ? 58 : 74;
    if (this.canShow(me)) {
      const key = `backs:${wide}:${handNo}`;
      if (key === this.drawnHand) return;
      this.drawnHand = key;
      this.hand.destroyAllChildren();
      for (let i = -2; i <= 2; i++) {
        onTap(card(this.hand, i * step, hy, width), () => this.reveal(i + 2));
      }
      return;
    }
    const cards = me ? this.seatCards(me).shown ?? this.cards : null;
    // Only hide the opening deal; keep all four cards visible during the fifth.
    const visible = cards && me.status === 'active' && phase !== 'WAITING' && phase !== 'ENDED' &&
      !(phase === 'DEALING' && !this.dealingFifth());
    const key = visible ? JSON.stringify([wide, cards, handNo]) : '';
    if (key === this.drawnHand) return;
    this.drawnHand = key;
    this.hand.destroyAllChildren();
    if (!visible) return;

    const hand = cards.length === 5 ? evaluateNn(cards, nnMode as NnMode) : null;
    const ordered = hand ? [...hand.split[0], ...hand.split[1]] : cards;
    const xs = hand ? groupedXs(hand, step, wide ? 34 : 40) : ordered.map((_, i) => (i - 1.5) * step);
    const fifth = cards.length === 5 && this.drawnCount === 4 && !reducedMotion() ? cards[4] : null;
    const origin = hand && phase === 'PLAYING' && !this.drawnCount && !reducedMotion() && !document.hidden
      ? this.revealOrigin : null;
    this.drawnCount = cards.length;

    const fan = node(this.hand, 0, hy);
    let lastFlip = 0;
    let soundedDelay = -1;
    ordered.forEach((face, i) => {
      const flips = origin !== null || (fifth !== null && face.rank === fifth.rank && face.suit === fifth.suit);
      const x = origin === null ? xs[i] : (i - 2) * step;
      const shown = card(fan, x, 0, width, flips ? undefined : face);
      if (!flips) return;
      const delay = origin === null ? 0 : Math.abs(i - origin) * 0.085;
      const lift = origin === null ? 0 : width * 0.2;
      lastFlip = Math.max(lastFlip, delay);
      // The back and the face share one slot, so the overlap order of the fan is kept.
      const slot = shown.getSiblingIndex();
      tween(shown)
        .delay(delay)
        .to(0.16, { position: new Vec3(x, lift, 0), scale: new Vec3(0, 1.08, 1) }, { easing: 'quadIn' })
        .call(() => {
          if (!fan.isValid) return;
          shown.destroy();
          const front = card(fan, x, lift, width, face);
          front.setSiblingIndex(slot);
          front.setScale(0, 1.08, 1);
          tween(front).to(0.2, { position: new Vec3(xs[i], 0, 0), scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
          // Cards equally far from the tap flip together, with one sound.
          if (delay > soundedDelay) {
            sfx.play(delay ? 'deal' : 'flip');
            soundedDelay = delay;
          }
        })
        .start();
    });

    if (hand) {
      const rank = this.handBadge(this.hand, hand, 0, hy - (wide ? 76 : 104), wide ? 18 : 22);
      if (fifth || origin !== null) {
        rank.setScale(0, 0, 1);
        tween(rank).delay(lastFlip + 0.4).call(() => {
          if (origin === null || !special(hand) || document.hidden) return;
          sfx.play('bigHand');
          this.burstSparkles(0, hy, 14, THEME.goldBright);
        }).to(0.2, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
      }
    }
  }

  protected override seatCards(player: any): SeatCards {
    const shown = this.settledCards(player.seat) ??
      (player.open?.length === 5 ? decodeCards(player.open) : undefined);
    return {
      shown,
      backs: !shown && player.status === 'active' && this.state.phase !== 'WAITING',
      count: player.cardCount,
    };
  }

  protected override drawSeatCards(layer: Node, { shown, backs, count = 0 }: SeatCards, side: SeatSide, y: number, wide: boolean) {
    if (!shown && !backs) return;
    const inward = side === 'left' ? 1 : side === 'right' ? -1 : 0;
    const cx = inward * (wide ? (shown ? 134 : 104) : shown ? 124 : 112);
    const cy = side === 'top' ? (wide ? -110 : -136) : !wide && Math.abs(y - 170) < 30 ? 64 : 4;
    const width = wide ? 40 : 42;
    const step = wide ? 27 : 26;
    if (shown) {
      const hand = evaluateNn(shown, this.state.nnMode as NnMode);
      const ordered = [...hand.split[0], ...hand.split[1]];
      const xs = groupedXs(hand, step, 8);
      ordered.forEach((face, i) => card(layer, cx + xs[i], cy, width, face));
      this.handBadge(layer, hand, cx, cy - (wide ? 36 : 40), wide ? 15 : 18);
    } else {
      // The top seat has its plate below it, so its backs sit beside the avatar.
      const bx = side === 'top' ? (wide ? -96 : -112) : cx;
      const by = side === 'top' ? 0 : cy;
      for (let i = 0; i < count; i++) {
        card(layer, bx + (i - (count - 1) / 2) * (wide ? 11 : 13), by, wide ? 26 : 29);
      }
    }
  }

  protected override extraSeatMarksKey(player: PublicPlayer): unknown {
    return [player.acted, player.bid, player.double, this.state.dealerSeat, this.state.nnStreak];
  }

  protected override drawExtraSeatMarks(layer: Node, player: PublicPlayer, r: number, wide: boolean) {
    const { phase, dealerSeat } = this.state;
    if (phase === 'WAITING' || player.status !== 'active') return;
    let text = '';
    if (phase === 'BIDDING' && player.acted) text = '已选';
    else if (phase === 'BANKER') text = player.bid ? `抢 ×${player.bid}` : '不抢';
    else if (player.seat === dealerSeat && this.state.nnBanker === 'fixed') {
      text = this.state.nnStreak > 1 ? `连庄${this.state.nnStreak}局` : '庄 ×1';
    }
    else if (player.seat === dealerSeat) text = `庄 ×${player.bid || 1}`;
    else if (phase === 'BETTING' && player.acted) text = '已下注';
    else if (phase === 'BETTING' && this.state.nnBanker !== 'fixed') text = player.bid ? `抢 ×${player.bid}` : '不抢';
    else if (player.double) text = `下注 ×${player.double}`;
    const side = this.slot(player.seat).side;
    // The settlement score takes the place above the avatar.
    if (!text || (phase === 'SETTLING' && side !== 'top')) return;
    const size = wide ? 15 : 18;
    const width = text.length * size + 14;
    const [x, y] = side === 'top' ? [r + width / 2 + 4, 0] : [0, r + (wide ? 18 : 24)];
    const banker = player.seat === dealerSeat;
    badge(layer, text, x, y, {
      fill: banker ? '#7c2019' : '#4a310c',
      textFill: THEME.goldBright,
      border: banker ? THEME.goldBright : THEME.goldDim,
      size,
      width,
      height: wide ? 24 : 28,
    });
  }

  protected override seatStatusBadge(player: any, wide: boolean): ReturnType<TableView['seatStatusBadge']> {
    if (player.online && !player.trustee) return super.seatStatusBadge(player, wide);
    return {
      text: player.trustee ? '托管' : '离线',
      fill: '#222a27',
      textFill: THEME.muted,
      border: THEME.muted,
      size: wide ? 16 : 20,
      height: wide ? 26 : 32,
    };
  }

  private dealingFifth() {
    return this.state.nnBanker !== 'fixed' && this.players().some((p) => p.double > 0);
  }

  private settlementCaption() {
    const { nnNextSeat, dealerSeat, players } = this.state;
    if (!(nnNextSeat >= 0)) return super.settleText();
    const left = Math.max(0, Math.ceil((this.settleEndsAt - Date.now()) / 1000));
    const name = players[String(nnNextSeat)]?.nickname ?? `${nnNextSeat + 1}号`;
    const shortName = [...name].length > 5 ? [...name].slice(0, 4).join('') + '…' : name;
    const open = players[String(dealerSeat)]?.open;
    const hand = open?.length === 5 ? evaluateNn(decodeCards(open), this.state.nnMode) : null;
    const reason = nnNextSeat === dealerSeat ? '有牛连庄'
      : `${hand?.type === 'niu' && !hand.niu ? '无牛，' : ''}${shortName}接庄`;
    return `${reason} · ${left}s`;
  }

  private bankerReason() {
    const highest = this.state.players[String(this.state.dealerSeat)].bid;
    if (!highest) return '无人抢庄，随机定庄 ×1';
    const count = this.players().filter((p) => p.bid === highest).length;
    return count > 1 ? `${count} 人抢 ×${highest}，随机定庄` : `抢庄成功 ×${highest}`;
  }

  protected override renderCenterExtra(waiting: boolean, potX: number, potY: number, wide: boolean) {
    const { phase, dealerSeat } = this.state;
    const settling = phase === 'SETTLING';
    const eligible = this.players().filter((p) =>
      p.status === 'active' && (phase !== 'BETTING' || p.seat !== dealerSeat));
    const done = eligible.filter((p) => p.acted).length;
    const progress = `${done}/${eligible.length}`;
    const fifth = phase === 'DEALING' && this.dealingFifth();
    this.part(this.center, 'status', waiting ? null : [phase, dealerSeat, progress, fifth, this.state.nnNextSeat], (layer) => {
      if (waiting) return;
      const text = settling
        ? this.settlementCaption()
        : phase === 'BIDDING'
          ? `抢庄  ${progress}`
          : phase === 'BANKER'
            ? this.bankerReason()
            : phase === 'BETTING'
              ? `闲家下注  ${progress}`
              : phase === 'PLAYING'
                ? '亮牌'
                : fifth ? '补发第 5 张…' : '发牌中…';
      const pill = badge(layer, text, potX, potY, {
        fill: THEME.panel,
        textFill: settling ? THEME.goldBright : THEME.text,
        border: settling ? THEME.gold : THEME.border,
        size: wide ? 20 : 24,
        width: Math.max(wide ? 180 : 220, text.length * (wide ? 19 : 23) + 46),
        height: wide ? 40 : 48,
        alpha: 225,
      });
      if (!settling) return;
      const caption = pill.getComponentInChildren(Label)!;
      return () => { caption.string = this.settlementCaption(); };
    });
  }

  private choices(me: any): { name: string; text: string; run(): void }[] {
    const { phase, dealerSeat } = this.state;
    if (phase === 'BIDDING' && !me.acted) {
      return NN_ROB_CHOICES.map((score) => ({
        name: `rob${score}`,
        text: score ? `抢 ×${score}` : '不抢',
        run: () => this.submit('rob', { score }),
      }));
    }
    if (phase === 'BETTING' && me.seat !== dealerSeat && !me.acted) {
      return NN_BET_CHOICES.map((factor) => ({
        name: `bet${factor}`,
        text: `×${factor}`,
        run: () => this.submit('bet', { factor }),
      }));
    }
    return [];
  }

  protected override actionBar(me: any, _myTurn: boolean, wide: boolean): { status: DockStatus; buttons: ButtonOptions[] } {
    const { phase, dealerSeat } = this.state;
    const choices = this.choices(me);
    const timed = phase === 'BIDDING' || phase === 'BETTING' || (phase === 'PLAYING' && this.state.deadline > 0);
    let text = '';
    if (phase === 'BIDDING') text = choices.length ? '选择抢庄倍数 · 超时不抢' : '已选择 · 等待揭晓庄家';
    else if (phase === 'BANKER') {
      const banker = this.state.players[String(dealerSeat)];
      text = `${me.seat === dealerSeat ? '你' : banker.nickname}坐庄 ×${banker.bid || 1}`;
    }
    else if (phase === 'BETTING') {
      const rob = Math.max(1, this.state.players[String(dealerSeat)].bid);
      text = choices.length ? `庄 ×${rob} · 超时下注 ×1` : me.seat === dealerSeat ? `你是庄家 ×${rob} · 等待闲家下注` : '已下注 · 等待其他闲家';
    }
    else if (phase === 'PLAYING' && timed) text = this.canShow(me) ? '点按手牌开牌 · 超时自动开牌' : '已开牌 · 等待其他玩家';
    else if (phase === 'SETTLING') text = '本局结算中…';

    const step = wide ? 164 : 141;
    return {
      status: {
        text,
        fill: choices.length ? THEME.goldBright : THEME.muted,
        countdown: timed,
        y: choices.length ? undefined : 0,
        size: choices.length ? undefined : wide ? 21 : 26,
      },
      buttons: choices.map((choice, i) => ({
        name: choice.name,
        text: choice.text,
        hotkey: String(i + 1),
        x: (i - (choices.length - 1) / 2) * step,
        y: wide ? -10 : -14,
        width: wide ? 152 : 132,
        height: wide ? 56 : 92,
        radius: wide ? 13 : 17,
        size: wide ? 23 : 29,
        fill: choice.name === 'rob0' ? THEME.panelSoft : THEME.primary,
        border: choice.name === 'rob0' ? THEME.border : THEME.goldBright,
        onClick: choice.run,
      })),
    };
  }

  /** The center keeps the next-hand timer; the dock explains my score. */
  protected override settleText() {
    if (this.settle?.saveFailed) return '本局保存失败，积分未变动';
    const seat = this.me()?.seat;
    const meta = this.settle?.meta;
    const delta = this.settle?.deltas.find((d) => d.seat === seat)?.delta;
    if (!meta?.hands || !meta.bets || meta.banker === undefined || delta === undefined) {
      return super.settleText();
    }
    const score = `${delta > 0 ? '+' : ''}${delta} 分`;
    if (seat === meta.banker) {
      const opponents = this.settle!.deltas.filter((d) => d.seat !== seat);
      const wins = opponents.filter((d) => d.delta < 0).length;
      return `坐庄 ×${meta.robMultiplier} · ${wins} 胜 ${opponents.length - wins} 负 · 合计 ${score}`;
    }
    const winner = meta.hands[delta > 0 ? seat : meta.banker];
    return `${score} · 底分 ${this.state.baseStake} × 庄 ${meta.robMultiplier} × 注 ${meta.bets[seat]} × ${winner.multiplier}（${nnName(winner)}）`;
  }

  protected override handleGameKey(code: string, key: string, me: any): boolean {
    if (me.status !== 'active') return false;
    if (this.canShow(me) && (code === 'Space' || key === 'Enter')) {
      this.reveal(2);
      return true;
    }
    const choices = this.choices(me);
    const choice = choices.length === 1
      ? code === 'Space' || key === 'Enter' ? choices[0] : undefined
      : choices[Number(key) - 1];
    if (!choice) return false;
    sfx.unlock();
    sfx.play('tap');
    choice.run();
    return true;
  }

  protected override recordHand(result: SettleMessage) {
    const handNo = this.state?.handNo;
    if (!handNo || this.results.has(handNo)) return;
    this.results.set(handNo, {
      result,
      names: new Map(this.players().map((p) => [p.seat, p.nickname])),
    });
    super.recordHand(result);
  }

  protected override drawHistoryLog(modal: Node, top: number, wide: boolean) {
    const log = node(modal, 0, top);
    const size = wide ? 18 : 21;
    const mine = this.me()?.seat;
    const pageSize = 4;
    const pages = Math.ceil(this.history.length / pageSize);
    const score = (row: Node, delta: number) => {
      label(row, delta > 0 ? `+${delta}` : String(delta), 273, 0, size,
        delta < 0 ? THEME.coral : THEME.goldBright, { align: 'right', bold: true, maxWidth: 82 });
    };
    const draw = (page: number, selected?: number) => {
      log.destroyAllChildren();
      const nav = (text: string, x: number, onClick: () => void) => button(log, {
        name: `history${x}`, text, x, y: -5, width: 106, height: 44, size, onClick,
        fill: THEME.panelSoft, border: THEME.goldDim,
      });
      if (selected !== undefined) {
        const { result, names } = this.results.get(selected)!;
        const meta = result.meta!;
        const banker = meta.banker!;
        const title = result.saveFailed ? '保存失败，未计分' : `底分 ${this.state.baseStake} · 庄 ×${meta.robMultiplier}`;
        label(log, `第 ${selected} 局   ${title}`, -280, -5, size, THEME.gold, { align: 'left' });
        nav('返回列表', 233, () => draw(page));
        result.deltas.forEach(({ seat, delta }, i) => {
          const isBanker = seat === banker;
          const hand = meta.hands![seat];
          const y = -(wide ? 54 : 68) - i * (wide ? 42 : 56);
          const row = rect(log, 0, y, 576, wide ? 40 : 52, isBanker ? '#4a310c' : THEME.panelSoft, 8);
          label(row, names.get(seat) ?? `座位${seat + 1}`, -276, 0, size, THEME.text,
            { align: 'left', maxWidth: 104 });
          label(row, isBanker ? '庄' : `注 ×${meta.bets![seat]}`, -135, 0, size, THEME.goldBright);
          result.hands.find((h) => h.seat === seat)!.cards.forEach((face, j) =>
            card(row, -74 + j * 28, 0, wide ? 26 : 28, face));
          label(row, `${nnName(hand)} ×${hand.multiplier}`, 126, 0, size, THEME.text, { maxWidth: 126 });
          if (!result.saveFailed) score(row, delta);
        });
        return;
      }
      if (!pages) {
        label(log, '完成首局后可查看庄闲明细', 0, -110, size, THEME.muted);
        return;
      }
      label(log, `点按查看明细   ${page + 1}/${pages}`, -280, -5, size, THEME.gold, { align: 'left' });
      if (page > 0) nav('上一页', 112, () => draw(page - 1));
      if (page + 1 < pages) nav('下一页', 233, () => draw(page + 1));
      this.history.slice(page * pageSize, (page + 1) * pageSize).forEach(({ handNo, myDelta }, i) => {
        const { result, names } = this.results.get(handNo)!;
        const meta = result.meta!;
        const banker = meta.banker!;
        const hand = meta.hands![mine];
        const y = -(wide ? 62 : 80) - i * (wide ? 62 : 84);
        const row = rect(log, 0, y, 576, wide ? 54 : 72, THEME.panelSoft, 12);
        label(row, `第 ${handNo} 局`, -274, 0, size, THEME.goldBright, { align: 'left' });
        label(row, `庄：${mine === banker ? '自己' : names.get(banker)} ×${meta.robMultiplier}`,
          -184, 0, size, THEME.text, { align: 'left', maxWidth: 208 });
        const summary = result.saveFailed ? '保存失败，未计分' : hand ? `${nnName(hand)} ×${hand.multiplier}` : '旁观';
        label(row, summary, 40, 0, size, result.saveFailed ? THEME.coral : THEME.text, { align: 'left', maxWidth: 148 });
        if (hand && !result.saveFailed) score(row, myDelta);
        onTap(row, () => draw(page, handNo));
      });
    };
    draw(0);
    return true;
  }

  protected override ruleLines(): { text: string; highlight?: boolean }[] {
    const special = NN_SPECIAL_MULTIPLIERS[this.state.nnMode as NnMode];
    return [
      { text: '凑牛：3 张和为 10 的倍数，余下 2 张的个位即牛几' },
      {
        text: this.state.nnMode === 'crazy'
          ? '疯狂倍数：无牛 ×1 · 牛几即几倍 · 牛牛 ×10'
          : '经典倍数：牛六及以下 ×1 · 牛七八 ×2 · 牛九 ×3 · 牛牛 ×4',
        highlight: true,
      },
      { text: `五小牛 ×${special.wuxiao} > 炸弹牛 ×${special.bomb} > 五花牛 ×${special.wuhua} > 牛牛` },
      { text: '同牌型比最大单张，再比花色 ♠ > ♥ > ♣ > ♦' },
      { text: this.state.nnBanker === 'fixed'
        ? `首局${this.state.nnFirst === 'host' ? '房主' : '随机'}坐庄 ×1，有牛连庄，无牛顺时针换庄`
        : '输赢 = 底分 × 抢庄 × 下注 × 赢家牌型倍数' },
    ];
  }
}
