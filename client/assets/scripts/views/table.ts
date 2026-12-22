import { Graphics, Label, Node, tween, Vec3 } from 'cc';
import { LEVELS, MAX_SEATS, type Card, type ErrorCode, type SettleMessage } from '../shared/protocol';
import { getViewport, resetCursor } from '../widgets/layout';
import { avatar, card, chip, chipStack, drawPokerTable, fly, handRankInfo } from '../widgets/pieces';
import { sfx } from '../widgets/sound';
import {
  backdrop,
  badge,
  button,
  circle,
  color,
  drawIcon,
  label,
  node,
  onTap,
  panel,
  rect,
  ring,
  setOpacity,
  THEME,
} from '../widgets/ui';

const EMOJIS = ['👍', '😂', '😎', '😭', '😡', '🤔', '🔥', '🍀'];
const ERRORS: Partial<Record<ErrorCode, string>> = {
  NOT_HOST: '只有房主可以操作',
  NOT_READY: '还有玩家未准备',
  NOT_YOUR_TURN: '还没轮到你',
  INVALID_LEVEL: '不能加到这一档',
  INVALID_AMOUNT: '下注金额无效',
  INVALID_TARGET: '不能和他比牌',
  COMPARE_TOO_EARLY: '第 2 轮起才能比牌',
  RATE_LIMITED: '操作太快了',
};

export type SeatSide = 'self' | 'left' | 'top' | 'right';
export interface SeatSlot {
  x: number;
  y: number;
  side: SeatSide;
}

export const PORTRAIT_SELF: SeatSlot = { x: -260, y: -442, side: 'self' };
export const LANDSCAPE_SELF: SeatSlot = { x: -456, y: -214, side: 'self' };

/**
 * Dynamic opponent formations indexed by opponent count (1..5),
 * always preserving clockwise seating order from the viewer.
 */
export const PORTRAIT_OPPONENTS: Record<number, SeatSlot[]> = {
  1: [{ x: 0, y: 472, side: 'top' }],
  2: [
    { x: -268, y: 316, side: 'left' },
    { x: 268, y: 316, side: 'right' },
  ],
  3: [
    { x: -282, y: 170, side: 'left' },
    { x: 0, y: 472, side: 'top' },
    { x: 282, y: 170, side: 'right' },
  ],
  4: [
    { x: -278, y: 44, side: 'left' },
    { x: -250, y: 348, side: 'left' },
    { x: 250, y: 348, side: 'right' },
    { x: 278, y: 44, side: 'right' },
  ],
  5: [
    { x: -278, y: 36, side: 'left' },
    { x: -278, y: 294, side: 'left' },
    { x: 0, y: 472, side: 'top' },
    { x: 278, y: 294, side: 'right' },
    { x: 278, y: 36, side: 'right' },
  ],
};

export const LANDSCAPE_OPPONENTS: Record<number, SeatSlot[]> = {
  1: [{ x: 0, y: 246, side: 'top' }],
  2: [
    { x: -410, y: 186, side: 'left' },
    { x: 410, y: 186, side: 'right' },
  ],
  3: [
    { x: -524, y: 56, side: 'left' },
    { x: 0, y: 246, side: 'top' },
    { x: 524, y: 56, side: 'right' },
  ],
  4: [
    { x: -524, y: -38, side: 'left' },
    { x: -320, y: 218, side: 'left' },
    { x: 320, y: 218, side: 'right' },
    { x: 524, y: -38, side: 'right' },
  ],
  5: [
    { x: -526, y: -34, side: 'left' },
    { x: -442, y: 184, side: 'left' },
    { x: 0, y: 246, side: 'top' },
    { x: 442, y: 184, side: 'right' },
    { x: 526, y: -34, side: 'right' },
  ],
};

export const DEAL_STEP = 0.11;

export interface TableActions {
  playerId: string;
  send(type: string, payload?: object): void;
  invite(): void;
  leave(): void;
}

interface Duel {
  seat: number;
  targetSeat: number;
  winnerSeat: number;
}

interface HandRecord {
  handNo: number;
  pot: number;
  winnerNames: string[];
  myDelta: number;
}

export type BubbleTone = 'call' | 'raise' | 'gold' | 'muted';

export class TableView {
  protected readonly bg: Node;
  protected readonly stage: Node;
  protected readonly hand: Node;
  protected readonly fx: Node;
  protected readonly menuLayer: Node;
  protected readonly overlay: Node;
  protected readonly toasts: Node;

  protected state: any = null;
  protected cards: Card[] | null = null;
  protected settle: (SettleMessage & { handNo: number }) | null = null;
  private duelCards: { seat: number; cards: Card[] }[] = [];
  protected menu: '' | 'raise' | 'compare' | 'emoji' | 'settings' | 'history' = '';
  protected showRules = false;
  protected leaveConfirm = false;
  protected foldConfirmUntil = 0;
  protected emojiCooldownUntil = 0;
  protected settleEndsAt = 0;
  protected history: HandRecord[] = [];
  protected clockOffset = 0;

  protected countdown: Graphics | null = null;
  protected countdownLabel: Label | null = null;
  protected countdownIsMe = false;
  protected settleStatusLabel: Label | null = null;
  protected emojiCooldownLabel: Label | null = null;
  protected lastTickSecond = -1;
  protected potNode: Node | null = null;
  protected drawn = '';
  protected drawnHand = '';

  constructor(
    protected readonly root: Node,
    protected readonly actions: TableActions,
  ) {
    this.bg = node(root, 0, 0, 0, 0, 'layer-bg');
    drawPokerTable(this.bg);
    this.stage = node(root, 0, 0, 0, 0, 'layer-stage');
    this.hand = node(root, 0, 0, 0, 0, 'layer-hand');
    this.fx = node(root, 0, 0, 0, 0, 'layer-fx');
    this.menuLayer = node(root, 0, 0, 0, 0, 'layer-menu');
    this.overlay = node(root, 0, 0, 0, 0, 'layer-overlay');
    this.toasts = node(root, 0, 0, 0, 0, 'layer-toasts');
  }

  /** Rebuilds table geometry cleanly when resizing between PC landscape and H5 portrait. */
  relayout() {
    resetCursor();
    this.bg.destroyAllChildren();
    drawPokerTable(this.bg);
    this.fx.destroyAllChildren();
    this.overlay.destroyAllChildren();
    this.drawn = '';
    this.drawnHand = '';
    this.render();
  }

  /** After (re)joining, show the latest state without replaying animations. */
  resync() {
    this.state = null;
    this.cards = null;
    this.settle = null;
    this.drawn = this.drawnHand = '';
    this.menu = '';
    this.showRules = false;
    this.leaveConfirm = false;
    this.foldConfirmUntil = 0;
    this.settleEndsAt = 0;
    this.countdown = null;
    this.countdownLabel = null;
    this.settleStatusLabel = null;
    this.emojiCooldownLabel = null;
    this.lastTickSecond = -1;
    this.fx.destroyAllChildren();
    this.menuLayer.destroyAllChildren();
    this.overlay.destroyAllChildren();
  }

  setState(state: any) {
    const previous = this.state;
    this.state = state;
    if (!previous || previous.serverTime !== state.serverTime) {
      this.clockOffset = state.serverTime - Date.now();
    }
    if (previous && previous.handNo !== state.handNo) {
      this.onHandChanged(state.handNo);
    }
    if (state.phase === 'SETTLING' && previous?.phase !== 'SETTLING') {
      this.settleEndsAt = Date.now() + 8000;
    } else if (state.phase !== 'SETTLING') {
      this.settleEndsAt = 0;
    }
    if (!previous || previous.turnSeq !== state.turnSeq) {
      if (this.menu === 'raise' || this.menu === 'compare') this.menu = '';
      this.foldConfirmUntil = 0;
      this.lastTickSecond = -1;
    }
    this.onStateChanged(previous, state);
    this.render();
    if (previous) this.animate(previous, state);
  }

  protected onHandChanged(_handNo: number) {
    this.cards = null;
    this.settle = null;
    this.foldConfirmUntil = 0;
  }

  protected onStateChanged(_previous: any, _state: any) {}

  protected onGameMessage(_type: string, _payload: any): boolean {
    return false;
  }

  message(type: string, payload: any) {
    if (this.onGameMessage(type, payload)) return;
    switch (type) {
      case 'hand':
        this.cards = payload.cards;
        break;
      case 'compareResult':
        this.duelCards = payload.hands;
        return;
      case 'compared':
        this.showDuel(payload);
        return;
      case 'settle':
        this.settle = { ...payload, handNo: this.state?.handNo };
        this.recordHand(payload);
        this.showWin(payload);
        break;
      case 'emoji':
        this.showEmoji(payload.seat, EMOJIS[payload.id % EMOJIS.length]);
        return;
      case 'error': {
        const text = ERRORS[payload.code as ErrorCode];
        if (text) this.toast(text);
        return;
      }
    }
    this.render();
  }

  /** PC Web keyboard shortcuts for fast, fluid play. */
  handleKey(code: string, key: string): boolean {
    if (!this.state) return false;
    const me = this.me();
    if (!me) return false;

    if (key === 'Escape') {
      if (this.menu) {
        this.setMenu('');
        return true;
      }
      if (this.foldConfirmUntil > 0) {
        this.foldConfirmUntil = 0;
        this.render();
        return true;
      }
      return false;
    }

    const { phase, handNo, hostSeat, turnSeat, round, level } = this.state;

    if (phase === 'WAITING' && handNo === 0 && (code === 'Space' || key === 'Enter')) {
      const host = me.seat === hostSeat;
      if (host) {
        const others = this.players().filter((p) => p.online && p.seat !== me.seat);
        if (others.length > 0 && others.every((p) => p.ready)) {
          sfx.unlock();
          sfx.play('tap');
          this.actions.send('start');
          return true;
        }
      } else {
        sfx.unlock();
        sfx.play('tap');
        this.actions.send('ready', { value: !me.ready });
        return true;
      }
      return false;
    }

    const lower = key.toLowerCase();
    if (lower === 'e') {
      if (Date.now() < this.emojiCooldownUntil) return true;
      sfx.unlock();
      sfx.play('tap');
      this.setMenu('emoji');
      return true;
    }

    return this.handleGameKey(code, key, me);
  }

  protected handleGameKey(code: string, key: string, me: any): boolean {
    const { phase, turnSeat, round, level } = this.state;
    if (this.menu === 'raise' && ['1', '2', '3'].includes(key)) {
      const levels = LEVELS.filter((l) => l > level);
      const chosen = levels[Number(key) - 1];
      if (chosen !== undefined) {
        sfx.unlock();
        sfx.play('tap');
        this.play('raise', { level: chosen });
        return true;
      }
    }

    const myTurn = phase === 'BETTING' && turnSeat === me.seat;
    const lower = key.toLowerCase();
    if ((lower === 'l' || lower === 'k') && phase === 'BETTING' && me.status === 'active' && !me.looked) {
      sfx.unlock();
      this.actions.send('look');
      return true;
    }
    if ((code === 'Space' || lower === 'c') && myTurn) {
      sfx.unlock();
      sfx.play('tap');
      this.play('call');
      return true;
    }
    if (lower === 'r' && myTurn && level < LEVELS[LEVELS.length - 1]) {
      sfx.unlock();
      sfx.play('tap');
      this.setMenu('raise');
      return true;
    }
    if ((lower === 'b' || lower === 'p') && myTurn && round >= 2) {
      const targets = this.targets();
      if (targets.length === 1) {
        sfx.unlock();
        sfx.play('tap');
        this.play('compare', { targetSeat: targets[0] });
        return true;
      }
      if (targets.length > 1) {
        sfx.unlock();
        sfx.play('tap');
        this.setMenu('compare');
        return true;
      }
    }
    if (lower === 'f' && myTurn) {
      sfx.unlock();
      this.requestFold();
      return true;
    }
    return false;
  }

  toast(text: string) {
    const wide = this.isWide();
    const y = wide ? -66 : -96;
    this.toasts.destroyAllChildren();
    const w = Math.min(680, text.length * (wide ? 26 : 30) + 88);
    const box = panel(this.toasts, 0, y, w, wide ? 56 : 72, {
      fill: '#081e16',
      alpha: 242,
      radius: 32,
      border: THEME.gold,
      borderAlpha: 210,
    });
    label(box, text, 0, 0, wide ? 22 : 27, THEME.goldBright, { bold: true, maxWidth: w - 36 });
    const op = setOpacity(box, 0);
    box.setPosition(0, y - 14);
    tween(box)
      .to(0.18, { position: new Vec3(0, y, 0) }, { easing: 'cubicOut' })
      .delay(1.5)
      .to(0.22, { position: new Vec3(0, y + 14, 0) }, { easing: 'quadIn' })
      .call(() => box.destroy())
      .start();
    tween(op).to(0.18, { opacity: 255 }).delay(1.5).to(0.22, { opacity: 0 }).start();
  }

  /** Updates live radial turn timer, settle countdown, fold guard timeout, and emoji cooldown. */
  tick() {
    const now = Date.now();

    // Expire fold confirmation guard cleanly
    if (this.foldConfirmUntil > 0 && now >= this.foldConfirmUntil) {
      this.foldConfirmUntil = 0;
      this.render();
    }

    // Update emoji cooldown visual
    if (this.emojiCooldownUntil > 0) {
      const rem = this.emojiCooldownUntil - now;
      if (rem <= 0) {
        this.emojiCooldownUntil = 0;
        this.render();
      } else if (this.emojiCooldownLabel?.isValid) {
        this.emojiCooldownLabel.string = `${Math.ceil(rem / 1000)}s`;
      }
    }

    // Update live settle countdown
    if (this.settleStatusLabel?.isValid && this.settleEndsAt > 0 && this.state?.phase === 'SETTLING') {
      if (this.state.handNo >= this.state.totalHands) {
        this.settleStatusLabel.string = '本局结算 · 即将进入总结算';
      } else {
        const leftSec = Math.max(0, Math.ceil((this.settleEndsAt - now) / 1000));
        this.settleStatusLabel.string = leftSec > 0 ? `本局结算 · ${leftSec}s 后开始下一局` : '准备发下一局…';
      }
    }

    // Active player turn countdown ring
    const ringGraphics = this.countdown;
    if (!ringGraphics?.isValid || !this.state) return;
    const msLeft = Math.max(0, this.state.deadline - (now + this.clockOffset));
    const ratio = Math.min(1, msLeft / 20000);
    const sec = Math.ceil(msLeft / 1000);
    const urgent = sec <= 5 && msLeft > 0;
    const arcR = this.isWide() ? 45 : 52;

    ringGraphics.clear();
    ringGraphics.lineWidth = this.isWide() ? 6 : 7;
    ringGraphics.strokeColor = color('#000000', 110);
    ringGraphics.circle(0, 0, arcR);
    ringGraphics.stroke();

    const strokeHex = urgent ? THEME.coral : ratio < 0.45 ? THEME.amber : THEME.gold;
    ringGraphics.lineWidth = this.isWide() ? 6 : 7;
    ringGraphics.strokeColor = color(strokeHex);
    ringGraphics.arc(0, 0, arcR, Math.PI / 2, Math.PI / 2 + Math.PI * 2 * ratio, true);
    ringGraphics.stroke();

    if (this.countdownLabel?.isValid) {
      this.countdownLabel.string = `${sec}s`;
      this.countdownLabel.color = color(urgent ? THEME.coral : THEME.goldBright);
    }

    if (this.countdownIsMe && urgent && sec !== this.lastTickSecond) {
      this.lastTickSecond = sec;
      sfx.play('tick');
    }
  }

  protected isWide(): boolean {
    return getViewport().landscape;
  }

  protected potPos(): [number, number] {
    return this.isWide() ? [0, 50] : [0, 192];
  }

  protected handY(): number {
    return this.isWide() ? -168 : -246;
  }

  protected cardsPerPlayer(): number {
    return 3;
  }

  protected opponentSlots(count: number, wide: boolean): SeatSlot[] {
    return (wide ? LANDSCAPE_OPPONENTS : PORTRAIT_OPPONENTS)[count];
  }

  protected me() {
    return this.players().find((p) => p.playerId === this.actions.playerId);
  }

  protected players(): any[] {
    return Object.values(this.state?.players ?? {});
  }

  /** Computes balanced clockwise seat coordinates adapted to the active player count. */
  protected slot(seat: number): SeatSlot {
    const wide = this.isWide();
    const selfSlot = wide ? LANDSCAPE_SELF : PORTRAIT_SELF;
    const me = this.me();
    const mySeat = me?.seat ?? 0;
    if (seat === mySeat) return selfSlot;

    const opponents = this.players()
      .filter((p) => p.seat !== mySeat)
      .sort((a, b) => ((a.seat - mySeat + MAX_SEATS) % MAX_SEATS) - ((b.seat - mySeat + MAX_SEATS) % MAX_SEATS));
    const index = opponents.findIndex((p) => p.seat === seat);
    const count = Math.min(5, Math.max(1, opponents.length));
    const list = this.opponentSlots(count, wide);
    if (index >= 0 && index < list.length) return list[index];
    return list[0];
  }

  protected position(seat: number): [number, number] {
    const s = this.slot(seat);
    return [s.x, s.y];
  }

  protected setMenu(menu: TableView['menu']) {
    this.menu = this.menu === menu ? '' : menu;
    if (this.menu !== 'settings') {
      this.showRules = false;
      this.leaveConfirm = false;
    }
    this.render();
  }

  /** Anti-misclick confirmation when folding a looked Pair or stronger hand. */
  private requestFold() {
    const me = this.me();
    const now = Date.now();
    if (me?.looked && this.cards && this.cards.length === 3) {
      const rank = handRankInfo(this.cards, this.state?.rule235);
      if (rank.tier !== 'low' && now >= this.foldConfirmUntil) {
        this.foldConfirmUntil = now + 3200;
        sfx.play('tap');
        this.toast(`手握「${rank.text}」，再点一次确认弃牌`);
        this.render();
        return;
      }
    }
    this.foldConfirmUntil = 0;
    this.play('fold');
  }

  protected recordHand(payload: SettleMessage) {
    const handNo = this.state?.handNo ?? 0;
    if (!handNo || this.history.some((h) => h.handNo === handNo)) return;
    const players = this.players();
    const winnerNames = payload.winners.map(
      (s) => players.find((p) => p.seat === s)?.nickname ?? `座位${s + 1}`,
    );
    const mySeat = this.me()?.seat;
    const myDelta = payload.deltas.find((d) => d.seat === mySeat)?.delta ?? 0;
    this.history.unshift({
      handNo,
      pot: payload.pot,
      winnerNames,
      myDelta,
    });
    if (this.history.length > 20) this.history.pop();
  }

  protected extraRenderKey(): unknown[] {
    return [];
  }

  protected render() {
    if (!this.state) return;
    const { serverTime, ...visible } = this.state;
    const vp = getViewport();
    const foldArmed = this.foldConfirmUntil > Date.now();
    const emojiCooling = this.emojiCooldownUntil > Date.now();
    const key = JSON.stringify([
      vp.mode,
      visible,
      this.settle,
      this.menu,
      this.showRules,
      this.leaveConfirm,
      foldArmed,
      emojiCooling,
      this.history.length,
      this.cards,
      sfx.enabled,
      ...this.extraRenderKey(),
    ]);
    if (key === this.drawn) return;
    this.drawn = key;
    resetCursor();
    this.stage.destroyAllChildren();
    this.menuLayer.destroyAllChildren();
    this.countdown = null;
    this.countdownLabel = null;
    this.countdownIsMe = false;
    this.settleStatusLabel = null;
    this.emojiCooldownLabel = null;
    this.potNode = null;

    this.renderTop();
    this.renderCenter();
    for (const player of this.players()) this.renderSeat(player);
    this.renderHand();
    this.renderBar();
    this.renderMenu();
    this.tick();
  }

  private renderTop() {
    const wide = this.isWide();
    const { code, handNo, totalHands, rule235 } = this.state;

    if (wide) {
      const bar = panel(this.stage, 0, 324, 1216, 56, {
        fill: THEME.panel,
        alpha: 225,
        radius: 18,
        border: THEME.border,
        borderAlpha: 165,
        shadow: true,
      });

      const codePill = rect(bar, -496, 0, 192, 40, THEME.bgDeep, 12, 220, THEME.border, 1.5, 160);
      label(codePill, `房号 ${code}`, 0, 0, 21, THEME.goldBright, { bold: true, maxWidth: 180 });
      onTap(codePill, () => this.actions.invite());

      const progressText = handNo > 0 ? `第 ${handNo}/${totalHands} 局` : `共 ${totalHands} 局`;
      label(bar, progressText, -320, 0, 21, THEME.text, { bold: true, maxWidth: 140 });
      if (rule235) {
        badge(bar, '235 规则', -204, 0, {
          fill: '#402a0d',
          textFill: THEME.gold,
          border: THEME.goldDim,
          size: 16,
          width: 96,
          height: 28,
        });
      }

      button(bar, {
        name: 'invite',
        text: '邀请好友',
        icon: 'share',
        x: 342,
        y: 0,
        width: 142,
        height: 42,
        radius: 12,
        size: 19,
        fill: THEME.secondary,
        border: THEME.border,
        onClick: () => this.actions.invite(),
      });

      button(bar, {
        name: 'history',
        text: '战绩',
        icon: 'list',
        x: 472,
        y: 0,
        width: 102,
        height: 42,
        radius: 12,
        size: 19,
        fill: this.menu === 'history' ? THEME.amber : THEME.panelSoft,
        border: this.menu === 'history' ? THEME.goldBright : THEME.border,
        onClick: () => this.setMenu('history'),
      });

      button(bar, {
        name: 'settings',
        text: '',
        icon: 'gear',
        x: 564,
        y: 0,
        width: 56,
        height: 42,
        radius: 12,
        fill: this.menu === 'settings' ? THEME.secondary : THEME.panelSoft,
        border: this.menu === 'settings' ? THEME.gold : THEME.border,
        onClick: () => this.setMenu('settings'),
      });
      return;
    }

    // Portrait H5 Top HUD
    const bar = panel(this.stage, 0, 616, 718, 76, {
      fill: THEME.panel,
      alpha: 225,
      radius: 22,
      border: THEME.border,
      borderAlpha: 165,
      shadow: true,
    });

    const codePill = rect(bar, -244, 0, 198, 52, THEME.bgDeep, 16, 220, THEME.border, 1.5, 160);
    label(codePill, `房号 ${code}`, 0, 0, 24, THEME.goldBright, { bold: true, maxWidth: 184 });
    onTap(codePill, () => this.actions.invite());

    const progressText = handNo > 0 ? `${handNo}/${totalHands} 局` : `共 ${totalHands} 局`;
    label(bar, progressText, -74, rule235 ? 11 : 0, 23, THEME.text, { bold: true, maxWidth: 128 });
    if (rule235) {
      badge(bar, '235', -74, -17, {
        fill: '#402a0d',
        textFill: THEME.gold,
        border: THEME.goldDim,
        size: 15,
        width: 64,
        height: 22,
      });
    }

    button(bar, {
      name: 'invite',
      text: '邀请',
      icon: 'share',
      x: 102,
      y: 0,
      width: 124,
      height: 54,
      radius: 15,
      size: 23,
      fill: THEME.secondary,
      border: THEME.border,
      onClick: () => this.actions.invite(),
    });

    button(bar, {
      name: 'history',
      text: '',
      icon: 'list',
      x: 214,
      y: 0,
      width: 72,
      height: 54,
      radius: 15,
      fill: this.menu === 'history' ? THEME.amber : THEME.panelSoft,
      border: this.menu === 'history' ? THEME.goldBright : THEME.border,
      onClick: () => this.setMenu('history'),
    });

    button(bar, {
      name: 'settings',
      text: '',
      icon: 'gear',
      x: 300,
      y: 0,
      width: 72,
      height: 54,
      radius: 15,
      fill: this.menu === 'settings' ? THEME.secondary : THEME.panelSoft,
      border: this.menu === 'settings' ? THEME.gold : THEME.border,
      onClick: () => this.setMenu('settings'),
    });
  }

  private renderCenter() {
    const wide = this.isWide();
    const [potX, potY] = this.potPos();
    const { phase, handNo, totalHands, pot, round, level, code } = this.state;

    if (phase === 'WAITING') {
      const players = this.players().filter((p) => p.online);
      if (handNo > 0) {
        const box = panel(this.stage, potX, potY, wide ? 400 : 440, wide ? 110 : 128, {
          fill: THEME.panel,
          alpha: 225,
          radius: 22,
          border: THEME.goldDim,
        });
        label(box, '对局暂停', 0, 20, wide ? 26 : 32, THEME.goldBright, { bold: true });
        label(box, '在线人数不足 2 人，等待玩家回到牌桌', 0, -22, wide ? 19 : 22, THEME.muted, {
          maxWidth: wide ? 360 : 400,
        });
        return;
      }

      const box = panel(this.stage, potX, wide ? 38 : potY - 26, wide ? 390 : 360, wide ? 130 : 144, {
        fill: THEME.panel,
        alpha: 222,
        radius: 22,
        border: THEME.goldDim,
        borderAlpha: 165,
      });
      const readyCount = players.filter((p) => p.ready || p.seat === this.state.hostSeat).length;
      label(box, `房号  ${code}`, 0, wide ? 36 : 40, wide ? 27 : 30, THEME.goldBright, { bold: true });
      if (players.length < 2) {
        label(box, '等待好友加入（2–6 人开局）', 0, -4, wide ? 19 : 21, THEME.text, { maxWidth: 340 });
        label(box, '点击右上角「邀请」复制链接发给好友', 0, wide ? -36 : -40, wide ? 17 : 19, THEME.muted, {
          maxWidth: 340,
        });
      } else {
        label(box, `已入座 ${players.length} 人 · 已准备 ${readyCount}/${players.length}`, 0, -4, wide ? 20 : 22, THEME.text, {
          bold: true,
          maxWidth: 340,
        });
        const allReady = readyCount === players.length;
        label(
          box,
          allReady ? '全员就绪，等待房主开局' : '等待其他玩家点击准备',
          0,
          wide ? -38 : -42,
          wide ? 18 : 19,
          allReady ? THEME.gold : THEME.muted,
          { maxWidth: 340 },
        );
      }
      return;
    }

    // Active Pot Medallion
    const potCard = panel(this.stage, potX, potY + 6, 256, wide ? 78 : 94, {
      fill: '#072219',
      alpha: 225,
      radius: wide ? 39 : 47,
      border: THEME.gold,
      borderAlpha: 185,
      shadow: true,
    });
    this.potNode = potCard;

    chipStack(potCard, -72, 0, pot, wide ? 14 : 16);
    label(potCard, '底池', 22, wide ? 19 : 23, wide ? 17 : 20, THEME.muted, { bold: true });
    label(potCard, String(pot), 22, wide ? -10 : -12, wide ? 38 : 44, THEME.goldBright, {
      bold: true,
      maxWidth: 146,
    });

    this.renderCenterExtra(potX, potY, wide);
  }

  protected renderCenterExtra(potX: number, potY: number, wide: boolean) {
    const { phase, handNo, totalHands, round, level } = this.state;
    let subText = `第 ${round} 轮  ·  单注 ${level}`;
    let subBorder = THEME.border;
    let subColor = THEME.text;
    if (phase === 'COMPARING') {
      subText = '正在比牌对决…';
      subBorder = THEME.amber;
      subColor = THEME.goldBright;
    } else if (phase === 'SETTLING') {
      const leftSec = this.settleEndsAt > 0 ? Math.max(1, Math.ceil((this.settleEndsAt - Date.now()) / 1000)) : 8;
      subText = handNo >= totalHands ? '本局结算 · 即将进入总结算' : `本局结算 · ${leftSec}s 后开始下一局`;
      subBorder = THEME.gold;
      subColor = THEME.goldBright;
    } else if (phase === 'DEALING') {
      subText = '正在发牌…';
    }
    const statusPill = badge(this.stage, subText, potX, potY - (wide ? 58 : 74), {
      fill: THEME.panel,
      textFill: subColor,
      border: subBorder,
      size: wide ? 18 : 21,
      width: Math.max(wide ? 230 : 270, subText.length * (wide ? 17 : 20) + 46),
      height: wide ? 34 : 40,
      alpha: 225,
    });
    if (phase === 'SETTLING') {
      this.settleStatusLabel = statusPill.getComponentInChildren(Label);
    }
  }

  private renderSeat(player: any) {
    const wide = this.isWide();
    const me = this.me();
    const isMe = player.seat === me?.seat;
    const slot = this.slot(player.seat);
    const { x, y, side } = slot;
    const { phase, dealerSeat, hostSeat, turnSeat } = this.state;
    const seat = node(this.stage, x, y, 150, 150, `seat${player.seat}`);
    const out = player.status === 'folded' || player.status === 'lost';
    const isTurn = phase === 'BETTING' && turnSeat === player.seat;
    const isWinner = Boolean(this.settle?.winners.includes(player.seat));
    const isCompareTarget = this.menu === 'compare' && this.targets().includes(player.seat);
    const r = wide ? (isMe ? 36 : 37) : isMe ? 42 : 44;

    if (isWinner) {
      const halo = ring(seat, 0, 0, r + 12, THEME.goldBright, 4.5, 220);
      ring(seat, 0, 0, r + 7, THEME.gold, 7, 255);
      tween(halo)
        .repeatForever(
          tween(halo)
            .to(0.65, { scale: new Vec3(1.09, 1.09, 1) }, { easing: 'sineInOut' })
            .to(0.65, { scale: new Vec3(1, 1, 1) }, { easing: 'sineInOut' }),
        )
        .start();
    }

    if (isTurn) {
      ring(seat, 0, 0, r + 11, THEME.gold, 2.5, 95);
    }

    avatar(seat, player.avatar, 0, 0, r);

    if (out || !player.online || player.status === 'spectating') {
      circle(seat, 0, 0, r, '#000000', 155);
    }

    if (isTurn) {
      this.countdown = node(seat, 0, 0, 110, 110).addComponent(Graphics);
      this.countdownIsMe = isMe;
      const timerPill = rect(
        seat,
        0,
        r + (wide ? 12 : 14),
        wide ? 54 : 62,
        wide ? 24 : 28,
        THEME.bgDeep,
        12,
        240,
        THEME.gold,
        1.5,
        210,
      );
      this.countdownLabel = label(timerPill, '', 0, 0, wide ? 16 : 19, THEME.goldBright, { bold: true });
    }

    const statusBadge = this.seatStatusBadge(player, wide);
    if (statusBadge) {
      badge(seat, statusBadge.text, 0, statusBadge.y ?? 0, {
        fill: statusBadge.fill,
        textFill: statusBadge.textFill,
        border: statusBadge.border,
        size: statusBadge.size,
        height: statusBadge.height,
      });
    }

    if (phase !== 'WAITING' && dealerSeat === player.seat) {
      const puck = circle(seat, -r + 2, r - 5, wide ? 14 : 17, THEME.primary, 255, THEME.goldBright, 2);
      label(puck, '庄', 0, 0, wide ? 16 : 19, THEME.text, { bold: true });
    }

    if (hostSeat === player.seat) {
      const crownDot = circle(seat, -r + 2, -r + 7, wide ? 13 : 15, THEME.panel, 245, THEME.gold, 1.8);
      drawIcon(crownDot, 'crown', 0, 1, wide ? 15 : 18, THEME.gold);
    }

    if (phase === 'WAITING' && player.ready) {
      badge(seat, '已准备', r + (wide ? 12 : 16), r - 5, {
        fill: '#165e40',
        textFill: '#c9ffe4',
        border: '#44c287',
        size: wide ? 14 : 17,
        width: wide ? 60 : 72,
        height: wide ? 24 : 28,
      });
    }

    const { text: plateSub, color: plateSubColor } = this.seatScoreText(player, isMe);

    if (isMe) {
      const plateW = wide ? 164 : 178;
      const plateH = wide ? 68 : 78;
      const plate = panel(seat, wide ? 130 : 146, 0, plateW, plateH, {
        fill: THEME.panel,
        alpha: 230,
        radius: 16,
        border: isTurn ? THEME.gold : THEME.border,
        borderAlpha: isTurn ? 230 : 150,
        shadow: false,
      });
      label(plate, player.nickname, -plateW / 2 + 16, wide ? 14 : 17, wide ? 20 : 23, THEME.text, {
        bold: true,
        align: 'left',
        maxWidth: plateW - 28,
      });
      label(plate, plateSub, -plateW / 2 + 16, wide ? -14 : -17, wide ? 19 : 22, plateSubColor, {
        bold: true,
        align: 'left',
        maxWidth: plateW - 28,
      });
    } else {
      const plateW = wide ? 128 : 146;
      const plateH = wide ? 46 : 56;
      const plate = panel(seat, 0, wide ? -56 : -68, plateW, plateH, {
        fill: THEME.panel,
        alpha: 232,
        radius: 13,
        border: isTurn ? THEME.gold : THEME.border,
        borderAlpha: isTurn ? 230 : 145,
        shadow: false,
      });
      label(plate, player.nickname, 0, wide ? 10 : 13, wide ? 18 : 21, THEME.text, {
        bold: true,
        maxWidth: plateW - 14,
      });
      label(plate, plateSub, 0, wide ? -11 : -13, wide ? 18 : 21, plateSubColor, {
        bold: true,
        maxWidth: plateW - 14,
      });
    }

    const betShown = this.seatBetAmount(player);
    if (betShown > 0 && phase !== 'WAITING') {
      const betPos = this.seatBetPos(side, wide);
      const betPill = rect(
        seat,
        betPos[0],
        betPos[1],
        wide ? 76 : 84,
        wide ? 28 : 32,
        THEME.bgDeep,
        14,
        225,
        THEME.goldDim,
        1.5,
        190,
      );
      chip(betPill, wide ? -20 : -22, 0, wide ? 8.5 : 10, THEME.gold);
      label(betPill, String(betShown), wide ? 9 : 10, 0, wide ? 18 : 21, THEME.goldBright, {
        bold: true,
        maxWidth: 44,
      });
    }

    this.renderSeatCards(seat, player, isMe, side, y, wide);

    const delta = this.settle?.deltas.find((d) => d.seat === player.seat)?.delta;
    if (delta !== undefined && phase !== 'WAITING') {
      const text = delta > 0 ? `+${delta}` : String(delta);
      const tagY = wide ? 52 : isMe ? 62 : 66;
      const tag = rect(
        seat,
        0,
        tagY,
        wide ? 96 : 112,
        wide ? 36 : 44,
        delta > 0 ? '#3a2a08' : '#182420',
        18,
        240,
        delta > 0 ? THEME.gold : THEME.border,
        2,
      );
      label(tag, text, 0, 0, wide ? 23 : 29, delta > 0 ? THEME.goldBright : THEME.coral, { bold: true });
      tag.setPosition(0, tagY - 12);
      tween(tag).to(0.32, { position: new Vec3(0, tagY, 0) }, { easing: 'backOut' }).start();
    }

    if (isCompareTarget) {
      seat.name = `btn:target${player.seat}`;
      const reticle = ring(seat, 0, 0, r + 7, THEME.coral, wide ? 4 : 5, 255);
      ring(seat, 0, 0, r + 12, THEME.goldBright, 2, 180);
      badge(seat, '点击比牌', 0, r + (wide ? 20 : 24), {
        fill: THEME.primary,
        textFill: THEME.goldBright,
        border: THEME.goldBright,
        size: wide ? 15 : 18,
        width: wide ? 82 : 96,
        height: wide ? 24 : 28,
      });
      tween(reticle)
        .repeatForever(
          tween(reticle)
            .to(0.5, { scale: new Vec3(1.07, 1.07, 1) }, { easing: 'sineInOut' })
            .to(0.5, { scale: new Vec3(1, 1, 1) }, { easing: 'sineInOut' }),
        )
        .start();
      onTap(seat, () => this.play('compare', { targetSeat: player.seat }));
    }
  }

  protected seatStatusBadge(
    player: any,
    wide: boolean,
  ): { text: string; fill: string; textFill: string; border: string; size: number; height: number; y?: number } | null {
    const { phase } = this.state;
    if (!player.online) {
      return {
        text: '离线',
        fill: '#222a27',
        textFill: THEME.muted,
        border: THEME.muted,
        size: wide ? 16 : 20,
        height: wide ? 26 : 32,
      };
    }
    if (player.status === 'lost') {
      return {
        text: '比牌负',
        fill: '#471518',
        textFill: THEME.coral,
        border: THEME.coral,
        size: wide ? 15 : 18,
        height: wide ? 25 : 30,
      };
    }
    if (player.status === 'folded') {
      return {
        text: '已弃牌',
        fill: '#212b28',
        textFill: THEME.muted,
        border: THEME.border,
        size: wide ? 15 : 18,
        height: wide ? 25 : 30,
      };
    }
    if (player.status === 'spectating' && phase !== 'WAITING') {
      return {
        text: '旁观',
        fill: '#192b24',
        textFill: THEME.muted,
        border: THEME.border,
        size: wide ? 15 : 18,
        height: wide ? 25 : 30,
      };
    }
    return null;
  }

  protected seatScoreText(player: any, isMe: boolean): { text: string; color: string } {
    const scoreStr = player.score > 0 ? `+${player.score}` : String(player.score);
    const scoreColor = player.score > 0 ? THEME.goldBright : player.score < 0 ? THEME.coral : THEME.text;
    return { text: isMe ? `积分 ${scoreStr}` : scoreStr, color: scoreColor };
  }

  protected seatBetAmount(player: any): number {
    return player.bet;
  }

  protected seatBetPos(side: SeatSide, wide: boolean): [number, number] {
    if (wide) {
      return side === 'self'
        ? [456, 138]
        : side === 'left'
          ? [116, -38]
          : side === 'right'
            ? [-116, -38]
            : [-96, -2];
    }
    return side === 'self'
      ? [260, 332]
      : side === 'left'
        ? [94, -62]
        : side === 'right'
          ? [-94, -62]
          : [-108, -6];
  }

  protected renderSeatCards(seat: Node, player: any, isMe: boolean, side: SeatSide, y: number, wide: boolean) {
    const { phase } = this.state;
    const shown = this.settle?.hands.find((h) => h.seat === player.seat);
    if (!isMe && shown) {
      const cx = side === 'left' ? (wide ? 104 : 102) : side === 'right' ? (wide ? -104 : -102) : 0;
      const cy = side === 'top' ? (wide ? -108 : -136) : !wide && Math.abs(y - 170) < 30 ? 64 : 4;
      const cw = wide ? 42 : 46;
      shown.cards.forEach((c, i) => card(seat, cx + (i - 1) * (wide ? 34 : 36), cy, cw, c, (1 - i) * 5));
      const rank = handRankInfo(shown.cards, this.state.rule235);
      badge(seat, rank.text, cx, cy - (wide ? 36 : 40), {
        fill: rank.tier === 'epic' ? '#6e1d19' : THEME.panel,
        textFill: rank.tier === 'low' ? THEME.muted : THEME.goldBright,
        border: rank.tier === 'epic' ? THEME.gold : THEME.border,
        size: wide ? 15 : 18,
        height: wide ? 24 : 28,
      });
    } else if (!isMe && player.status === 'active' && phase !== 'DEALING' && phase !== 'WAITING') {
      const cx = side === 'left' ? (wide ? 74 : 78) : side === 'right' ? (wide ? -74 : -78) : wide ? 76 : 88;
      const cy = side === 'top' ? -2 : 4;
      [0, 1, 2].forEach((i) => card(seat, cx + (i - 1) * (wide ? 12 : 13), cy, wide ? 26 : 29, undefined, (1 - i) * 8));
      if (player.looked) {
        badge(seat, '已看', cx, cy - (wide ? 24 : 27), {
          fill: '#47300d',
          textFill: THEME.goldBright,
          border: THEME.gold,
          size: wide ? 14 : 16,
          width: wide ? 50 : 56,
          height: wide ? 21 : 24,
        });
      }
    }
  }

  protected renderHand() {
    const wide = this.isWide();
    const hy = this.handY();
    const me = this.me();
    const inHand =
      me && me.status !== 'spectating' && this.state.phase !== 'WAITING' && this.state.phase !== 'ENDED';
    const visible = inHand && this.state.phase !== 'DEALING';
    const canPeek = Boolean(visible && this.state.phase === 'BETTING' && me.status === 'active' && !me.looked);
    const key = visible ? JSON.stringify([wide, this.cards, me.status, canPeek, this.state.rule235]) : '';
    if (key === this.drawnHand) return;

    const prevParsed = this.drawnHand ? JSON.parse(this.drawnHand) : null;
    const reveal = this.cards !== null && prevParsed !== null && prevParsed[1] === null;
    this.drawnHand = key;
    this.hand.destroyAllChildren();
    if (!visible) return;

    const cardWidth = wide ? 96 : 132;
    const spacing = wide ? 102 : 138;
    const angles = [5, 0, -5];
    const yOffsets = wide ? [-6, 3, -6] : [-8, 4, -8];

    const fan = node(this.hand, 0, hy, spacing * 3 + 30, cardWidth * 1.55);
    if (canPeek) {
      onTap(fan, () => this.actions.send('look'), { scale: true, silent: true });
    }

    [0, 1, 2].forEach((i) => {
      const cx = (i - 1) * spacing;
      const cy = yOffsets[i];
      const angle = angles[i];
      const face = this.cards?.[i];
      const shown = card(fan, cx, cy, cardWidth, reveal ? undefined : face, angle);
      if (reveal && face) {
        const back = shown;
        tween(back)
          .delay(i * 0.06)
          .to(0.13, { scale: new Vec3(0, 1.06, 1), position: new Vec3(cx, cy + 10, 0) }, { easing: 'quadIn' })
          .call(() => {
            if (!fan.isValid) return;
            back.destroy();
            const front = card(fan, cx, cy + 10, cardWidth, face, angle);
            front.setScale(0, 1.06, 1);
            tween(front)
              .to(0.16, { scale: new Vec3(1, 1, 1), position: new Vec3(cx, cy, 0) }, { easing: 'backOut' })
              .start();
          })
          .start();
      }
    });

    if (reveal) sfx.play('flip');

    if (me.status !== 'active') {
      rect(this.hand, 0, hy, spacing * 3 + 22, cardWidth * 1.5, '#000000', 16, 125);
      const outText = me.status === 'lost' ? '比牌惜败' : '已弃牌';
      badge(this.hand, outText, 0, hy, {
        fill: '#231617',
        textFill: me.status === 'lost' ? THEME.coral : THEME.muted,
        border: me.status === 'lost' ? THEME.coral : THEME.border,
        size: wide ? 21 : 26,
        width: wide ? 132 : 156,
        height: wide ? 38 : 46,
      });
      return;
    }

    const badgeY = hy - (wide ? 82 : 114);
    if (this.cards && this.cards.length === 3) {
      const rank = handRankInfo(this.cards, this.state.rule235);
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
        size: wide ? 18 : 22,
        width: Math.max(wide ? 96 : 120, rank.text.length * (wide ? 22 : 26) + 38),
        height: wide ? 28 : 36,
      });
      if (reveal) {
        rankBadge.setScale(0.6, 0.6, 1);
        tween(rankBadge).delay(0.24).to(0.22, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
        if (rank.tier === 'high' || rank.tier === 'epic') {
          tween(this.fx)
            .delay(0.22)
            .call(() => {
              sfx.play('bigHand');
              this.burstSparkles(0, hy, rank.tier === 'epic' ? 16 : 10, rank.tier === 'epic' ? THEME.goldBright : THEME.gold);
            })
            .start();
        }
      }
    } else if (canPeek) {
      const hint = badge(this.hand, wide ? '点击牌面或按 L 看牌' : '点击牌面看牌', 0, badgeY, {
        fill: THEME.panel,
        textFill: THEME.goldBright,
        border: THEME.goldDim,
        size: wide ? 16 : 20,
        width: wide ? 196 : 168,
        height: wide ? 28 : 34,
        alpha: 225,
      });
      const op = setOpacity(hint, 235);
      tween(op)
        .repeatForever(tween(op).to(1.0, { opacity: 145 }).to(1.0, { opacity: 245 }))
        .start();
    }
  }

  private targets(): number[] {
    const me = this.me();
    return this.players()
      .filter((p) => p.status === 'active' && p.seat !== me?.seat)
      .map((p) => p.seat);
  }

  protected play(type: string, payload: object = {}) {
    this.menu = '';
    this.foldConfirmUntil = 0;
    if (type === 'fold') sfx.play('fold');
    this.actions.send(type, { turnSeq: this.state.turnSeq, ...payload });
    this.render();
  }

  private renderBar() {
    const wide = this.isWide();
    const me = this.me();
    if (!me) return;
    const { phase, handNo, hostSeat, turnSeat, round, level } = this.state;

    // Emoji button with 2s cooldown visual
    const cooling = this.emojiCooldownUntil > Date.now();
    const emojiBtn = button(this.stage, {
      name: 'emoji',
      text: '',
      icon: 'smile',
      hotkey: wide && !cooling ? 'E' : undefined,
      x: wide ? 464 : 306,
      y: wide ? -214 : -442,
      width: wide ? 64 : 78,
      height: wide ? 64 : 78,
      radius: wide ? 18 : 22,
      fill: this.menu === 'emoji' ? THEME.secondary : THEME.panelSoft,
      border: this.menu === 'emoji' ? THEME.gold : THEME.border,
      enabled: !cooling,
      onClick: () => this.setMenu('emoji'),
    });
    if (cooling) {
      const rem = Math.max(1, Math.ceil((this.emojiCooldownUntil - Date.now()) / 1000));
      const mask = rect(emojiBtn, 0, 2, wide ? 60 : 74, wide ? 58 : 72, '#000000', wide ? 16 : 20, 155);
      this.emojiCooldownLabel = label(mask, `${rem}s`, 0, 0, wide ? 20 : 24, THEME.goldBright, { bold: true });
    }

    // Bottom Control Dock surface
    const myTurn = phase === 'BETTING' && turnSeat === me.seat;
    const dockW = wide ? 860 : 734;
    const dockH = wide ? 92 : 154;
    const dockY = wide ? -310 : -586;
    const dock = panel(this.stage, 0, dockY, dockW, dockH, {
      fill: '#071b14',
      alpha: 242,
      radius: wide ? 22 : 26,
      border: myTurn ? THEME.gold : THEME.border,
      borderAlpha: myTurn ? 225 : 140,
      shadow: true,
    });

    if (phase === 'WAITING' && handNo === 0) {
      const host = me.seat === hostSeat;
      const others = this.players().filter((p) => p.online && p.seat !== me.seat);
      const canStart = others.length > 0 && others.every((p) => p.ready);
      const hint = host
        ? canStart
          ? '所有玩家已准备，随时开始'
          : others.length === 0
            ? '等待好友入座后开始'
            : '等待其他玩家准备'
        : me.ready
          ? '已准备，等待房主开始'
          : '点击下方按钮准备开局';
      label(dock, hint, wide ? -180 : 0, wide ? 0 : 52, wide ? 19 : 20, canStart || me.ready ? THEME.gold : THEME.muted, {
        maxWidth: wide ? 360 : 620,
      });

      button(dock, {
        name: host ? 'start' : 'ready',
        text: host ? '开始牌局' : me.ready ? '取消准备' : '准备就绪',
        hotkey: 'Space',
        x: wide ? 210 : 0,
        y: wide ? 0 : -14,
        width: wide ? 310 : 460,
        height: wide ? 60 : 88,
        radius: wide ? 16 : 20,
        size: wide ? 25 : 34,
        fill: host ? THEME.primary : me.ready ? THEME.panelSoft : THEME.secondary,
        border: host || !me.ready ? THEME.gold : THEME.border,
        enabled: !host || canStart,
        onClick: () =>
          host ? this.actions.send('start') : this.actions.send('ready', { value: !me.ready }),
      });
      return;
    }

    if (me.status === 'spectating') {
      label(dock, '本局旁观中 · 下一局将自动加入牌桌', 0, 0, wide ? 21 : 26, THEME.muted, { bold: true });
      return;
    }

    this.renderActionBar(dock, me, myTurn, wide, dockW);
  }

  protected renderActionBar(dock: Node, me: any, myTurn: boolean, wide: boolean, dockW: number) {
    const { phase, turnSeat, round, level } = this.state;
    const turnPlayer = this.players().find((p) => p.seat === turnSeat);
    let statusText = '';
    let statusColor = THEME.muted;
    if (myTurn) {
      statusText = me.looked ? '轮到你行动 · 已看牌（双倍下注）' : '轮到你行动 · 闷牌中（单倍下注）';
      statusColor = THEME.goldBright;
    } else if (phase === 'BETTING' && turnPlayer) {
      statusText = `等待 ${turnPlayer.nickname} 行动…`;
    } else if (phase === 'COMPARING') {
      statusText = '比牌对决中…';
      statusColor = THEME.gold;
    } else if (phase === 'SETTLING') {
      statusText = '本局结算中…';
      statusColor = THEME.gold;
    }
    if (statusText) {
      label(dock, statusText, 0, wide ? 32 : 52, wide ? 16 : 20, statusColor, {
        bold: myTurn,
        maxWidth: dockW - 40,
      });
    }

    const multiplier = me.looked ? 2 : 1;
    const targets = this.targets();
    const canCompare = myTurn && round >= 2 && targets.length > 0;
    const canLook = phase === 'BETTING' && me.status === 'active' && !me.looked;
    const canRaise = myTurn && level < LEVELS[LEVELS.length - 1];
    const foldArmed = myTurn && this.foldConfirmUntil > Date.now();

    const actions: {
      name: string;
      text: string;
      subtext?: string;
      hotkey: string;
      fill: string;
      border?: string;
      enabled: boolean;
      onClick: () => void;
    }[] = [
      {
        name: 'fold',
        text: foldArmed ? '确认弃牌' : '弃牌',
        subtext: foldArmed ? '再次点击' : undefined,
        hotkey: 'F',
        fill: foldArmed ? THEME.primary : THEME.danger,
        border: foldArmed ? THEME.coral : '#9e4347',
        enabled: myTurn,
        onClick: () => this.requestFold(),
      },
      {
        name: 'compare',
        text: '比牌',
        subtext: round >= 2 ? `${level * 2 * multiplier}分` : '第2轮',
        hotkey: 'B',
        fill: this.menu === 'compare' ? THEME.primary : THEME.amber,
        border: this.menu === 'compare' ? THEME.goldBright : THEME.goldDim,
        enabled: canCompare,
        onClick: () =>
          targets.length === 1
            ? this.play('compare', { targetSeat: targets[0] })
            : this.setMenu('compare'),
      },
      {
        name: 'look',
        text: me.looked ? '已看' : '看牌',
        hotkey: 'L',
        fill: THEME.secondary,
        border: canLook ? THEME.gold : THEME.border,
        enabled: canLook,
        onClick: () => this.actions.send('look'),
      },
      {
        name: 'raise',
        text: '加注',
        subtext: level < LEVELS[LEVELS.length - 1] ? (this.menu === 'raise' ? '收起' : '选档') : '已满',
        hotkey: 'R',
        fill: this.menu === 'raise' ? THEME.amber : THEME.secondary,
        border: this.menu === 'raise' ? THEME.goldBright : THEME.border,
        enabled: canRaise,
        onClick: () => this.setMenu('raise'),
      },
      {
        name: 'call',
        text: '跟注',
        subtext: `${level * multiplier}分`,
        hotkey: 'C',
        fill: THEME.primary,
        border: THEME.goldBright,
        enabled: myTurn,
        onClick: () => this.play('call'),
      },
    ];

    const stepX = wide ? 164 : 141;
    const btnW = wide ? 152 : 132;
    const btnH = wide ? 56 : 92;
    const btnY = wide ? -10 : -14;

    actions.forEach((act, i) => {
      const btn = button(dock, {
        name: act.name,
        text: act.text,
        subtext: act.subtext,
        hotkey: act.hotkey,
        x: (i - 2) * stepX,
        y: btnY,
        width: btnW,
        height: btnH,
        radius: wide ? 13 : 17,
        size: wide ? (act.subtext ? 19 : 22) : act.subtext ? 25 : 29,
        subSize: wide ? 14 : 19,
        fill: act.fill,
        border: act.border,
        enabled: act.enabled,
        onClick: act.onClick,
      });
      if (act.name === 'fold' && foldArmed) {
        tween(btn)
          .repeatForever(
            tween(btn)
              .to(0.32, { scale: new Vec3(1.04, 1.04, 1) }, { easing: 'sineInOut' })
              .to(0.32, { scale: new Vec3(1, 1, 1) }, { easing: 'sineInOut' }),
          )
          .start();
      }
    });
  }

  private renderMenu() {
    const wide = this.isWide();
    const me = this.me();
    this.renderGameMenu(wide, me);

    if (this.menu === 'emoji') {
      backdrop(this.menuLayer, 75, () => this.setMenu(''));
      const trayW = wide ? 640 : 708;
      const trayH = wide ? 86 : 108;
      const tray = panel(this.menuLayer, 0, wide ? -210 : -458, trayW, trayH, {
        fill: THEME.panel,
        alpha: 248,
        radius: 24,
        border: THEME.goldDim,
        borderAlpha: 200,
      });
      const step = wide ? 76 : 84;
      EMOJIS.forEach((emoji, id) => {
        const item = node(tray, -((EMOJIS.length - 1) * step) / 2 + id * step, 0, wide ? 68 : 78, wide ? 68 : 78, `btn:emoji${id}`);
        circle(item, 0, 0, wide ? 28 : 34, THEME.panelSoft, 220, THEME.border, 1.5);
        label(item, emoji, 0, -1, wide ? 34 : 42);
        onTap(item, () => {
          this.emojiCooldownUntil = Date.now() + 2000;
          this.actions.send('emoji', { id });
          this.setMenu('');
        });
      });
      tray.setScale(0.92, 0.92, 1);
      tween(tray).to(0.16, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
    }

    // Live Session Ledger Modal (`btn:history`)
    if (this.menu === 'history') {
      backdrop(this.menuLayer, 145, () => this.setMenu(''));
      const modalW = wide ? 640 : 640;
      const modalH = wide ? 536 : 740;
      const modal = panel(this.menuLayer, 0, wide ? 12 : 40, modalW, modalH, {
        fill: THEME.panel,
        alpha: 252,
        radius: 26,
        border: THEME.goldDim,
        borderAlpha: 215,
      });

      const topY = modalH / 2;
      label(modal, '本房战绩', 0, topY - (wide ? 36 : 44), wide ? 28 : 34, THEME.goldBright, { bold: true });

      const closeBtn = node(modal, modalW / 2 - 42, topY - (wide ? 36 : 44), 48, 48, 'btn:closeHistory');
      circle(closeBtn, 0, 0, wide ? 19 : 22, THEME.panelSoft, 240, THEME.border, 1.5);
      drawIcon(closeBtn, 'close', 0, 0, wide ? 17 : 20, THEME.muted);
      onTap(closeBtn, () => this.setMenu(''));

      // Current Standings Box
      const sorted = [...this.players()].sort((a, b) => b.score - a.score);
      const standH = wide ? 114 : 156;
      const standY = topY - (wide ? 124 : 162);
      const standBox = rect(modal, 0, standY, modalW - 64, standH, THEME.bgDeep, 16, 225, THEME.border, 1.5, 160);
      label(standBox, '实时积分榜', -(modalW - 64) / 2 + 18, standH / 2 - 20, wide ? 16 : 19, THEME.muted, {
        bold: true,
        align: 'left',
        maxWidth: 160,
      });

      const cols = Math.min(3, Math.max(2, sorted.length));
      const cellW = (modalW - 96) / cols;
      sorted.slice(0, 6).forEach((p, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const cx = -((cols - 1) * cellW) / 2 + col * cellW;
        const cy = standH / 2 - (wide ? 52 : 64) - row * (wide ? 34 : 44);
        const scoreStr = p.score > 0 ? `+${p.score}` : String(p.score);
        const scColor = p.score > 0 ? THEME.goldBright : p.score < 0 ? THEME.coral : THEME.muted;
        label(standBox, `${idx + 1}. ${p.nickname}`, cx - cellW / 2 + 12, cy, wide ? 17 : 20, THEME.text, {
          bold: idx === 0,
          align: 'left',
          maxWidth: cellW - 68,
        });
        label(standBox, scoreStr, cx + cellW / 2 - 12, cy, wide ? 18 : 21, scColor, {
          bold: true,
          align: 'right',
          maxWidth: 64,
        });
      });

      // Recent Hand-by-Hand Log
      const logTitleY = standY - standH / 2 - (wide ? 26 : 34);
      label(modal, `近期对局记录（共 ${this.history.length} 局）`, -(modalW - 64) / 2, logTitleY, wide ? 18 : 21, THEME.gold, {
        bold: true,
        align: 'left',
        maxWidth: 360,
      });

      if (this.history.length === 0) {
        label(
          modal,
          '暂无已结算对局，完成首局后将在此记录每局明细',
          0,
          logTitleY - (wide ? 110 : 160),
          wide ? 19 : 22,
          THEME.muted,
          { maxWidth: modalW - 96 },
        );
      } else {
        const maxRows = wide ? 5 : 6;
        const rowH = wide ? 48 : 62;
        const rowStep = wide ? 56 : 72;
        this.history.slice(0, maxRows).forEach((rec, i) => {
          const ry = logTitleY - (wide ? 44 : 56) - i * rowStep;
          const row = rect(modal, 0, ry, modalW - 64, rowH, THEME.panelSoft, 14, 230, THEME.borderSoft, 1.5, 160);
          const half = (modalW - 64) / 2;
          label(row, `第 ${rec.handNo} 局`, -half + 18, 0, wide ? 18 : 21, THEME.goldBright, {
            bold: true,
            align: 'left',
            maxWidth: 94,
          });
          label(row, `底池 ${rec.pot}`, -half + 114, 0, wide ? 17 : 20, THEME.muted, {
            align: 'left',
            maxWidth: 96,
          });
          const winText = `赢家：${rec.winnerNames.join(' / ')}`;
          label(row, winText, -half + 210, 0, wide ? 18 : 20, THEME.text, {
            align: 'left',
            maxWidth: 228,
          });
          const deltaStr = rec.myDelta > 0 ? `+${rec.myDelta}` : String(rec.myDelta);
          const deltaColor = rec.myDelta > 0 ? THEME.goldBright : rec.myDelta < 0 ? THEME.coral : THEME.muted;
          label(row, deltaStr, half - 18, 0, wide ? 21 : 24, deltaColor, {
            bold: true,
            align: 'right',
            maxWidth: 90,
          });
        });
      }

      modal.setScale(0.92, 0.92, 1);
      tween(modal).to(0.18, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
    }

    // Settings + Rules modal (with mid-game Leave Room confirmation)
    if (this.menu === 'settings') {
      backdrop(this.menuLayer, 145, () => this.setMenu(''));
      const modalW = 560;
      const modalH = wide ? (this.showRules ? 548 : 368) : this.showRules ? 690 : 460;
      const modal = panel(this.menuLayer, 0, wide ? 12 : 80, modalW, modalH, {
        fill: THEME.panel,
        alpha: 252,
        radius: 26,
        border: THEME.goldDim,
        borderAlpha: 215,
      });

      const topY = modalH / 2;
      label(modal, '牌桌设置', 0, topY - (wide ? 38 : 46), wide ? 28 : 34, THEME.goldBright, { bold: true });

      const closeBtn = node(modal, 232, topY - (wide ? 38 : 46), 48, 48, 'btn:closeSettings');
      circle(closeBtn, 0, 0, wide ? 19 : 22, THEME.panelSoft, 240, THEME.border, 1.5);
      drawIcon(closeBtn, 'close', 0, 0, wide ? 17 : 20, THEME.muted);
      onTap(closeBtn, () => this.setMenu(''));

      const btnH = wide ? 56 : 74;
      const rowGap = wide ? 68 : 90;

      button(modal, {
        name: 'sound',
        text: sfx.enabled ? '音效：已开启' : '音效：已静音',
        icon: sfx.enabled ? 'soundOn' : 'soundOff',
        x: 0,
        y: topY - (wide ? 104 : 134),
        width: 472,
        height: btnH,
        radius: 15,
        size: wide ? 22 : 28,
        fill: sfx.enabled ? THEME.secondary : THEME.panelSoft,
        border: sfx.enabled ? THEME.gold : THEME.border,
        onClick: () => {
          sfx.toggle();
          this.render();
        },
      });

      button(modal, {
        name: 'rulesToggle',
        text: this.showRules ? '收起牌型规则' : '查看牌型规则',
        icon: 'book',
        x: 0,
        y: topY - (wide ? 104 + rowGap : 226),
        width: 472,
        height: btnH,
        radius: 15,
        size: wide ? 21 : 26,
        fill: THEME.panelSoft,
        border: THEME.border,
        onClick: () => {
          this.showRules = !this.showRules;
          this.render();
        },
      });

      let nextY = topY - (wide ? 104 + rowGap * 2 : 322);
      if (this.showRules) {
        const boxH = wide ? 172 : 212;
        const boxY = topY - (wide ? 298 : 380);
        const rulesBox = rect(modal, 0, boxY, 472, boxH, THEME.bgDeep, 16, 225, THEME.border, 1.5, 160);
        const lines = this.ruleLines();
        lines.forEach((line, idx) => {
          label(
            rulesBox,
            line.text,
            -214,
            (wide ? 58 : 72) - idx * (wide ? 29 : 36),
            wide ? 17 : 20,
            line.highlight ? THEME.gold : THEME.text,
            { align: 'left', maxWidth: 428 },
          );
        });
        nextY = wide ? topY - 424 : topY - 548;
      }

      button(modal, {
        name: 'end',
        text: '提前结束牌局（房主）',
        x: 0,
        y: nextY,
        width: 472,
        height: btnH,
        radius: 15,
        size: wide ? 21 : 26,
        fill: THEME.amber,
        border: THEME.goldDim,
        enabled: me?.seat === this.state.hostSeat,
        onClick: () => {
          this.actions.send('end');
          this.toast(this.state.phase === 'WAITING' ? '牌局结束' : '本局结束后进入总结算');
          this.setMenu('');
        },
      });

      const inActivePlay = this.state.phase !== 'WAITING' && this.state.phase !== 'ENDED';
      button(modal, {
        name: 'leave',
        text: this.leaveConfirm ? '确认离开房间（再次点击）' : '离开房间',
        x: 0,
        y: nextY - rowGap,
        width: 472,
        height: btnH,
        radius: 15,
        size: wide ? 21 : 26,
        fill: this.leaveConfirm ? THEME.primary : THEME.danger,
        border: this.leaveConfirm ? THEME.coral : '#9e4347',
        onClick: () => {
          if (inActivePlay && !this.leaveConfirm) {
            this.leaveConfirm = true;
            this.render();
            return;
          }
          this.actions.leave();
        },
      });

      modal.setScale(0.92, 0.92, 1);
      tween(modal).to(0.18, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
    }
  }

  protected renderGameMenu(wide: boolean, me: any) {
    if (this.menu === 'compare') {
      const banner = panel(this.menuLayer, 0, wide ? -214 : -442, wide ? 500 : 540, wide ? 54 : 68, {
        fill: '#471719',
        alpha: 248,
        radius: 28,
        border: THEME.coral,
        borderAlpha: 235,
      });
      label(banner, '请点击高亮对手发起比牌', wide ? -56 : -62, 0, wide ? 20 : 24, THEME.goldBright, { bold: true });
      button(banner, {
        name: 'cancelCompare',
        text: '取消',
        hotkey: 'Esc',
        x: wide ? 182 : 196,
        y: 0,
        width: wide ? 104 : 108,
        height: wide ? 38 : 46,
        radius: 14,
        size: wide ? 18 : 22,
        fill: THEME.panelSoft,
        border: THEME.border,
        onClick: () => this.setMenu(''),
      });
    }

    if (this.menu === 'raise' && me) {
      backdrop(this.menuLayer, 75, () => this.setMenu(''));
      const levels = LEVELS.filter((l) => l > this.state.level);
      const mult = me.looked ? 2 : 1;
      const itemW = wide ? 140 : 144;
      const itemStep = wide ? 154 : 156;
      const trayW = Math.max(220, levels.length * itemStep + 36);
      const tray = panel(this.menuLayer, 0, wide ? -210 : -446, trayW, wide ? 92 : 118, {
        fill: THEME.panel,
        alpha: 248,
        radius: wide ? 20 : 24,
        border: THEME.gold,
        borderAlpha: 210,
      });
      levels.forEach((l, i) => {
        const bx = -((levels.length - 1) * itemStep) / 2 + i * itemStep;
        button(tray, {
          name: `level${l}`,
          text: `${l * mult} 分`,
          subtext: `档位 ${l}`,
          hotkey: String(i + 1),
          x: bx,
          y: 0,
          width: itemW,
          height: wide ? 64 : 84,
          radius: 14,
          size: wide ? 22 : 28,
          subSize: wide ? 15 : 18,
          fill: THEME.primary,
          border: THEME.goldBright,
          onClick: () => this.play('raise', { level: l }),
        });
      });
      tray.setScale(0.92, 0.92, 1);
      tween(tray).to(0.16, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
    }
  }

  protected ruleLines(): { text: string; highlight?: boolean }[] {
    return [
      { text: '牌型大小：豹子 > 同花顺 > 金花 > 顺子 > 对子 > 单张' },
      { text: '顺子规则：QKA 最大，A23 最小（KA2 不是顺子）' },
      { text: '下注费用：看牌后跟注/加注/比牌均为闷牌的 2 倍' },
      { text: '比牌规则：第 2 轮起可比牌，牌力相同主动方输' },
      {
        text: this.state.rule235 ? '本房已开启 235：杂色 235 专克豹子' : '本房未开启 235 特殊规则',
        highlight: Boolean(this.state.rule235),
      },
    ];
  }

  /** Floating seat callout bubble so every player's move (call/raise/look/fold) is unmistakable. */
  protected showActionBubble(seat: number, text: string, tone: BubbleTone) {
    const wide = this.isWide();
    const { x, y, side } = this.slot(seat);
    const bx =
      side === 'left'
        ? x + (wide ? 96 : 104)
        : side === 'right'
          ? x - (wide ? 96 : 104)
          : side === 'top'
            ? x + (wide ? 104 : 114)
            : x;
    const by = side === 'self' ? y + (wide ? 62 : 76) : y + (wide ? 36 : 44);

    const palette: Record<BubbleTone, { fill: string; border: string; text: string }> = {
      call: { fill: '#124a37', border: '#4cc793', text: THEME.text },
      raise: { fill: '#7c2019', border: THEME.goldBright, text: THEME.goldBright },
      gold: { fill: '#4a310c', border: THEME.gold, text: THEME.goldBright },
      muted: { fill: '#232c29', border: THEME.border, text: THEME.muted },
    };
    const style = palette[tone];
    const pill = badge(this.fx, text, bx, by, {
      fill: style.fill,
      textFill: style.text,
      border: style.border,
      size: wide ? 17 : 20,
      width: Math.max(wide ? 78 : 92, text.length * (wide ? 16 : 19) + 32),
      height: wide ? 30 : 36,
      alpha: 245,
    });

    pill.setScale(0.55, 0.55, 1);
    const op = setOpacity(pill, 255);
    tween(pill)
      .to(0.2, { scale: new Vec3(1.06, 1.06, 1) }, { easing: 'backOut' })
      .to(0.1, { scale: new Vec3(1, 1, 1) })
      .delay(1.0)
      .by(0.35, { position: new Vec3(0, 20, 0) }, { easing: 'quadOut' })
      .call(() => pill.destroy())
      .start();
    tween(op).delay(1.3).to(0.35, { opacity: 0 }).start();
  }

  /** Lightweight celebratory golden diamond sparkle burst. */
  protected burstSparkles(cx: number, cy: number, count: number, hex: string) {
    const wide = this.isWide();
    const radius = wide ? 120 : 155;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.25;
      const dist = radius * (0.65 + Math.random() * 0.5);
      const star = node(this.fx, cx, cy, 16, 16);
      const g = star.addComponent(Graphics);
      const s = 5 + Math.random() * 4;
      g.fillColor = color(hex);
      g.moveTo(0, s);
      g.lineTo(s * 0.65, 0);
      g.lineTo(0, -s);
      g.lineTo(-s * 0.65, 0);
      g.close();
      g.fill();
      const op = setOpacity(star, 255);
      const dur = 0.45 + Math.random() * 0.25;
      tween(star)
        .parallel(
          tween(star).to(dur, { position: new Vec3(cx + Math.cos(angle) * dist, cy + Math.sin(angle) * dist, 0) }, { easing: 'cubicOut' }),
          tween(star).by(dur, { angle: 160 }),
          tween(star).to(dur, { scale: new Vec3(0.35, 0.35, 1) }),
        )
        .call(() => star.destroy())
        .start();
      tween(op).delay(dur * 0.45).to(dur * 0.55, { opacity: 0 }).start();
    }
  }

  private animate(previous: any, state: any) {
    const wide = this.isWide();
    const pot = this.potPos();
    const hy = this.handY();
    const mine = this.me()?.seat;
    const before = (seat: number) => previous.players[String(seat)];

    if (state.handNo > previous.handNo) {
      const active = this.players().filter((p) => p.status !== 'spectating');
      const perPlayer = this.cardsPerPlayer();
      let order = 0;
      const spacing = wide ? 102 : 138;
      for (let round = 0; round < perPlayer; round++) {
        for (const player of active) {
          const { x, y, side } = this.slot(player.seat);
          const offset = round - (perPlayer - 1) / 2;
          const to: [number, number] =
            player.seat === mine
              ? [offset * spacing, hy]
              : [x + (side === 'right' ? -76 : 76) + offset * 10, y];
          fly(
            this.fx,
            (p) => card(p, 0, 0, player.seat === mine ? (wide ? 54 : 64) : wide ? 30 : 36),
            pot,
            to,
            DEAL_STEP * 1.8,
            order++ * DEAL_STEP,
            () => sfx.play('deal'),
            player.seat === mine ? 0 : 180,
          );
        }
      }
      return;
    }

    this.animateAction(previous, state);
  }

  protected animateAction(previous: any, state: any) {
    const wide = this.isWide();
    const pot = this.potPos();
    const mine = this.me()?.seat;
    const before = (seat: number) => previous.players[String(seat)];
    let anyBet = false;
    let isRaise = state.level > previous.level;

    for (const player of this.players()) {
      const prev = before(player.seat);
      if (!prev) continue;

      // Fold callout bubble
      if (player.status === 'folded' && prev.status === 'active') {
        this.showActionBubble(player.seat, '弃牌', 'muted');
        if (player.seat !== mine) sfx.play('fold');
      }

      // Look callout bubble
      if (player.looked && !prev.looked && player.status === 'active' && player.seat !== mine) {
        this.showActionBubble(player.seat, '已看牌', 'gold');
      }

      // Bet / Call / Raise / Compare chip flight + action callout bubble
      const added = player.bet - (prev.bet ?? 0);
      if (added > 0) {
        anyBet = true;
        if (state.phase !== 'DEALING') {
          if (isRaise) {
            this.showActionBubble(player.seat, `加注 +${added}`, 'raise');
          } else if (state.phase === 'COMPARING') {
            this.showActionBubble(player.seat, `比牌 +${added}`, 'gold');
          } else {
            this.showActionBubble(player.seat, `跟注 +${added}`, 'call');
          }
        }
        const count = Math.min(4, Math.max(1, Math.ceil(added / 4)));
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
      }
    }

    if (anyBet) {
      sfx.play(isRaise ? 'raise' : 'chip');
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

  private showDuel({ seat, targetSeat, winnerSeat }: Duel) {
    const wide = this.isWide();
    const cards = this.duelCards;
    this.duelCards = [];
    this.overlay.destroyAllChildren();

    const dim = backdrop(this.overlay, 185);
    const dimOp = setOpacity(dim, 0);
    tween(dimOp).to(0.18, { opacity: 255 }).start();

    const arena = panel(this.overlay, 0, wide ? 14 : 90, wide ? 780 : 712, wide ? 410 : 470, {
      fill: '#081b15',
      alpha: 248,
      radius: 28,
      border: THEME.gold,
      borderAlpha: 220,
    });

    const slash = node(arena, 0, 0).addComponent(Graphics);
    slash.strokeColor = color(THEME.gold, 50);
    slash.lineWidth = 3;
    slash.moveTo(0, wide ? 165 : 195);
    slash.lineTo(0, wide ? -165 : -195);
    slash.stroke();

    label(arena, '比牌对决', 0, wide ? 170 : 198, wide ? 24 : 28, THEME.goldBright, { bold: true });

    const players = this.players();
    [seat, targetSeat].forEach((s, side) => {
      const targetX = side === 0 ? (wide ? -215 : -194) : wide ? 215 : 194;
      const column = node(arena, side === 0 ? -560 : 560, -10);
      const player = players.find((p) => p.seat === s);
      const isWinner = s === winnerSeat;

      if (player) {
        const avY = wide ? 96 : 114;
        const avR = wide ? 40 : 46;
        ring(column, 0, avY, avR + 6, side === 0 ? THEME.gold : THEME.coral, 3.5, 220);
        avatar(column, player.avatar, 0, avY, avR);
        label(column, player.nickname, 0, wide ? 32 : 40, wide ? 22 : 26, THEME.text, {
          bold: true,
          maxWidth: 230,
        });
        label(column, side === 0 ? '发起比牌' : '应战', 0, wide ? 6 : 10, wide ? 16 : 18, THEME.muted);
      }

      const held = cards.find((h) => h.seat === s)?.cards;
      const cardY = wide ? -74 : -86;
      const cw = wide ? 64 : 70;
      [0, 1, 2].forEach((i) => card(column, (i - 1) * (wide ? 70 : 76), cardY, cw, held?.[i], (1 - i) * 4));
      if (held && held.length === 3) {
        const info = handRankInfo(held, this.state?.rule235);
        badge(column, info.text, 0, wide ? -134 : -156, {
          fill: THEME.panelSoft,
          textFill: THEME.goldBright,
          border: THEME.goldDim,
          size: wide ? 17 : 19,
          height: wide ? 26 : 30,
        });
      }

      tween(column)
        .to(0.32, { position: new Vec3(targetX, -10, 0) }, { easing: 'backOut' })
        .delay(0.75)
        .call(() => {
          if (!column.isValid) return;
          if (isWinner) {
            ring(column, 0, wide ? 96 : 114, wide ? 52 : 60, THEME.goldBright, 5.5, 255);
            const winBadge = badge(column, '胜利', 0, wide ? -170 : -198, {
              fill: THEME.primary,
              textFill: THEME.goldBright,
              border: THEME.goldBright,
              size: wide ? 22 : 26,
              width: wide ? 114 : 126,
              height: wide ? 38 : 44,
            });
            winBadge.setScale(0.5, 0.5, 1);
            tween(winBadge).to(0.22, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
            tween(column).to(0.22, { scale: new Vec3(1.07, 1.07, 1) }, { easing: 'backOut' }).start();
          } else {
            rect(column, 0, -10, wide ? 260 : 266, wide ? 310 : 354, '#000000', 18, 150);
            badge(column, '惜败', 0, wide ? -170 : -198, {
              fill: '#2c1718',
              textFill: THEME.coral,
              border: THEME.coral,
              size: wide ? 21 : 24,
              width: wide ? 104 : 112,
              height: wide ? 34 : 40,
            });
            tween(column)
              .by(0.05, { position: new Vec3(-10, 0, 0) })
              .by(0.05, { position: new Vec3(20, 0, 0) })
              .by(0.05, { position: new Vec3(-10, 0, 0) })
              .start();
          }
        })
        .start();
    });

    const vs = circle(arena, 0, 26, wide ? 38 : 44, THEME.primary, 255, THEME.goldBright, 4);
    label(vs, 'VS', 0, 0, wide ? 30 : 36, THEME.goldBright, { bold: true });
    vs.setScale(2.4, 2.4, 1);
    tween(vs).to(0.24, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();

    sfx.play('compare');
    tween(arena)
      .delay(2.35)
      .call(() => this.overlay.destroyAllChildren())
      .start();
  }

  protected showWin({ winners, deltas }: SettleMessage) {
    const wide = this.isWide();
    const pot = this.potPos();
    const mySeat = this.me()?.seat;

    for (const seat of winners) {
      const dest = this.position(seat);
      const count = seat === mySeat ? 8 : 6;
      for (let i = 0; i < count; i++) {
        fly(
          this.fx,
          (p) => chip(p, 0, 0, wide ? 14 : 17, i % 2 === 0 ? THEME.gold : THEME.goldBright),
          [pot[0] + (i - count / 2) * 12, pot[1] + 6],
          dest,
          0.52,
          i * 0.06,
        );
      }
    }

    if (mySeat !== undefined && winners.includes(mySeat)) {
      const myDelta = deltas.find((d) => d.seat === mySeat)?.delta ?? 0;
      this.burstSparkles(pot[0], pot[1] + 8, 16, THEME.goldBright);
      const ribbonY = wide ? 124 : 292;
      const ribbon = panel(this.fx, 0, ribbonY, wide ? 286 : 330, wide ? 56 : 66, {
        fill: '#5c2118',
        alpha: 248,
        radius: 32,
        border: THEME.goldBright,
        borderAlpha: 245,
      });
      label(ribbon, `赢得本局  +${myDelta}`, 0, 0, wide ? 25 : 30, THEME.goldBright, { bold: true });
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

  private showEmoji(seat: number, emoji: string) {
    const wide = this.isWide();
    const { x, y, side } = this.slot(seat);
    const dx = wide ? 56 : 68;
    const bx = side === 'right' ? x - dx : x + dx;
    const by = y + (wide ? 44 : 54);
    const bubble = circle(this.fx, bx, by, wide ? 32 : 40, '#fdfaf0', 250, THEME.gold, 3);
    label(bubble, emoji, 0, -2, wide ? 36 : 46);
    bubble.setScale(0.2, 0.2, 1);
    const op = setOpacity(bubble, 255);
    tween(bubble)
      .to(0.24, { scale: new Vec3(1.08, 1.08, 1) }, { easing: 'backOut' })
      .to(0.12, { scale: new Vec3(1, 1, 1) })
      .delay(1.2)
      .by(0.35, { position: new Vec3(0, 24, 0) }, { easing: 'quadOut' })
      .call(() => bubble.destroy())
      .start();
    tween(op).delay(1.56).to(0.35, { opacity: 0 }).start();
  }
}
