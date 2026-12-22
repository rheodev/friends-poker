import { Label, Node, tween, Vec3 } from 'cc';
import { holdemOptions } from '../shared/holdem';
import type { Card, SettleMessage } from '../shared/protocol';
import { card, chip, decodeBoard, fly, holdemRankInfo } from '../widgets/pieces';
import { sfx } from '../widgets/sound';
import {
  backdrop,
  badge,
  button,
  label,
  node,
  panel,
  rect,
  setOpacity,
  slider,
  THEME,
  type SliderHandle,
} from '../widgets/ui';
import {
  LANDSCAPE_OPPONENTS,
  PORTRAIT_OPPONENTS,
  TableView,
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
  private holeDealtHandNo = 0;
  private drawnBoard = '';
  private prevBoardLen = 0;
  private prevBoardHandNo = 0;
  private skipBoardAnim = true;

  private raiseOpen = false;
  private raiseAmount = 0;
  private raiseMin = 0;
  private raiseMax = 0;
  private raiseSlider: SliderHandle | null = null;
  private raiseConfirmLabel: Label | null = null;

  constructor(root: Node, actions: TableActions) {
    super(root, actions);
    // Dedicated board layer so card-flip animations are not interrupted by seat/HUD renders.
    this.boardLayer = node(root, 0, 0, 0, 0, 'layer-board');
    this.boardLayer.setSiblingIndex(this.stage.getSiblingIndex() + 1);
    // Dedicated raise panel layer so online/offline re-renders never interrupt slider dragging.
    this.raiseLayer = node(root, 0, 0, 0, 0, 'layer-raise');
    this.raiseLayer.setSiblingIndex(this.menuLayer.getSiblingIndex() + 1);
  }

  override relayout() {
    this.drawnBoard = '';
    this.skipBoardAnim = true;
    const wasRaiseOpen = this.raiseOpen;
    const savedAmount = this.raiseAmount;
    this.closeRaise(false);
    super.relayout();
    if (wasRaiseOpen) {
      this.openRaise(savedAmount);
    }
  }

  override resync() {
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
    return this.isWide() ? -126 : -246;
  }

  protected override opponentSlots(count: number, wide: boolean): SeatSlot[] {
    if (!wide && count === 3) return PORTRAIT_3_OPPONENTS;
    return (wide ? LANDSCAPE_OPPONENTS : PORTRAIT_OPPONENTS)[count];
  }

  protected override extraRenderKey(): unknown[] {
    return [this.revealedHands, this.raiseOpen];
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
      if (this.raiseOpen) this.closeRaise(false);
    }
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
    if (menu && this.raiseOpen) this.closeRaise(false);
    super.setMenu(menu);
  }

  private bettingView() {
    return {
      currentBet: this.state?.currentBet ?? 0,
      minRaise: this.state?.minRaise ?? 2,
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

  private quickRaiseAmount(ratio: number): number {
    const opts = this.myOptions();
    const pot = this.state?.pot ?? 0;
    const currentBet = this.state?.currentBet ?? 0;
    const raw = currentBet + Math.floor((pot + opts.callAmount) * ratio);
    return Math.max(opts.minRaiseTo, Math.min(opts.maxRaiseTo, raw));
  }

  private setRaiseAmount(value: number) {
    const clamped = Math.max(this.raiseMin, Math.min(this.raiseMax, Math.round(value)));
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
    this.raiseLayer.destroyAllChildren();
    if (redraw) this.render();
  }

  private confirmRaise() {
    if (!this.raiseOpen) return;
    const amount = this.raiseAmount;
    this.closeRaise(false);
    this.play('raise', { amount });
  }

  private buildRaisePanel() {
    this.raiseLayer.destroyAllChildren();
    const wide = this.isWide();
    const trayY = wide ? -210 : -418;
    const trayW = wide ? 860 : 696;
    const trayH = wide ? 92 : 170;

    backdrop(this.raiseLayer, 65, () => this.closeRaise(true));

    const tray = panel(this.raiseLayer, 0, trayY, trayW, trayH, {
      fill: THEME.panel,
      alpha: 250,
      radius: wide ? 20 : 24,
      border: THEME.gold,
      borderAlpha: 220,
    });

    const halfPot = this.quickRaiseAmount(0.5);
    const fullPot = this.quickRaiseAmount(1);
    const allIn = this.raiseMax;

    if (wide) {
      const quickDefs = [
        { name: 'halfPot', text: '½ 池', hotkey: '1', target: halfPot, x: -366 },
        { name: 'fullPot', text: '1 池', hotkey: '2', target: fullPot, x: -274 },
        { name: 'allInPreset', text: '全下', hotkey: '3', target: allIn, x: -182 },
      ];
      for (const q of quickDefs) {
        button(tray, {
          name: q.name,
          text: q.text,
          hotkey: q.hotkey,
          x: q.x,
          y: 0,
          width: 84,
          height: 54,
          radius: 13,
          size: 19,
          fill: THEME.panelSoft,
          border: THEME.border,
          onClick: () => this.setRaiseAmount(q.target),
        });
      }

      this.raiseSlider = slider(tray, {
        name: 'raiseSlider',
        x: 34,
        y: 0,
        width: 320,
        height: 52,
        min: this.raiseMin,
        max: this.raiseMax,
        value: this.raiseAmount,
        onChange: (val) => this.setRaiseAmount(val),
      });

      const confirmBtn = button(tray, {
        name: 'confirmRaise',
        text: this.raiseAmount >= this.raiseMax ? `全下 ${this.raiseAmount}` : `加注到 ${this.raiseAmount}`,
        hotkey: 'Enter',
        x: 314,
        y: 0,
        width: 192,
        height: 58,
        radius: 15,
        size: 21,
        fill: THEME.primary,
        border: THEME.goldBright,
        onClick: () => this.confirmRaise(),
      });
      this.raiseConfirmLabel = confirmBtn.getComponentInChildren(Label);
    } else {
      const quickDefs = [
        { name: 'halfPot', text: '½ 池', target: halfPot, x: -252 },
        { name: 'fullPot', text: '1 池', target: fullPot, x: -116 },
        { name: 'allInPreset', text: '全下', target: allIn, x: 20 },
      ];
      for (const q of quickDefs) {
        button(tray, {
          name: q.name,
          text: q.text,
          x: q.x,
          y: 38,
          width: 124,
          height: 62,
          radius: 15,
          size: 24,
          fill: THEME.panelSoft,
          border: THEME.border,
          onClick: () => this.setRaiseAmount(q.target),
        });
      }

      const confirmBtn = button(tray, {
        name: 'confirmRaise',
        text: this.raiseAmount >= this.raiseMax ? `全下 ${this.raiseAmount}` : `加注到 ${this.raiseAmount}`,
        x: 208,
        y: 38,
        width: 224,
        height: 62,
        radius: 16,
        size: 25,
        fill: THEME.primary,
        border: THEME.goldBright,
        onClick: () => this.confirmRaise(),
      });
      this.raiseConfirmLabel = confirmBtn.getComponentInChildren(Label);

      label(tray, String(this.raiseMin), -298, -38, 20, THEME.muted, { bold: true, align: 'left', maxWidth: 64 });
      this.raiseSlider = slider(tray, {
        name: 'raiseSlider',
        x: 0,
        y: -38,
        width: 520,
        height: 60,
        min: this.raiseMin,
        max: this.raiseMax,
        value: this.raiseAmount,
        onChange: (val) => this.setRaiseAmount(val),
      });
      label(tray, String(this.raiseMax), 298, -38, 20, THEME.gold, { bold: true, align: 'right', maxWidth: 64 });
    }

    tray.setScale(0.94, 0.94, 1);
    tween(tray).to(0.14, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
  }

  protected override renderCenterExtra(potX: number, potY: number, wide: boolean) {
    // Multi-pot breakdown below main pot at showdown/settlement.
    if (this.settle?.pots && this.settle.pots.length > 1) {
      const text = this.settle.pots
        .map((p, i) => `${i === 0 ? '主池' : `边池${i}`} ${p.amount}`)
        .join('  ·  ');
      badge(this.stage, text, potX, potY - (wide ? 46 : 56), {
        fill: THEME.panel,
        textFill: THEME.goldBright,
        border: THEME.goldDim,
        size: wide ? 15 : 18,
        width: Math.min(wide ? 540 : 620, text.length * (wide ? 14 : 17) + 42),
        height: wide ? 26 : 32,
        alpha: 230,
      });
    }

    this.renderBoard(wide);
  }

  private renderBoard(wide: boolean) {
    const { phase, handNo } = this.state;
    const codes: number[] = this.state.board ?? [];
    const visible = phase !== 'WAITING' && phase !== 'ENDED';
    const key = visible ? JSON.stringify([wide, handNo, codes]) : '';
    if (key === this.drawnBoard) return;
    this.drawnBoard = key;
    this.boardLayer.destroyAllChildren();
    if (!visible) {
      this.prevBoardLen = 0;
      return;
    }

    const boardY = wide ? 0 : 110;
    const cardW = wide ? 64 : 66;
    const cardH = cardW * 1.42;
    const spacing = 70;
    const cards = decodeBoard(codes);

    const startAnimIdx =
      !this.skipBoardAnim && handNo === this.prevBoardHandNo && cards.length > this.prevBoardLen
        ? this.prevBoardLen
        : cards.length;
    this.prevBoardLen = cards.length;
    this.prevBoardHandNo = handNo;

    for (let i = 0; i < 5; i++) {
      const cx = (i - 2) * spacing;
      if (i >= cards.length) {
        rect(this.boardLayer, cx, boardY, cardW, cardH, THEME.bgDeep, 7, 55, THEME.gold, 1.2, 48);
        continue;
      }
      const c = cards[i];
      if (i < startAnimIdx) {
        card(this.boardLayer, cx, boardY, cardW, c);
      } else {
        const delay = (i - startAnimIdx) * 0.12;
        const back = card(this.boardLayer, cx, boardY, cardW);
        tween(back)
          .delay(delay)
          .call(() => sfx.play('flip'))
          .to(0.14, { scale: new Vec3(0, 1.05, 1) }, { easing: 'quadIn' })
          .call(() => {
            if (!this.boardLayer.isValid) return;
            back.destroy();
            const front = card(this.boardLayer, cx, boardY, cardW, c);
            front.setScale(0, 1.05, 1);
            tween(front).to(0.16, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
          })
          .start();
      }
    }
  }

  protected override seatStatusBadge(player: any, wide: boolean) {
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
      ? [260, 344]
      : side === 'left'
        ? [94, -68]
        : side === 'right'
          ? [-94, -68]
          : [-108, -6];
  }

  protected override renderSeatCards(
    seat: Node,
    player: any,
    isMe: boolean,
    side: SeatSide,
    y: number,
    wide: boolean,
  ) {
    const { phase } = this.state;
    const shown =
      this.settle?.hands.find((h) => h.seat === player.seat) ??
      this.revealedHands.find((h) => h.seat === player.seat);

    if (!isMe && shown) {
      const cx = side === 'left' ? (wide ? 98 : 96) : side === 'right' ? (wide ? -98 : -96) : 0;
      const cy = side === 'top' ? (wide ? -104 : -132) : wide ? 16 : y < 120 ? 54 : 14;
      const cw = wide ? 42 : 46;
      const step = wide ? 38 : 40;
      shown.cards.forEach((c, i) => card(seat, cx + (i - 0.5) * step, cy, cw, c, (0.5 - i) * 6));
      const boardCards = decodeBoard(this.state.board ?? []);
      if (shown.cards.length === 2 && boardCards.length >= 3) {
        const rank = holdemRankInfo([...shown.cards, ...boardCards]);
        if (rank.text) {
          badge(seat, rank.text, cx, cy - (wide ? 34 : 38), {
            fill: rank.tier === 'epic' ? '#6e1d19' : THEME.panel,
            textFill: rank.tier === 'low' ? THEME.muted : THEME.goldBright,
            border: rank.tier === 'epic' ? THEME.gold : THEME.border,
            size: wide ? 14 : 17,
            height: wide ? 22 : 26,
          });
        }
      }
      return;
    }

    const inHand = player.status === 'active' || player.status === 'allin';
    const initialDeal = phase === 'DEALING' && this.holeDealtHandNo !== this.state.handNo;
    if (!isMe && inHand && !initialDeal && phase !== 'WAITING') {
      const cx = side === 'left' ? (wide ? 72 : 74) : side === 'right' ? (wide ? -72 : -74) : wide ? 72 : 84;
      const cy = side === 'top' ? -2 : 4;
      [0, 1].forEach((i) =>
        card(seat, cx + (i - 0.5) * (wide ? 14 : 15), cy, wide ? 26 : 29, undefined, (0.5 - i) * 10),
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
    const key = visible ? JSON.stringify([wide, this.cards, me.status, boardCodes]) : '';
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
      card(fan, cx, 0, cardWidth, this.cards?.[i], angles[i]);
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
      const rank = holdemRankInfo([...this.cards, ...decodeBoard(boardCodes)]);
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
        badge(this.hand, rank.text, 0, badgeY, {
          fill: pillFill,
          textFill,
          border: pillBorder,
          size: wide ? 17 : 22,
          width: Math.max(wide ? 92 : 120, rank.text.length * (wide ? 20 : 25) + 34),
          height: wide ? 26 : 36,
        });
      }
    }
  }

  protected override renderActionBar(dock: Node, me: any, myTurn: boolean, wide: boolean, dockW: number) {
    const { phase, turnSeat, handNo, totalHands } = this.state;
    const turnPlayer = this.players().find((p) => p.seat === turnSeat);
    let statusText = '';
    let statusColor = THEME.muted;
    if (myTurn) {
      statusText = '轮到你行动';
      statusColor = THEME.goldBright;
    } else if (phase === 'BETTING' && turnPlayer) {
      statusText = `等待 ${turnPlayer.nickname} 行动…`;
    } else if (phase === 'DEALING') {
      statusText = this.holeDealtHandNo === handNo ? '正在发公共牌…' : '正在发牌…';
    } else if (phase === 'SETTLING') {
      const leftSec =
        this.settleEndsAt > 0 ? Math.max(1, Math.ceil((this.settleEndsAt - Date.now()) / 1000)) : 8;
      statusText =
        handNo >= totalHands ? '本局结算 · 即将进入总结算' : `本局结算 · ${leftSec}s 后开始下一局`;
      statusColor = THEME.goldBright;
    }
    if (statusText) {
      const statusComp = label(dock, statusText, 0, wide ? 32 : 52, wide ? 16 : 20, statusColor, {
        bold: myTurn || phase === 'SETTLING',
        maxWidth: dockW - 40,
      });
      if (phase === 'SETTLING') this.settleStatusLabel = statusComp;
    }

    const opts = this.myOptions();
    const canFold = myTurn && !opts.canCheck;
    const isAllInCall =
      myTurn && !opts.canCheck && opts.callAmount >= (me.stack ?? 0) && opts.callAmount > 0;
    const callText = !myTurn
      ? '过牌 / 跟注'
      : opts.canCheck
        ? '过牌'
        : isAllInCall
          ? `全下 ${opts.callAmount}`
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
        onClick: () => {
          this.closeRaise(false);
          this.play('fold');
        },
      },
      {
        name: opts.canCheck ? 'check' : 'call',
        text: callText,
        subtext: callSub,
        hotkey: 'C',
        fill: THEME.primary,
        border: THEME.goldBright,
        enabled: myTurn,
        onClick: () => {
          this.closeRaise(false);
          this.play(opts.canCheck ? 'check' : 'call');
        },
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

    const stepX = wide ? 268 : 230;
    const btnW = wide ? 248 : 214;
    const btnH = wide ? 56 : 92;
    const btnY = wide ? -10 : -14;

    actions.forEach((act, i) => {
      button(dock, {
        name: act.name,
        text: act.text,
        subtext: act.subtext,
        hotkey: act.hotkey,
        x: (i - 1) * stepX,
        y: btnY,
        width: btnW,
        height: btnH,
        radius: wide ? 14 : 18,
        size: wide ? (act.subtext ? 20 : 23) : act.subtext ? 26 : 30,
        subSize: wide ? 15 : 20,
        fill: act.fill,
        border: act.border,
        enabled: act.enabled,
        onClick: act.onClick,
      });
    });
  }

  protected override renderGameMenu(_wide: boolean, _me: any) {
    // Raise panel lives on dedicated `raiseLayer` so unrelated renders never interrupt dragging.
  }

  protected override ruleLines(): { text: string; highlight?: boolean }[] {
    return [
      { text: '牌型：皇家同花顺 > 同花顺 > 四条 > 葫芦 > 同花 > 顺子 > 三条 > 两对 > 一对 > 高牌' },
      { text: '基础设置：小盲 1 / 大盲 2，初始带入 200，筹码归零下局自动补至 200' },
      { text: '下注规则：无限注，最小加注幅度不少于本轮最近一次足额加注' },
      { text: '顺子规则：A2345 最小，TJQKA 最大，花色不分大小' },
      { text: '超时处理：能过牌则自动过牌，否则自动弃牌', highlight: true },
    ];
  }

  override handleKey(code: string, key: string): boolean {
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
      if (key === '1') {
        sfx.unlock();
        sfx.play('tap');
        this.setRaiseAmount(this.quickRaiseAmount(0.5));
        return true;
      }
      if (key === '2') {
        sfx.unlock();
        sfx.play('tap');
        this.setRaiseAmount(this.quickRaiseAmount(1));
        return true;
      }
      if (key === '3') {
        sfx.unlock();
        sfx.play('tap');
        this.setRaiseAmount(this.raiseMax);
        return true;
      }
      if (key === 'ArrowLeft') {
        this.setRaiseAmount(this.raiseAmount - 2);
        return true;
      }
      if (key === 'ArrowRight') {
        this.setRaiseAmount(this.raiseAmount + 2);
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
      this.closeRaise(false);
      this.play('fold');
      return true;
    }
    if (code === 'Space' || lower === 'c') {
      sfx.unlock();
      sfx.play('tap');
      this.closeRaise(false);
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
        const count = Math.min(5, Math.max(1, Math.ceil(added / 20)));
        const from = this.position(player.seat);
        for (let i = 0; i < count; i++) {
          fly(
            this.fx,
            (p) => chip(p, 0, 0, wide ? 13 : 16, i % 2 === 0 ? THEME.gold : '#d44235'),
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
      sfx.play(isRaiseSound ? 'raise' : 'chip');
      if (this.potNode?.isValid) {
        tween(this.potNode)
          .delay(0.28)
          .to(0.1, { scale: new Vec3(1.12, 1.12, 1) }, { easing: 'quadOut' })
          .to(0.16, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' })
          .start();
      }
    }

    if (state.turnSeq !== previous.turnSeq && state.turnSeat === mine) {
      sfx.play('turn');
    }
  }

  protected override showWin({ winners, deltas, pots }: SettleMessage) {
    const wide = this.isWide();
    const pot = this.potPos();
    const mySeat = this.me()?.seat;

    const distributions =
      pots && pots.length > 0 ? pots.map((p) => p.winners) : [winners];

    distributions.forEach((potWinners, potIdx) => {
      const baseDelay = potIdx * 0.45;
      for (const seat of potWinners) {
        const dest = this.position(seat);
        const count = seat === mySeat ? 7 : 5;
        for (let i = 0; i < count; i++) {
          fly(
            this.fx,
            (p) => chip(p, 0, 0, wide ? 14 : 17, i % 2 === 0 ? THEME.gold : THEME.goldBright),
            [pot[0] + (i - count / 2) * 12, pot[1] + 6],
            dest,
            0.52,
            baseDelay + i * 0.055,
          );
        }
      }
    });

    const myDelta = mySeat !== undefined ? (deltas.find((d) => d.seat === mySeat)?.delta ?? 0) : 0;
    if (myDelta > 0) {
      this.burstSparkles(pot[0], pot[1] + 8, 16, THEME.goldBright);
      const ribbonY = wide ? 176 : 340;
      const ribbon = panel(this.fx, 0, ribbonY, wide ? 286 : 330, wide ? 54 : 64, {
        fill: '#5c2118',
        alpha: 248,
        radius: 32,
        border: THEME.goldBright,
        borderAlpha: 245,
      });
      label(ribbon, `赢得本局  +${myDelta}`, 0, 0, wide ? 24 : 29, THEME.goldBright, { bold: true });
      ribbon.setScale(0.6, 0.6, 1);
      const op = setOpacity(ribbon, 255);
      tween(ribbon)
        .to(0.26, { scale: new Vec3(1.06, 1.06, 1) }, { easing: 'backOut' })
        .to(0.12, { scale: new Vec3(1, 1, 1) })
        .delay(1.8)
        .by(0.35, { position: new Vec3(0, 18, 0) })
        .call(() => ribbon.destroy())
        .start();
      tween(op).delay(2.18).to(0.35, { opacity: 0 }).start();
    }

    sfx.play('win');
  }
}
