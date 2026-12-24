import { Label, Node, tween, Vec3 } from 'cc';
import { holdemOptions } from '../shared/holdem';
import { bestFiveHoldem } from '../shared/holdem-evaluate';
import type { Card } from '../shared/protocol';
import { getViewport } from '../widgets/layout';
import { card, chipColor, decodeBoard, holdemRankInfo } from '../widgets/pieces';
import { quality } from '../widgets/quality';
import { sfx } from '../widgets/sound';
import { showdownEquity } from './holdem-equity';
import {
  backdrop,
  badge,
  button,
  input,
  label,
  node,
  panel,
  rect,
  slider,
  THEME,
  type ButtonOptions,
  type SliderHandle,
} from '../widgets/ui';
import {
  LANDSCAPE_OPPONENTS,
  PORTRAIT_OPPONENTS,
  TableView,
  type DockStatus,
  type SeatCards,
  type SeatSide,
  type SeatSlot,
  type TableActions,
} from './table';

const PORTRAIT_3_OPPONENTS: SeatSlot[] = [
  { x: -282, y: 250, side: 'left' },
  { x: 0, y: 472, side: 'top' },
  { x: 282, y: 250, side: 'right' },
];

export class HoldemView extends TableView {
  private readonly boardLayer: Node;
  private readonly raiseLayer: Node;

  private cardsHandNo = 0;
  private revealedHands: { seat: number; cards: Card[] }[] = [];
  private revealedHandNo = 0;
  private equityKey = '';
  private equity?: Map<number, number>;
  private holeDealtHandNo = 0;
  private drawnBoard = '';
  private bestFive: Card[] = [];
  private lastEpic = '';
  private prevBoardLen = 0;
  private prevBoardHandNo = 0;
  private skipBoardAnim = true;

  private preAction: 'check' | 'checkFold' | null = null;
  private raiseOpen = false;
  private raiseAmount = 0;
  private raiseMin = 0;
  private raiseMax = 0;
  private raiseSlider: SliderHandle | null = null;
  private raiseConfirmLabel: Label | null = null;
  private raiseInput: ReturnType<typeof input> | null = null;
  private pendingBet: (() => void) | null = null;
  private readonly presets = [
    { name: 'thirdPot', text: '1/3 池', ratio: 1 / 3 },
    { name: 'halfPot', text: '1/2 池', ratio: 1 / 2 },
    { name: 'threeQuarterPot', text: '3/4 池', ratio: 3 / 4 },
    { name: 'fullPot', text: '满池', ratio: 1 },
    { name: 'allInPreset', text: '全下', ratio: null },
  ];

  constructor(root: Node, actions: TableActions) {
    super(root, actions);
    // Dedicated board layer so card-flip animations are not interrupted by seat/HUD renders.
    this.boardLayer = node(root, 0, 0, 0, 0, 'layer-board');
    this.boardLayer.setSiblingIndex(this.stage.getSiblingIndex() + 1);
    // Dedicated raise panel layer so online/offline re-renders never interrupt slider dragging.
    this.raiseLayer = node(root, 0, 0, 0, 0, 'layer-raise');
    this.raiseLayer.setSiblingIndex(this.menuLayer.getSiblingIndex() + 1);
  }

  override refresh() {
    this.drawnBoard = '';
    this.skipBoardAnim = true;
    super.refresh();
  }

  override setOffline() {
    this.closeRaise(false);
    super.setOffline();
  }

  override relayout() {
    const wasRaiseOpen = this.raiseOpen;
    const savedAmount = this.raiseAmount;
    this.closeRaise(false);
    super.relayout();
    if (wasRaiseOpen) {
      this.openRaise(savedAmount);
    }
  }

  override resync() {
    this.preAction = null;
    this.lastEpic = '';
    this.cardsHandNo = 0;
    this.revealedHands = [];
    this.revealedHandNo = 0;
    this.holeDealtHandNo = 0;
    this.drawnBoard = '';
    this.prevBoardLen = 0;
    this.prevBoardHandNo = 0;
    this.skipBoardAnim = true;
    this.closeRaise(false);
    this.boardLayer.destroyAllChildren();
    super.resync();
  }

  protected override cardsPerPlayer(): number {
    return 2;
  }

  protected override potPos(): [number, number] {
    return this.isWide() ? [0, 102] : [0, 250];
  }

  protected override handY(): number {
    // In landscape the second board needs a little of the hand's space.
    if (this.isWide()) return this.state?.board2?.length ? -140 : -126;
    return -246 - getViewport().edge;
  }

  protected override opponentSlots(count: number, wide: boolean): SeatSlot[] {
    if (!wide && count === 3) return PORTRAIT_3_OPPONENTS;
    return (wide ? LANDSCAPE_OPPONENTS : PORTRAIT_OPPONENTS)[count];
  }

  protected override beforeRender() {
    this.renderBoard(this.isWide());
    const { phase, handNo, board = [], board2 = [] } = this.state;
    if (phase !== 'DEALING' || !handNo || this.revealedHandNo !== handNo || !this.revealedHands.length) {
      this.equityKey = '';
      this.equity = undefined;
      return;
    }
    const players = this.players();
    const viewer = this.me()?.seat;
    const key = JSON.stringify([handNo, board, board2, this.revealedHands, viewer, players.map((p) => [p.seat, p.status])]);
    if (key !== this.equityKey) {
      this.equityKey = key;
      this.equity = showdownEquity(players, viewer, this.revealedHands, board, board2);
      // Run twice, each board is worth half of the pot.
      if (this.equity && board2.length) {
        const second = showdownEquity(players, viewer, this.revealedHands, board2, board)!;
        for (const [seat, share] of this.equity) this.equity.set(seat, (share + second.get(seat)!) / 2);
      }
    }
  }

  protected override onHandChanged(handNo: number) {
    // Keep cards/reveals if their message already arrived before the new RoomState patch.
    if (this.cardsHandNo !== handNo) this.cards = null;
    if (this.revealedHandNo !== handNo) this.revealedHands = [];
    this.settle = null;
    this.foldConfirmUntil = 0;
  }

  protected override onStateChanged(previous: any, state: any) {
    if (!previous) {
      // First state after join/resync: show current board without replaying flip animations.
      this.skipBoardAnim = true;
      this.prevBoardLen = (state.board ?? []).length;
      this.prevBoardHandNo = state.handNo ?? 0;
      if (state.phase !== 'WAITING' && state.phase !== 'ENDED') {
        this.holeDealtHandNo = state.handNo ?? 0;
      }
    } else if (previous.handNo !== state.handNo) {
      this.prevBoardLen = 0;
      this.prevBoardHandNo = state.handNo ?? 0;
      this.skipBoardAnim = false;
    } else {
      this.skipBoardAnim = false;
    }

    if (
      state.handNo > 0 &&
      (state.phase === 'BETTING' ||
        state.phase === 'SETTLING' ||
        (state.board?.length ?? 0) > 0 ||
        this.revealedHandNo === state.handNo)
    ) {
      this.holeDealtHandNo = state.handNo;
    }

    if (!previous || previous.turnSeq !== state.turnSeq || state.phase !== 'BETTING') {
      if (this.raiseOpen || this.pendingBet) this.closeRaise(false);
    }

    if (!this.preAction) return;
    const me = this.me();
    if (
      !previous ||
      previous.handNo !== state.handNo ||
      previous.board?.length !== state.board?.length ||
      state.phase !== 'BETTING' ||
      me?.status !== 'active' ||
      !me.online
    ) {
      this.preAction = null;
      return;
    }

    const { canCheck, callAmount } = this.myOptions();
    if (state.turnSeat !== me.seat) {
      if (!canCheck && this.preAction === 'check') this.preAction = null;
      return;
    }
    const pending = this.preAction;
    this.preAction = null;
    if (canCheck) this.play('check');
    else if (pending === 'checkFold' && callAmount > 0) this.play('fold');
  }

  protected override onGameMessage(type: string, payload: any): boolean {
    if (type === 'hand') {
      this.cards = payload.cards;
      this.cardsHandNo = payload.handNo ?? this.state?.handNo ?? 0;
      this.render();
      return true;
    }
    if (type === 'reveal') {
      this.revealedHands = payload.hands ?? [];
      this.revealedHandNo = payload.handNo ?? this.state?.handNo ?? 0;
      if (this.revealedHandNo > 0) this.holeDealtHandNo = this.revealedHandNo;
      sfx.play('flip');
      this.render();
      return true;
    }
    return false;
  }

  protected override setMenu(menu: TableView['menu']) {
    if (menu && (this.raiseOpen || this.pendingBet)) this.closeRaise(false);
    super.setMenu(menu);
  }

  private bettingView() {
    return {
      currentBet: this.state?.currentBet ?? 0,
      minRaise: this.state?.minRaise ?? this.state?.bigBlind,
      players: this.players(),
    };
  }

  private myOptions() {
    const me = this.me();
    if (!me || !this.state) {
      return { canCheck: false, callAmount: 0, canRaise: false, minRaiseTo: 0, maxRaiseTo: 0 };
    }
    return holdemOptions(this.bettingView(), me.seat);
  }

  private quickRaiseAmount(ratio: number | null): number {
    if (ratio === null) return this.raiseMax;
    const opts = this.myOptions();
    const pot = this.state?.pot ?? 0;
    const currentBet = this.state?.currentBet ?? 0;
    const raw = currentBet + Math.floor((pot + opts.callAmount) * ratio);
    return Math.max(opts.minRaiseTo, Math.min(opts.maxRaiseTo, raw));
  }

  private setRaiseAmount(value: number, typing = false) {
    if (typing && (!Number.isInteger(value) || value < this.raiseMin || value > this.raiseMax)) {
      if (this.raiseConfirmLabel) this.raiseConfirmLabel.string = `请输入 ${this.raiseMin}–${this.raiseMax}`;
      return;
    }
    const clamped = Math.max(this.raiseMin, Math.min(this.raiseMax, Math.round(value)));
    if (!typing && this.raiseInput) this.raiseInput.string = String(clamped);
    this.raiseAmount = clamped;
    this.raiseSlider?.setValue(clamped);
    if (this.raiseConfirmLabel?.isValid) {
      this.raiseConfirmLabel.string =
        clamped >= this.raiseMax ? `全下 ${clamped}` : `加注到 ${clamped}`;
    }
  }

  private openRaise(initialAmount?: number) {
    const me = this.me();
    if (!me || this.state?.phase !== 'BETTING' || this.state.turnSeat !== me.seat) return;
    const opts = this.myOptions();
    if (!opts.canRaise) return;

    this.menu = '';
    this.raiseOpen = true;
    this.raiseMin = opts.minRaiseTo;
    this.raiseMax = opts.maxRaiseTo;
    this.raiseAmount =
      initialAmount !== undefined
        ? Math.max(opts.minRaiseTo, Math.min(opts.maxRaiseTo, Math.round(initialAmount)))
        : opts.minRaiseTo;

    this.buildRaisePanel();
    this.render();
  }

  private closeRaise(redraw = true) {
    if (!this.raiseOpen && this.raiseLayer.children.length === 0) return;
    this.raiseOpen = false;
    this.raiseSlider = null;
    this.raiseConfirmLabel = null;
    this.raiseInput = null;
    this.pendingBet = null;
    this.raiseLayer.destroyAllChildren();
    if (redraw) this.render();
  }

  private confirmRaise() {
    if (!this.raiseOpen || !this.raiseInput) return;
    const text = this.raiseInput.string.trim();
    if (!/^\d+$/.test(text) || Number(text) !== this.raiseAmount) {
      this.raiseInput.focus();
      return;
    }
    this.play('raise', { amount: this.raiseAmount });
  }

  protected override play(type: string, payload: { amount?: number } = {}) {
    const me = this.me();
    if (this.blocked || this.pendingBet || !me || this.state?.phase !== 'BETTING' || this.state.turnSeat !== me.seat) return;
    const opts = this.myOptions();
    const amount = payload.amount ?? 0;
    if (type === 'raise' && (!opts.canRaise || !Number.isInteger(amount) || amount < opts.minRaiseTo || amount > opts.maxRaiseTo)) return;

    const cost = type === 'raise' ? amount - me.streetBet : opts.callAmount;
    const allIn = cost >= me.stack;
    this.closeRaise(false);
    const highRaise = type === 'raise' && cost >= me.stack / 2;
    if (!highRaise && !(type === 'call' && allIn)) {
      super.play(type, payload);
      return;
    }

    const { handNo, turnSeq } = this.state;
    const confirm = () => {
      if (this.pendingBet !== confirm) return;
      this.closeRaise(false);
      if (this.state.handNo !== handNo || this.state.turnSeq !== turnSeq ||
          this.state.phase !== 'BETTING' || this.state.turnSeat !== me.seat) return;
      super.play(type, payload);
    };
    this.pendingBet = confirm;
    const cancel = () => this.closeRaise(true);
    backdrop(this.raiseLayer, 165, cancel);
    const box = panel(this.raiseLayer, 0, 0, 520, 234, { fill: THEME.panel, border: THEME.gold, radius: 24 });
    const title = type === 'call' ? '跟注全下' : allIn ? `全下到 ${amount}` : `加注到 ${amount}`;
    label(box, `确认${title}？`, 0, 66, 30, THEME.goldBright, { bold: true, maxWidth: 476 });
    label(box, `投入 ${cost}  ·  剩余 ${me.stack - cost}`, 0, 16, 23, THEME.text, { maxWidth: 476 });
    button(box, {
      name: 'cancelBet', text: '取消', hotkey: 'Esc', x: -122, y: -58,
      width: 220, height: 68, size: 24, onClick: cancel,
    });
    button(box, {
      name: 'confirmBet', text: allIn ? '确认全下' : '确认加注', hotkey: 'Y', x: 122, y: -58,
      width: 220, height: 68, size: 24, fill: THEME.danger, onClick: confirm,
    });
  }

  private buildRaisePanel() {
    this.raiseLayer.destroyAllChildren();
    const wide = this.isWide();
    const trayY = wide ? -210 : -424 - getViewport().edge;
    const trayW = wide ? 860 : 696;
    const trayH = wide ? 92 : 162;

    backdrop(this.raiseLayer, 65, () => this.closeRaise(true));

    const tray = panel(this.raiseLayer, 0, trayY, trayW, trayH, {
      fill: THEME.panel,
      alpha: 250,
      radius: wide ? 20 : 24,
      border: THEME.gold,
      borderAlpha: 220,
    });

    this.presets.forEach((preset, i) => {
      button(tray, {
        name: preset.name,
        text: preset.text,
        hotkey: String(i + 1),
        x: wide ? -380 + i * 78 : (i - 2) * 134,
        y: wide ? 0 : 38,
        width: wide ? 70 : 124,
        height: wide ? 62 : 60,
        radius: 14,
        size: wide ? 17 : 24,
        fill: THEME.panelSoft,
        border: THEME.border,
        onClick: () => this.setRaiseAmount(this.quickRaiseAmount(preset.ratio)),
      });
    });

    const y = wide ? 0 : -38;
    this.raiseSlider = slider(tray, {
      name: 'raiseSlider',
      x: wide ? 56 : -180,
      y,
      width: wide ? 162 : 290,
      height: wide ? 52 : 60,
      min: this.raiseMin,
      max: this.raiseMax,
      step: this.state.bigBlind,
      value: this.raiseAmount,
      onChange: (val) => this.setRaiseAmount(val),
    });
    const field = input(tray, {
      name: 'raiseAmount',
      value: String(this.raiseAmount),
      placeholder: '金额',
      numeric: true,
      maxLength: 9,
      x: wide ? 194 : 42,
      y,
      width: wide ? 94 : 130,
      height: wide ? 58 : 62,
      fontSize: wide ? 20 : 24,
    });
    this.raiseInput = field;
    field.node.on('text-changed', () => {
      const text = field.string.trim();
      this.setRaiseAmount(/^\d+$/.test(text) ? Number(text) : NaN, true);
    });
    const confirmBtn = button(tray, {
      name: 'confirmRaise',
      text: '加注到',
      hotkey: 'Enter',
      x: wide ? 333 : 224,
      y,
      width: wide ? 164 : 212,
      height: 62,
      radius: 15,
      size: wide ? 20 : 24,
      fill: THEME.primary,
      border: THEME.goldBright,
      onClick: () => this.confirmRaise(),
    });
    this.raiseConfirmLabel = confirmBtn.getComponentInChildren(Label);
    this.setRaiseAmount(this.raiseAmount);

    tray.setScale(0.94, 0.94, 1);
    tween(tray).to(0.14, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
  }

  /** Multi-pot breakdown below the main pot at showdown and settlement. */
  protected override renderCenterExtra(waiting: boolean, potX: number, potY: number, wide: boolean) {
    const pots = waiting ? [] : this.settle?.pots ?? [];
    this.part(this.center, 'pots', pots, (layer) => {
      if (pots.length < 2) return;
      const text = pots.map((p, i) => `${i === 0 ? '主池' : `边池${i}`} ${p.amount}`).join('  ·  ');
      badge(layer, text, potX, potY - (wide ? 46 : 56), {
        fill: THEME.panel,
        textFill: THEME.goldBright,
        border: THEME.goldDim,
        size: wide ? 15 : 18,
        width: Math.min(wide ? 540 : 620, text.length * (wide ? 14 : 17) + 42),
        height: wide ? 26 : 32,
        alpha: 230,
      });
    });
  }

  private markBestFive(face: Node, value: Card, width: number) {
    if (!this.bestFive.length) return;
    const selected = this.bestFive.some((c) => c.rank === value.rank && c.suit === value.suit);
    const height = width * 1.42;
    if (selected) {
      const outline = rect(face, 0, 0, width, height, THEME.gold, 7, 0, THEME.gold, 4);
      outline.name = 'best-five';
    } else {
      rect(face, 0, 0, width, height, THEME.bgDeep, 7, 75);
    }
  }

  private renderBoard(wide: boolean) {
    const { phase, handNo } = this.state;
    const codes: number[] = this.state.board ?? [];
    const codes2: number[] = this.state.board2 ?? [];
    const runs = codes2.length ? this.settle?.runs : undefined;
    const visible = phase !== 'WAITING' && phase !== 'ENDED';
    const status = this.me()?.status;
    const playing = status === 'active' || status === 'allin';
    const hole = playing && this.cards?.length === 2 ? this.cards : null;
    const key = visible ? JSON.stringify([wide, handNo, codes, codes2, hole, runs]) : '';
    if (key === this.drawnBoard) return;
    this.drawnBoard = key;
    this.bestFive = [];
    this.boardLayer.destroyAllChildren();
    if (!visible) {
      this.prevBoardLen = 0;
      return;
    }

    const cards = decodeBoard(codes);
    // With two boards there is no single best five to mark.
    if (hole && cards.length >= 3 && !codes2.length) this.bestFive = bestFiveHoldem([...cards, ...hole]);

    const startAnimIdx =
      !this.skipBoardAnim && handNo === this.prevBoardHandNo && cards.length > this.prevBoardLen
        ? this.prevBoardLen
        : cards.length;
    this.prevBoardLen = cards.length;
    this.prevBoardHandNo = handNo;

    if (!codes2.length) {
      this.drawBoardRow(cards, wide ? 0 : 110, wide ? 64 : 66, 70, startAnimIdx, true);
      return;
    }
    const rows = wide
      ? [
          { cards, y: 13, width: 48, spacing: 52 },
          { cards: decodeBoard(codes2), y: -52, width: 42, spacing: 46 },
        ]
      : [
          { cards, y: 110, width: 66, spacing: 70 },
          { cards: decodeBoard(codes2), y: -12, width: 52, spacing: 58 },
        ];
    rows.forEach((row, i) => {
      this.drawBoardRow(row.cards, row.y, row.width, row.spacing, startAnimIdx, i === 0);
    });
    // Drawn after both rows so a badge is never covered by cards.
    runs?.forEach((run, i) => {
      const winners = new Set(run.pots.flatMap((pot) => pot.winners));
      const names = this.players()
        .filter((p) => winners.has(p.seat))
        .map((p) => p.nickname);
      const text = `${names.join('、')} 胜`;
      const { y, width, spacing } = rows[i];
      const badgeW = Math.min(wide ? 220 : 330, text.length * (wide ? 15 : 19) + 30);
      // Beside its board in landscape, under it in portrait, never over the cards.
      const [bx, by] = wide
        ? [-(2 * spacing + width / 2 + 10 + badgeW / 2), y]
        : [0, y - width * 0.71 - 18];
      badge(this.boardLayer, text, bx, by, {
        fill: THEME.panel,
        textFill: THEME.goldBright,
        border: THEME.gold,
        size: wide ? 14 : 18,
        width: badgeW,
        height: wide ? 24 : 28,
        alpha: 235,
      });
    });
  }

  private drawBoardRow(
    cards: Card[],
    y: number,
    width: number,
    spacing: number,
    startAnimIdx: number,
    sound: boolean,
  ) {
    for (let i = 0; i < 5; i++) {
      const cx = (i - 2) * spacing;
      if (i >= cards.length) {
        rect(this.boardLayer, cx, y, width, width * 1.42, THEME.bgDeep, 7, 55, THEME.gold, 1.2, 48);
        continue;
      }
      const c = cards[i];
      if (i < startAnimIdx) {
        this.markBestFive(card(this.boardLayer, cx, y, width, c), c, width);
      } else {
        const delay = (i - startAnimIdx) * 0.12;
        const back = card(this.boardLayer, cx, y, width);
        tween(back)
          .delay(delay)
          .call(() => sound && sfx.play('flip'))
          .to(0.14, { scale: new Vec3(0, 1.05, 1) }, { easing: 'quadIn' })
          .call(() => {
            if (!this.boardLayer.isValid) return;
            back.destroy();
            const front = card(this.boardLayer, cx, y, width, c);
            this.markBestFive(front, c, width);
            front.setScale(0, 1.05, 1);
            tween(front).to(0.16, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
          })
          .start();
      }
    }
  }

  /** The hand's ranking, one per board when the two boards rank it differently. */
  private rankInfo(hole: readonly Card[], board: readonly number[], board2: readonly number[] = []) {
    const tiers = ['low', 'mid', 'high', 'epic'];
    const first = holdemRankInfo([...hole, ...decodeBoard(board)]);
    if (!board2.length) return first;
    const second = holdemRankInfo([...hole, ...decodeBoard(board2)]);
    if (second.text === first.text) return first;
    const tier = tiers.indexOf(second.tier) > tiers.indexOf(first.tier) ? second.tier : first.tier;
    return { text: `${first.text} / ${second.text}`, tier };
  }

  protected override seatStatusBadge(player: any, wide: boolean) {
    const share = this.equity?.get(player.seat);
    if (this.state.phase === 'DEALING' && share !== undefined) {
      const estimate = !this.state.board?.length;
      return {
        text: `${estimate ? '≈' : ''}${(share * 100).toFixed(1)}%`,
        fill: THEME.panel,
        textFill: THEME.goldBright,
        border: THEME.gold,
        size: wide ? 15 : 18,
        height: wide ? 25 : 30,
      };
    }
    if (!player.online) return super.seatStatusBadge(player, wide);
    if (player.status === 'allin') {
      return {
        text: '全下',
        fill: '#781f18',
        textFill: THEME.goldBright,
        border: THEME.gold,
        size: wide ? 15 : 18,
        height: wide ? 25 : 30,
      };
    }
    return super.seatStatusBadge(player, wide);
  }

  protected override seatScoreText(player: any, isMe: boolean): { text: string; color: string } {
    const stack = player.stack ?? 0;
    const text = isMe ? `筹码 ${stack}` : String(stack);
    return { text, color: stack > 0 ? THEME.goldBright : THEME.coral };
  }

  protected override seatBetAmount(player: any): number {
    return player.streetBet ?? 0;
  }

  protected override seatBetPos(side: SeatSide, wide: boolean): [number, number] {
    if (wide) {
      return side === 'self'
        ? [286, 88]
        : side === 'left'
          ? [116, -54]
          : side === 'right'
            ? [-116, -54]
            : [-96, -2];
    }
    return side === 'self'
      ? [260, 344 + getViewport().edge]
      : side === 'left'
        ? [94, -68]
        : side === 'right'
          ? [-94, -68]
          : [-108, -6];
  }

  protected override seatCards(player: any): SeatCards {
    const { phase, handNo, board, board2 } = this.state;
    const shown =
      this.settle?.hands.find((h) => h.seat === player.seat)?.cards ??
      this.revealedHands.find((h) => h.seat === player.seat)?.cards;
    if (shown) return { shown, board: board ?? [], board2: board2 ?? [] };
    const inHand = player.status === 'active' || player.status === 'allin';
    const initialDeal = phase === 'DEALING' && this.holeDealtHandNo !== handNo;
    return { backs: inHand && !initialDeal && phase !== 'WAITING' };
  }

  protected override drawSeatCards(
    layer: Node,
    { shown, backs, board = [], board2 = [] }: SeatCards,
    side: SeatSide,
    y: number,
    wide: boolean,
  ) {
    if (shown) {
      // Keep the wide top seat's revealed cards beside its avatar, clear of the pot.
      const cx = side === 'left' ? (wide ? 98 : 96) : side === 'right' ? (wide ? -98 : -96) : wide ? 98 : 0;
      const cy = wide ? 16 : side === 'top' ? -132 : y < 120 ? 54 : 14;
      const cw = wide ? 42 : 46;
      const step = wide ? 38 : 40;
      shown.forEach((c, i) => card(layer, cx + (i - 0.5) * step, cy, cw, c, (0.5 - i) * 6));
      if (shown.length !== 2 || board.length < 3) return;
      const rank = this.rankInfo(shown, board, board2);
      if (!rank.text) return;
      badge(layer, rank.text, cx, cy - (wide ? 34 : 38), {
        fill: rank.tier === 'epic' ? '#6e1d19' : THEME.panel,
        textFill: rank.tier === 'low' ? THEME.muted : THEME.goldBright,
        border: rank.tier === 'epic' ? THEME.gold : THEME.border,
        size: wide ? 14 : 17,
        height: wide ? 22 : 26,
      });
    } else if (backs) {
      const cx = side === 'left' ? (wide ? 72 : 74) : side === 'right' ? (wide ? -72 : -74) : wide ? 72 : 84;
      const cy = side === 'top' ? -2 : 4;
      [0, 1].forEach((i) =>
        card(layer, cx + (i - 0.5) * (wide ? 14 : 15), cy, wide ? 26 : 29, undefined, (0.5 - i) * 10),
      );
    }
  }

  protected override renderHand() {
    const wide = this.isWide();
    const hy = this.handY();
    const me = this.me();
    const inHand =
      me && me.status !== 'spectating' && this.state.phase !== 'WAITING' && this.state.phase !== 'ENDED';
    const initialDeal = this.state.phase === 'DEALING' && this.holeDealtHandNo !== this.state.handNo;
    const visible = Boolean(inHand && !initialDeal);
    const boardCodes: number[] = this.state.board ?? [];
    const boardCodes2: number[] = this.state.board2 ?? [];
    const key = visible ? JSON.stringify([wide, this.cards, me.status, boardCodes, boardCodes2]) : '';
    if (key === this.drawnHand) return;
    this.drawnHand = key;
    this.hand.destroyAllChildren();
    if (!visible) return;

    const cardWidth = wide ? 80 : 132;
    const spacing = wide ? 86 : 138;
    const angles = [4, -4];

    const fan = node(this.hand, 0, hy, spacing * 2 + 24, cardWidth * 1.5);
    [0, 1].forEach((i) => {
      const cx = (i - 0.5) * spacing;
      const value = this.cards?.[i];
      const face = card(fan, cx, 0, cardWidth, value, angles[i]);
      if (value) this.markBestFive(face, value, cardWidth);
    });

    if (me.status === 'folded') {
      rect(this.hand, 0, hy, spacing * 2 + 18, cardWidth * 1.48, '#000000', 16, 125);
      badge(this.hand, '已弃牌', 0, hy, {
        fill: '#231617',
        textFill: THEME.muted,
        border: THEME.border,
        size: wide ? 20 : 26,
        width: wide ? 116 : 152,
        height: wide ? 34 : 46,
      });
      return;
    }

    if (this.cards && this.cards.length === 2 && boardCodes.length >= 3) {
      const rank = this.rankInfo(this.cards, boardCodes, boardCodes2);
      if (rank.text) {
        const badgeY = hy - (wide ? 66 : 112);
        const pillFill =
          rank.tier === 'epic'
            ? '#731d18'
            : rank.tier === 'high'
              ? '#16523d'
              : rank.tier === 'mid'
                ? '#173d30'
                : THEME.panel;
        const pillBorder = rank.tier === 'epic' || rank.tier === 'high' ? THEME.gold : THEME.border;
        const textFill = rank.tier === 'low' ? THEME.muted : THEME.goldBright;
        const rankBadge = badge(this.hand, rank.text, 0, badgeY, {
          fill: pillFill,
          textFill,
          border: pillBorder,
          size: wide ? 17 : 22,
          width: Math.max(wide ? 92 : 120, rank.text.length * (wide ? 20 : 25) + 34),
          height: wide ? 26 : 36,
        });
        const epic = `${this.state.handNo}:${rank.text}`;
        if (rank.tier === 'epic' && epic !== this.lastEpic) {
          this.lastEpic = epic;
          if (!this.skipBoardAnim) this.celebrateSpecialHand(rankBadge, rank.tier, boardCodes.length === 3 ? 0.54 : 0.3);
        }
      }
    }
  }

  protected override actionBar(me: any, myTurn: boolean, wide: boolean): { status: DockStatus; buttons: ButtonOptions[] } {
    const { phase, turnSeat, handNo } = this.state;
    const turnPlayer = this.players().find((p) => p.seat === turnSeat);
    const status: DockStatus = { text: '', fill: THEME.muted };
    if (myTurn) {
      status.text = '轮到你行动';
      status.fill = THEME.goldBright;
    } else if (phase === 'BETTING' && turnPlayer) {
      status.text = `等待 ${turnPlayer.nickname} 行动…`;
    } else if (phase === 'DEALING') {
      status.text = this.holeDealtHandNo === handNo ? '正在发公共牌…' : '正在发牌…';
    } else if (phase === 'SETTLING') {
      status.text = '本局结算中…';
      status.fill = THEME.goldBright;
    }

    const opts = this.myOptions();
    if (!myTurn && phase === 'BETTING' && turnPlayer && me.status === 'active' && me.online) {
      const buttons = (['check', 'checkFold'] as const).map((action, i) => {
        const selected = this.preAction === action;
        const text = action === 'check' ? '自动过牌' : '过牌或弃牌';
        return {
          name: `pre-${action}`,
          text: selected ? `取消${text}` : text,
          x: (i - 0.5) * (wide ? 338 : 342),
          y: wide ? -12 : -14,
          width: wide ? 320 : 326,
          height: wide ? 58 : 88,
          radius: wide ? 12 : 16,
          size: wide ? 21 : 27,
          fill: selected ? THEME.primary : THEME.panelSoft,
          border: selected ? THEME.goldBright : THEME.border,
          enabled: action === 'checkFold' || opts.canCheck,
          onClick: () => {
            this.preAction = this.preAction === action ? null : action;
            this.render();
          },
        };
      });
      return { status, buttons };
    }

    const canFold = myTurn && !opts.canCheck;
    const isAllInCall =
      myTurn && !opts.canCheck && opts.callAmount >= (me.stack ?? 0) && opts.callAmount > 0;
    const callText = !myTurn
      ? '过牌 / 跟注'
      : opts.canCheck
        ? '过牌'
        : isAllInCall
          ? `跟注全下 ${opts.callAmount}`
          : '跟注';
    const callSub = myTurn && !opts.canCheck && !isAllInCall ? `${opts.callAmount}` : undefined;

    const actions = [
      {
        name: 'fold',
        text: '弃牌',
        subtext: undefined as string | undefined,
        hotkey: 'F',
        fill: THEME.danger,
        border: '#9e4347',
        enabled: canFold,
        onClick: () => this.play('fold'),
      },
      {
        name: opts.canCheck ? 'check' : 'call',
        text: callText,
        subtext: callSub,
        hotkey: 'C',
        fill: THEME.primary,
        border: THEME.goldBright,
        enabled: myTurn,
        onClick: () => this.play(opts.canCheck ? 'check' : 'call'),
      },
      {
        name: 'raise',
        text: this.raiseOpen ? '收起' : '加注',
        subtext: opts.canRaise
          ? opts.minRaiseTo === opts.maxRaiseTo
            ? `全下 ${opts.maxRaiseTo}`
            : `≥${opts.minRaiseTo}`
          : undefined,
        hotkey: 'R',
        fill: this.raiseOpen ? THEME.amber : THEME.secondary,
        border: this.raiseOpen ? THEME.goldBright : THEME.border,
        enabled: myTurn && opts.canRaise,
        onClick: () => (this.raiseOpen ? this.closeRaise(true) : this.openRaise()),
      },
    ];
    return {
      status,
      buttons: actions.map((act, i) => ({
        ...act,
        x: (i - 1) * (wide ? 268 : 230),
        y: wide ? -10 : -14,
        width: wide ? 248 : 214,
        height: wide ? 56 : 92,
        radius: wide ? 14 : 18,
        size: wide ? (act.subtext ? 20 : 23) : act.subtext ? 26 : 30,
        subSize: wide ? 15 : 20,
      })),
    };
  }

  protected override drawGameMenu() {
    // Raise panel lives on dedicated `raiseLayer` so unrelated renders never interrupt dragging.
  }

  protected override ruleLines(): { text: string; highlight?: boolean }[] {
    const { bigBlind, buyIn, runTwice } = this.state;
    return [
      { text: '牌型：皇家同花顺 > 同花顺 > 四条 > 葫芦 > 同花 > 顺子 > 三条 > 两对 > 一对 > 高牌' },
      { text: `基础设置：小盲 ${bigBlind / 2} / 大盲 ${bigBlind}，初始带入 ${buyIn}，筹码归零下局自动补至 ${buyIn}` },
      { text: '下注规则：无限注，最小加注幅度不少于本轮最近一次足额加注' },
      ...(runTwice ? [{ text: '发两次：全下后剩余公共牌发两组，每个底池各分一半' }] : []),
      { text: '顺子规则：A2345 最小，TJQKA 最大，花色不分大小' },
      { text: '超时处理：能过牌则自动过牌，否则自动弃牌', highlight: true },
    ];
  }

  override handleKey(code: string, key: string): boolean {
    if (this.pendingBet) {
      // A distinct key prevents held Enter/C/Space from confirming its own repeat.
      if (key.toLowerCase() === 'y') this.pendingBet();
      else if (key === 'Escape') this.closeRaise(true);
      return true;
    }
    if (key === 'Escape' && this.raiseOpen) {
      this.closeRaise(true);
      return true;
    }
    return super.handleKey(code, key);
  }

  protected override handleGameKey(code: string, key: string, me: any): boolean {
    const { phase, turnSeat } = this.state;
    const myTurn = phase === 'BETTING' && turnSeat === me.seat;
    const lower = key.toLowerCase();

    if (this.raiseOpen) {
      if (/^[1-5]$/.test(key)) {
        sfx.unlock();
        sfx.play('tap');
        this.setRaiseAmount(this.quickRaiseAmount(this.presets[Number(key) - 1].ratio));
        return true;
      }
      if (key === 'ArrowLeft') {
        this.setRaiseAmount(this.raiseAmount - this.state.bigBlind);
        return true;
      }
      if (key === 'ArrowRight') {
        this.setRaiseAmount(this.raiseAmount + this.state.bigBlind);
        return true;
      }
      if (key === 'Enter') {
        sfx.unlock();
        sfx.play('tap');
        this.confirmRaise();
        return true;
      }
    }

    if (!myTurn) return false;
    const opts = this.myOptions();

    if (lower === 'f' && !opts.canCheck) {
      sfx.unlock();
      this.play('fold');
      return true;
    }
    if (code === 'Space' || lower === 'c') {
      sfx.unlock();
      sfx.play('tap');
      this.play(opts.canCheck ? 'check' : 'call');
      return true;
    }
    if (lower === 'r' && opts.canRaise) {
      sfx.unlock();
      sfx.play('tap');
      if (this.raiseOpen) this.closeRaise(true);
      else this.openRaise();
      return true;
    }
    return false;
  }

  protected override animateAction(previous: any, state: any) {
    const wide = this.isWide();
    const pot = this.potPos();
    const mine = this.me()?.seat;
    const before = (seat: number) => previous.players[String(seat)];

    let anyBet = false;
    let isRaiseSound = false;
    const sameStreet = (state.board?.length ?? 0) === (previous.board?.length ?? 0);

    for (const player of this.players()) {
      const prev = before(player.seat);
      if (!prev) continue;

      if (player.status === 'folded' && prev.status === 'active') {
        this.showActionBubble(player.seat, '弃牌', 'muted');
        if (player.seat !== mine) sfx.play('fold');
      }

      if (player.status === 'allin' && prev.status === 'active') this.showAllIn(player.seat);
      const added = player.bet - (prev.bet ?? 0);
      if (added > 0) {
        anyBet = true;
        if (sameStreet) {
          if (player.status === 'allin') {
            isRaiseSound = true;
            this.showActionBubble(player.seat, `全下 ${player.streetBet}`, 'raise');
          } else if (state.currentBet > (previous.currentBet ?? 0) && player.streetBet === state.currentBet) {
            isRaiseSound = true;
            this.showActionBubble(player.seat, `加注到 ${player.streetBet}`, 'raise');
          } else {
            this.showActionBubble(player.seat, `跟注 +${added}`, 'call');
          }
        }
        const count = quality.low ? 1 : Math.min(5, Math.max(1, Math.ceil(added / 20)));
        const from = this.position(player.seat);
        for (let i = 0; i < count; i++) {
          this.flyChip(
            wide ? 13 : 16,
            chipColor(added),
            [from[0] + (i - 1) * 8, from[1]],
            [pot[0] - 42 + (i - 1) * 9, pot[1] + 6],
            0.34,
            i * 0.045,
          );
        }
      } else if (
        sameStreet &&
        player.acted &&
        !prev.acted &&
        player.status === 'active'
      ) {
        this.showActionBubble(player.seat, '过牌', 'call');
      }
    }

    if (anyBet) {
      tween(this.fx).delay(0.32).call(() => sfx.play(isRaiseSound ? 'raise' : 'chip')).start();
      this.pulsePot();
    }
  }
}
