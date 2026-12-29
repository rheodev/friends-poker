import { Graphics, isValid, Label, Node, Tween, tween, UITransform, Vec3 } from 'cc';
import type { EventTouch } from 'cc';
import { MAX_SEATS, zjhLevels, type Card, type ErrorCode, type PublicPlayer, type SettleMessage } from '../shared/protocol';
import { getOrientationPreference, getViewport, ORIENTATION_LABELS } from '../widgets/layout';
import { quality } from '../widgets/quality';
import qrcode from 'qrcode-generator';
import { avatar, card, chip, chipColor, chipStack, drawExpression, drawGift, drawPokerTable, EXPRESSIONS, fly,
  GIFTS, handRankInfo, type HandTier, releaseEffect, setTableTheme, tableTheme, TABLE_THEMES,
  takeEffect } from '../widgets/pieces';
import { sfx } from '../widgets/sound';
import {
  animations,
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
  reducedMotion,
  ring,
  section,
  setOpacity,
  THEME,
  toggleAnimations,
  type ButtonOptions,
} from '../widgets/ui';

const QUICK_CHAT = ['大家好！', '好牌！', '让我想想', '轮到你啦', '高手啊！', '再来一局'];
const ERRORS: Partial<Record<ErrorCode, string>> = {
  NOT_HOST: '只有房主可以操作',
  NOT_READY: '还有玩家未准备',
  NOT_YOUR_TURN: '还没轮到你',
  INVALID_LEVEL: '不能加到这一档',
  INVALID_AMOUNT: '下注金额无效',
  INVALID_TARGET: '不能和他比牌',
  INVALID_PLAY: '出牌不符合规则',
  MUST_PLAY: '有牌必出，不能跳过',
  INVALID_BID: '叫分无效',
  INVALID_DOUBLE: '加倍无效，请在限时内选择一次',
  INVALID_ACTION: '当前不能执行此操作',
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
  toggleOrientation(): void;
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

export interface DockStatus {
  text: string;
  fill: string;
  x?: number;
  y?: number;
  size?: number;
  bold?: boolean;
  countdown?: boolean;
  maxWidth?: number;
}

export interface SeatCards {
  shown?: Card[];
  open?: number[];
  backs?: boolean;
  /** Cards left, printed on the backs in the climbing games. */
  count?: number;
  looked?: boolean;
  /** Community cards that complete a shown hand. */
  board?: number[];
  board2?: number[];
}

export type BubbleTone = 'call' | 'raise' | 'gold' | 'muted';

export class TableView {
  protected readonly bg: Node;
  protected readonly stage: Node;
  private readonly top: Node;
  protected readonly center: Node;
  private readonly seats: Node;
  private readonly bar: Node;
  protected readonly hand: Node;
  protected readonly fx: Node;
  protected readonly menuLayer: Node;
  protected readonly overlay: Node;
  protected readonly toasts: Node;

  protected state: any = null;
  protected cards: Card[] | null = null;
  protected settle: (SettleMessage & { handNo: number }) | null = null;
  private duelCards: { seat: number; cards: Card[] }[] = [];
  protected menu: '' | 'invite' | 'raise' | 'compare' | 'emoji' | 'settings' | 'history' | 'seat' = '';
  protected showRules = false;
  protected leaveConfirm = false;
  protected foldConfirmUntil = 0;
  private topBetConfirmUntil = 0;
  protected emojiCooldownUntil = 0;
  private giftCooldownUntil = 0;
  protected settleEndsAt = 0;
  protected history: HandRecord[] = [];
  private readonly shownStacks = new Map<number, number>();
  private clockOffset = -Infinity;

  private lastTickSecond = -1;
  /** Live texts and the countdown ring, updated each frame without redrawing their part. */
  private readonly tickers = new Map<string, (now: number) => void>();
  protected potNode: Node | null = null;
  protected drawnHand = '';
  private peekIndex: number | null = null;
  private peekLift = 0;
  private shownMenu = '';
  private menuOpening = false;
  private seatMenu: { seat: number; confirm: '' | 'transferHost' | 'kick' } | null = null;

  private offline = false;
  /** The last submitted action, locked until the server answers with a changed state. */
  private pending: { key: string; until: number } | null = null;

  constructor(
    protected readonly root: Node,
    protected readonly actions: TableActions,
  ) {
    this.bg = node(root, 0, 0, 0, 0, 'layer-bg');
    drawPokerTable(this.bg);
    this.stage = node(root, 0, 0, 0, 0, 'layer-stage');
    this.top = node(this.stage, 0, 0, 0, 0, 'top');
    this.center = node(this.stage, 0, 0, 0, 0, 'center');
    this.seats = node(this.stage, 0, 0, 0, 0, 'seats');
    this.bar = node(this.stage, 0, 0, 0, 0, 'bar');
    this.hand = node(root, 0, 0, 0, 0, 'layer-hand');
    this.fx = node(root, 0, 0, 0, 0, 'layer-fx');
    this.menuLayer = node(root, 0, 0, 0, 0, 'layer-menu');
    this.overlay = node(root, 0, 0, 0, 0, 'layer-overlay');
    this.toasts = node(root, 0, 0, 0, 0, 'layer-toasts');
  }

  /** Rebuilds table geometry cleanly when resizing between PC landscape and H5 portrait. */
  relayout() {
    this.drawTable();
    this.refresh();
  }

  private drawTable() {
    this.bg.destroyAllChildren();
    drawPokerTable(this.bg);
  }

  /** Drops running effects and shows the latest state, e.g. after returning from the background. */
  refresh() {
    this.clearEffects();
    this.drawnHand = '';
    this.render();
  }

  private clearEffects() {
    // Deals and sounds still waiting for their turn are tweens on the layer itself.
    Tween.stopAllByTarget(this.fx);
    this.fx.destroyAllChildren();
    this.overlay.destroyAllChildren();
  }

  /** Keeps the table readable but refuses actions until `resync`. */
  setOffline() {
    this.offline = true;
    if (this.menu === 'raise' || this.menu === 'compare' || this.menu === 'seat') {
      this.menu = '';
      this.seatMenu = null;
    }
    this.render();
  }

  /** After (re)joining, show the latest state without replaying animations. */
  resync() {
    this.peekIndex = null;
    this.offline = false;
    this.pending = null;
    this.state = null;
    this.cards = null;
    this.settle = null;
    this.drawnHand = '';
    this.shownStacks.clear();
    this.menu = '';
    this.seatMenu = null;
    this.giftCooldownUntil = 0;
    this.showRules = false;
    this.leaveConfirm = false;
    this.foldConfirmUntil = 0;
    this.settleEndsAt = 0;
    this.clockOffset = -Infinity;
    this.lastTickSecond = -1;
    this.clearEffects();
    this.menuLayer.destroyAllChildren();
  }

  setState(state: any) {
    const previous = this.state;
    this.state = state;
    if (!previous || previous.serverTime !== state.serverTime) {
      // A delayed update only makes the server clock look late, so the largest sample is the best.
      this.clockOffset = Math.max(this.clockOffset, state.serverTime - Date.now());
    }
    if (previous && previous.handNo !== state.handNo) {
      this.onHandChanged(state.handNo);
    }
    if (state.phase !== 'SETTLING') {
      this.settleEndsAt = 0;
    } else if (state.deadline) {
      this.settleEndsAt = state.deadline - this.clockOffset;
    } else if (previous?.phase !== 'SETTLING') {
      this.settleEndsAt = Date.now() + 8000;
    }
    if (this.topBetConfirmUntil) {
      const me = this.me();
      if (!me || previous?.players[String(me.seat)]?.looked !== me.looked || state.phase !== 'BETTING') {
        this.topBetConfirmUntil = 0;
      }
    }
    if (!previous || previous.turnSeq !== state.turnSeq || previous.handNo !== state.handNo) {
      this.topBetConfirmUntil = 0;
      if (this.menu === 'raise' || this.menu === 'compare') this.menu = '';
      this.foldConfirmUntil = 0;
      this.lastTickSecond = -1;
    }
    if (this.pending && this.pending.key !== this.actionKey()) this.pending = null;
    this.onStateChanged(previous, state);
    this.render();
    if (previous) this.animate(previous, state);
  }

  protected onHandChanged(_handNo: number) {
    this.peekIndex = null;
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
      case 'settle': {
        // A live settlement arrives just before its state; one resent after rejoining comes later.
        const live = this.state && this.state.phase !== 'SETTLING';
        this.settle = { ...payload, handNo: this.state?.handNo };
        this.recordHand(payload);
        if (live && !payload.saveFailed) this.showWin(payload);
        break;
      }
      case 'emoji':
        this.showExpression(payload.seat, payload.id);
        return;
      case 'chat':
        if (QUICK_CHAT[payload.id]) {
          this.showChatBubble(payload.seat, QUICK_CHAT[payload.id]);
          this.toast(`${this.playerName(payload.seat)}：${QUICK_CHAT[payload.id]}`);
        }
        return;
      case 'gift': {
        const gift = GIFTS[payload.id];
        if (gift) {
          this.showGift(payload.seat, payload.targetSeat, payload.id);
          this.toast(gift.toast(this.playerName(payload.seat), this.playerName(payload.targetSeat)));
        }
        return;
      }
      case 'error': {
        this.pending = null;
        const text = ERRORS[payload.code as ErrorCode];
        if (text) this.toast(text);
        break;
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

    const { phase, handNo, hostSeat } = this.state;

    if (phase === 'WAITING' && handNo === 0 && (code === 'Space' || key === 'Enter')) {
      const host = me.seat === hostSeat;
      if (host) {
        const others = this.players().filter((p) => p.online && p.seat !== me.seat);
        if (others.length >= this.minPlayers() - 1 && others.every((p) => p.ready)) {
          sfx.unlock();
          sfx.play('tap');
          this.submit('start');
          return true;
        }
      } else {
        sfx.unlock();
        sfx.play('tap');
        this.submit('ready', { value: !me.ready });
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
    if (this.menu === 'raise' && ['1', '2', '3', '4', '5'].includes(key)) {
      const levels = zjhLevels(this.state.maxLevel).filter((l) => l > level);
      const chosen = levels[Number(key) - 1];
      if (chosen !== undefined) {
        sfx.unlock();
        sfx.play('tap');
        this.requestLevel(chosen);
        return true;
      }
    }

    const myTurn = phase === 'BETTING' && turnSeat === me.seat;
    const lower = key.toLowerCase();
    if ((lower === 'l' || lower === 'k') && phase === 'BETTING' && me.status === 'active' && !me.looked) {
      this.look();
      return true;
    }
    if ((code === 'Space' || lower === 'c') && myTurn) {
      sfx.unlock();
      sfx.play('tap');
      this.play('call');
      return true;
    }
    if (lower === 'r' && myTurn && level < this.state.maxLevel) {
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
    if (document.hidden) return;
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
    if (reducedMotion()) {
      tween(box).delay(1.9).call(() => box.destroy()).start();
      return;
    }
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

  /** Updates live countdowns and lets confirmations, cooldowns and unanswered actions expire. */
  tick() {
    const now = Date.now();

    if (this.pending && now >= this.pending.until) {
      this.pending = null;
      this.render();
    }

    // Expire fold confirmation guard cleanly
    if (this.topBetConfirmUntil && now >= this.topBetConfirmUntil) {
      this.topBetConfirmUntil = 0;
      this.render();
    }
    if (this.foldConfirmUntil > 0 && now >= this.foldConfirmUntil) {
      this.foldConfirmUntil = 0;
      this.render();
    }

    if (this.emojiCooldownUntil > 0 && now >= this.emojiCooldownUntil) {
      this.emojiCooldownUntil = 0;
      this.render();
    }
    if (this.giftCooldownUntil > 0 && now >= this.giftCooldownUntil) {
      this.giftCooldownUntil = 0;
      this.render();
    }
    if (this.state) for (const update of this.tickers.values()) update(now);
  }

  private turnLeft(now: number) {
    return Math.max(0, this.state.deadline - (now + this.clockOffset));
  }

  protected settleText() {
    const { handNo, totalHands } = this.state;
    if (handNo >= totalHands) return '本局结算 · 即将进入总结算';
    const left = Math.ceil((this.settleEndsAt - Date.now()) / 1000);
    return left > 0 ? `本局结算 · ${left}s 后开始下一局` : '准备发下一局…';
  }

  /** Draws one independent part of the table; `ticker` keeps its live text current. */
  protected part(
    parent: Node,
    name: string,
    key: unknown,
    draw: (layer: Node) => ((now: number) => void) | void,
  ) {
    return section(parent, name, key, (layer) => {
      this.tickers.delete(name);
      const ticker = draw(layer);
      if (ticker) this.tickers.set(name, ticker);
    });
  }

  private actionKey() {
    const { phase, handNo, turnSeq, hostSeat } = this.state;
    const me = this.me();
    return JSON.stringify([
      phase, handNo, turnSeq, hostSeat, me?.ready, me?.looked, me?.acted, me?.bid, me?.double, Boolean(me?.open?.length),
    ]);
  }

  protected get blocked() {
    return this.offline || !this.state || this.pending !== null;
  }

  /** Sends a game action once; repeats are ignored until the server answers. */
  protected submit(type: string, payload: object = {}) {
    if (this.blocked) return;
    this.pending = { key: this.actionKey(), until: Date.now() + 3000 };
    this.actions.send(type, payload);
    this.render();
  }

  protected isWide(): boolean {
    return getViewport().landscape;
  }

  protected potPos(): [number, number] {
    return this.isWide() ? [0, 50] : [0, 192];
  }

  protected handY(): number {
    return this.isWide() ? -168 : -246 - getViewport().edge;
  }

  protected cardsPerPlayer(): number {
    return 3;
  }

  protected minPlayers(): number {
    return 2;
  }

  protected maxSeats(): number {
    return MAX_SEATS;
  }

  protected showPot(): boolean {
    return true;
  }

  protected showDealerPuck(): boolean {
    return true;
  }

  protected isTurnPhase(): boolean {
    return this.state?.phase === 'BETTING';
  }

  protected dockWidth(wide: boolean): number {
    return wide ? 860 : 734;
  }

  protected emojiPos(wide: boolean): [number, number] {
    return [wide ? 464 : 306, wide ? -214 : -442 - getViewport().edge];
  }

  protected topGameTag(): string {
    return '';
  }

  protected extraSeatMarksKey(_player: PublicPlayer): unknown { return null; }

  protected drawExtraSeatMarks(_layer: Node, _player: PublicPlayer, _r: number, _wide: boolean) {}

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
    const { edge } = getViewport();
    const selfSlot = wide ? LANDSCAPE_SELF : { ...PORTRAIT_SELF, y: PORTRAIT_SELF.y - edge };
    const me = this.me();
    const mySeat = me?.seat ?? 0;
    if (seat === mySeat) return selfSlot;

    const opponents = this.players()
      .filter((p) => p.seat !== mySeat)
      .sort((a, b) => ((a.seat - mySeat + MAX_SEATS) % MAX_SEATS) - ((b.seat - mySeat + MAX_SEATS) % MAX_SEATS));
    const index = opponents.findIndex((p) => p.seat === seat);
    const count = Math.min(5, Math.max(1, opponents.length));
    const list = this.opponentSlots(count, wide);
    const slot = list[index] ?? list[0];
    // The portrait oval grows with the screen, so its seats spread around the same centre.
    return edge ? { ...slot, y: Math.round(155 + (slot.y - 155) * (1 + edge / 850)) } : slot;
  }

  protected position(seat: number): [number, number] {
    const s = this.slot(seat);
    return [s.x, s.y];
  }

  protected setMenu(menu: TableView['menu']) {
    this.topBetConfirmUntil = 0;
    this.menu = this.menu === menu ? '' : menu;
    if (this.menu !== 'settings') {
      this.showRules = false;
      this.leaveConfirm = false;
    }
    if (this.menu !== 'seat') this.seatMenu = null;
    this.render();
  }

  private openSeatMenu(seat: number) {
    const me = this.me();
    if (!me || seat === me.seat || this.menu === 'compare') return;
    if (!this.players().some((p) => p.seat === seat)) return;
    if (this.menu === 'seat' && this.seatMenu?.seat === seat) {
      this.setMenu('');
      return;
    }
    this.seatMenu = { seat, confirm: '' };
    if (this.menu === 'seat') this.render();
    else this.setMenu('seat');
  }

  private requestLevel(level: number) {
    const me = this.me();
    if (!me || this.menu !== 'raise' || this.state.phase !== 'BETTING' || this.state.turnSeat !== me.seat) return;
    if (level === this.state.maxLevel && Date.now() >= this.topBetConfirmUntil) {
      this.topBetConfirmUntil = Date.now() + 3200;
      this.toast(`最高档 ${level * (me.looked ? 2 : 1) * this.state.baseStake} 分，再点一次确认`);
      this.render();
      return;
    }
    this.topBetConfirmUntil = 0;
    this.play('raise', { level });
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
    if (this.history.length > 30) this.history.pop();
  }

  protected drawHistoryLog(_modal: Node, _top: number, _wide: boolean): boolean {
    return false;
  }

  protected beforeRender() {}

  protected render() {
    // Hidden pages run no frames, so replaced nodes would pile up; `refresh` draws on return.
    if (!this.state || document.hidden) return;
    this.beforeRender();
    this.renderTop();
    this.renderCenter();
    this.renderSeats();
    this.renderHand();
    this.renderBar();
    this.renderMenu();
    this.tick();
  }

  private renderTop() {
    const { code, handNo, totalHands, rule235 } = this.state;
    const key = [code, handNo, totalHands, rule235, this.menu === 'history', this.menu === 'settings'];
    this.part(this.top, 'hud', key, (layer) => this.drawTop(layer));
  }

  private drawTop(layer: Node) {
    const wide = this.isWide();
    const { code, handNo, totalHands, rule235 } = this.state;

    if (wide) {
      const bar = panel(layer, 0, 324, 1216, 56, {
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
      const topTag = this.topGameTag() || (rule235 ? '235 规则' : '');
      if (topTag) {
        badge(bar, topTag, -204, 0, {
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
        onClick: () => this.setMenu('invite'),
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
    const bar = panel(layer, 0, 616 + getViewport().edge, 718, 76, {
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
    const topTag = this.topGameTag() || (rule235 ? '235' : '');
    label(bar, progressText, -74, topTag ? 11 : 0, 23, THEME.text, { bold: true, maxWidth: 128 });
    if (topTag) {
      badge(bar, topTag, -74, -17, {
        fill: '#402a0d',
        textFill: THEME.gold,
        border: THEME.goldDim,
        size: 14,
        width: Math.max(64, topTag.length * 16 + 22),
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
      onClick: () => this.setMenu('invite'),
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
    const [potX, potY] = this.potPos();
    const { phase, handNo, pot, code, baseStake, turnSeconds, hostSeat } = this.state;
    const waiting = phase === 'WAITING';
    const players = this.players().filter((p) => p.online);
    const ready = players.filter((p) => p.ready || p.seat === hostSeat).length;
    const notice = waiting && [handNo > 0, code, baseStake, turnSeconds, players.length, ready];
    this.part(this.center, 'notice', notice, (layer) => {
      if (waiting) this.drawNotice(layer, players.length, ready);
    });
    this.potNode = this.part(this.center, 'pot', waiting || !this.showPot() ? null : pot, (layer) => {
      if (!waiting && this.showPot()) this.drawPot(layer);
    });
    this.potNode.setPosition(potX, potY + 6);
    this.renderCenterExtra(waiting, potX, potY, this.isWide());
  }

  private drawNotice(layer: Node, online: number, readyCount: number) {
    const wide = this.isWide();
    const [potX, potY] = this.potPos();
    const { handNo, code } = this.state;
    const minP = this.minPlayers();
    const maxP = this.maxSeats();
    if (handNo > 0) {
      const box = panel(layer, potX, potY, wide ? 400 : 440, wide ? 110 : 128, {
        fill: THEME.panel,
        alpha: 225,
        radius: 22,
        border: THEME.goldDim,
      });
      label(box, '对局暂停', 0, 20, wide ? 26 : 32, THEME.goldBright, { bold: true });
      label(box, `在线人数不足 ${minP} 人，等待玩家回到牌桌`, 0, -22, wide ? 19 : 22, THEME.muted, {
        maxWidth: wide ? 360 : 400,
      });
      return;
    }

    const box = panel(layer, potX, wide ? 38 : potY - 26, wide ? 390 : 360, wide ? 130 : 144, {
      fill: THEME.panel,
      alpha: 222,
      radius: 22,
      border: THEME.goldDim,
      borderAlpha: 165,
    });
    label(box, `房号  ${code}`, 0, wide ? 36 : 40, wide ? 27 : 30, THEME.goldBright, { bold: true });
    if (this.showPot()) {
      label(box, `每筹码 ${this.state.baseStake || 1} 分  ·  行动 ${this.state.turnSeconds || 20} 秒`, 0, wide ? -88 : -99, wide ? 19 : 22, THEME.text);
    } else {
      label(box, `底分 ${this.state.baseStake || 1} 分  ·  行动 ${this.state.turnSeconds || 20} 秒`, 0, wide ? -88 : -99, wide ? 19 : 22, THEME.text);
    }
    const rangeText = minP === maxP ? `${minP} 人开局` : `${minP}–${maxP} 人开局`;
    if (online < minP) {
      label(box, `等待好友加入（${rangeText}）`, 0, -4, wide ? 19 : 21, THEME.text, { maxWidth: 340 });
      label(box, '点击「邀请」分享二维码或链接', 0, wide ? -36 : -40, wide ? 17 : 19, THEME.muted, {
        maxWidth: 340,
      });
    } else {
      label(box, `已入座 ${online} 人 · 已准备 ${readyCount}/${online}`, 0, -4, wide ? 20 : 22, THEME.text, {
        bold: true,
        maxWidth: 340,
      });
      const allReady = readyCount === online;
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
  }

  /** Pot medallion, drawn around the origin so the whole layer can pulse. */
  private drawPot(layer: Node) {
    const wide = this.isWide();
    const { pot } = this.state;
    const potCard = panel(layer, 0, 0, 256, wide ? 78 : 94, {
      fill: '#06251b',
      alpha: 205,
      radius: wide ? 39 : 47,
      border: THEME.gold,
      borderAlpha: 125,
      highlight: false,
      shadow: true,
    });
    if (pot > 0) {
      const radius = wide ? 14 : 16;
      const g = potCard.getComponent(Graphics)!;
      g.fillColor = color('#02110c', 155);
      g.ellipse(-69, -radius, radius + 5, 6);
      g.fill();
      chipStack(potCard, -72, 0, pot, radius);
    }
    label(potCard, '底池', 22, wide ? 19 : 23, wide ? 17 : 20, THEME.muted, { bold: true });
    label(potCard, String(pot), 22, wide ? -10 : -12, wide ? 38 : 44, THEME.goldBright, {
      bold: true,
      maxWidth: 146,
    });
  }

  protected renderCenterExtra(waiting: boolean, potX: number, potY: number, wide: boolean) {
    const { phase, handNo, totalHands, round, level } = this.state;
    const settling = phase === 'SETTLING';
    const key = waiting ? null : [phase, round, level, handNo >= totalHands];
    this.part(this.center, 'status', key, (layer) => {
      if (waiting) return;
      let subText = `第 ${round}/${this.state.maxRound} 轮  ·  单注 ${level}`;
      let subBorder = THEME.border;
      let subColor = THEME.text;
      if (phase === 'COMPARING') {
        subText = '正在比牌对决…';
        subBorder = THEME.amber;
        subColor = THEME.goldBright;
      } else if (settling) {
        subText = this.settleText();
        subBorder = THEME.gold;
        subColor = THEME.goldBright;
      } else if (phase === 'DEALING') {
        subText = '正在发牌…';
      }
      const pill = badge(layer, subText, potX, potY - (wide ? 58 : 74), {
        fill: THEME.panel,
        textFill: subColor,
        border: subBorder,
        size: wide ? 18 : 21,
        width: Math.max(wide ? 230 : 270, subText.length * (wide ? 17 : 20) + 46),
        height: wide ? 34 : 40,
        alpha: 225,
      });
      if (!settling) return;
      const text = pill.getComponentInChildren(Label)!;
      return () => { text.string = this.settleText(); };
    });
  }

  private renderSeats() {
    const players = this.players();
    const names = players.map((p) => `seat${p.seat}`);
    for (const child of [...this.seats.children]) if (!names.includes(child.name)) child.destroy();
    for (const player of players) this.renderSeat(player);
  }

  private renderSeat(player: any) {
    const wide = this.isWide();
    const me = this.me();
    const n = player.seat;
    const isMe = n === me?.seat;
    const { x, y, side } = this.slot(n);
    const { phase, dealerSeat, hostSeat, turnSeat } = this.state;
    const name = `seat${n}`;
    const seat = this.seats.children.find((c) => c.name === name && isValid(c, true)) ??
      node(this.seats, 0, 0, 150, 150, name);
    seat.setPosition(x, y);
    const dim = player.status !== 'active' && player.status !== 'allin' || !player.online;
    const isTurn = this.isTurnPhase() && turnSeat === n;
    const isWinner = Boolean(this.settle?.winners.includes(n));
    const isCompareTarget = this.menu === 'compare' && this.targets().includes(n);
    const canInteract = !isMe && Boolean(me) && this.menu !== 'compare';
    const isSeatSelected = this.menu === 'seat' && this.seatMenu?.seat === n;
    const r = wide ? (isMe ? 36 : 37) : isMe ? 42 : 44;
    // Each part redraws on its own, so a turn change leaves the face, cards and bets alone.
    const part = (id: string, key: unknown, draw: Parameters<TableView['part']>[3]) =>
      this.part(seat, `${id}${n}`, [isMe, key], draw);

    part('glow', [isWinner, isTurn, isSeatSelected], (layer) => {
      if (isWinner) ring(layer, 0, 0, r + 7, THEME.gold, 7, 255);
      if (isTurn) {
        ring(layer, 0, 0, r + 10, THEME.gold, 16, 38);
        ring(layer, 0, 0, r + 11, THEME.goldBright, 2.5, 135);
      }
      if (isSeatSelected) ring(layer, 0, 0, r + 6, THEME.goldBright, 3.5, 235);
    });

    part('face', [player.avatar, dim, canInteract], (layer) => {
      const visual = node(layer, 0, 0, r * 2, r * 2);
      avatar(visual, player.avatar, 0, 0, r);
      if (dim) circle(visual, 0, 0, r, '#000000', 155);
      if (canInteract) {
        const hit = node(layer, 0, 0, r * 2 + 16, r * 2 + 16, `btn:seat${n}`);
        onTap(hit, () => this.openSeatMenu(n), { face: visual });
      }
    });

    part('timer', isTurn, (layer) => {
      if (isTurn) return this.drawTimer(layer, r, isMe);
    });

    const status = this.seatStatusBadge(player, wide);
    const isDealer = this.showDealerPuck() && phase !== 'WAITING' && dealerSeat === n;
    const isHost = hostSeat === n;
    const ready = phase === 'WAITING' && player.ready;
    part('marks', [status, isDealer, isHost, ready, phase, this.extraSeatMarksKey(player)], (layer) => {
      if (status) badge(layer, status.text, 0, status.y ?? 0, status);
      if (isDealer) {
        const puck = circle(layer, -r + 2, r - 5, wide ? 14 : 17, THEME.primary, 255, THEME.goldBright, 2);
        label(puck, '庄', 0, 0, wide ? 16 : 19, THEME.text, { bold: true });
      }
      if (isHost) {
        const crownDot = circle(layer, -r + 2, -r + 7, wide ? 13 : 15, THEME.panel, 245, THEME.gold, 1.8);
        drawIcon(crownDot, 'crown', 0, 1, wide ? 15 : 18, THEME.gold);
      }
      if (ready) {
        badge(layer, '已准备', r + (wide ? 12 : 16), r - 5, {
          fill: '#165e40',
          textFill: '#c9ffe4',
          border: '#44c287',
          size: wide ? 14 : 17,
          width: wide ? 60 : 72,
          height: wide ? 24 : 28,
        });
      }
      this.drawExtraSeatMarks(layer, player, r, wide);
    });

    const score = this.seatScoreText(player, isMe);
    part('plate', [player.nickname, score, isTurn, canInteract], (layer) =>
      this.drawPlate(layer, player, score, isMe, isTurn, canInteract),
    );

    const bet = phase === 'WAITING' ? 0 : this.seatBetAmount(player);
    part('bet', [bet, side], (layer) => {
      if (!(bet > 0)) return;
      const [bx, by] = this.seatBetPos(side, wide);
      const pill = rect(
        layer,
        bx,
        by,
        wide ? 76 : 84,
        wide ? 28 : 32,
        THEME.bgDeep,
        14,
        225,
        THEME.goldDim,
        1.5,
        190,
      );
      chip(pill, wide ? -20 : -22, 0, wide ? 8.5 : 10, chipColor(bet));
      label(pill, String(bet), wide ? 9 : 10, 0, wide ? 18 : 21, THEME.goldBright, { bold: true, maxWidth: 44 });
    });

    const held = isMe ? {} : this.seatCards(player);
    part('cards', [held, side, y], (layer) => this.drawSeatCards(layer, held, side, y, wide));

    const delta = phase === 'WAITING' || this.settle?.saveFailed ? undefined : this.settle?.deltas.find((d) => d.seat === n)?.delta;
    part('delta', delta, (layer) => {
      if (delta === undefined) return;
      const text = delta > 0 ? `+${delta}` : String(delta);
      const tagY = wide ? 52 : isMe ? 62 : 66;
      const tag = rect(
        layer,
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
      if (!reducedMotion()) {
        tag.setPosition(0, tagY - 12);
        tween(tag).to(0.32, { position: new Vec3(0, tagY, 0) }, { easing: 'backOut' }).start();
      }
    });

    part('target', isCompareTarget, (layer) => {
      if (!isCompareTarget) return;
      const hit = node(layer, 0, 0, 150, 150, `btn:target${n}`);
      const reticle = ring(hit, 0, 0, r + 7, THEME.coral, wide ? 4 : 5, 255);
      ring(hit, 0, 0, r + 12, THEME.goldBright, 2, 180);
      badge(hit, '点击比牌', 0, r + (wide ? 20 : 24), {
        fill: THEME.primary,
        textFill: THEME.goldBright,
        border: THEME.goldBright,
        size: wide ? 15 : 18,
        width: wide ? 82 : 96,
        height: wide ? 24 : 28,
      });
      if (!reducedMotion() && !quality.low) tween(reticle)
        .repeatForever(
          tween(reticle)
            .to(0.5, { scale: new Vec3(1.07, 1.07, 1) }, { easing: 'sineInOut' })
            .to(0.5, { scale: new Vec3(1, 1, 1) }, { easing: 'sineInOut' }),
        )
        .start();
      onTap(hit, () => this.play('compare', { targetSeat: n }));
    });
  }

  private drawTimer(layer: Node, r: number, isMe: boolean) {
    const wide = this.isWide();
    const arcR = wide ? 45 : 52;
    ring(layer, 0, 0, arcR, '#000000', wide ? 6 : 7, 110);
    const arc = node(layer, 0, 0, 110, 110).addComponent(Graphics);
    arc.lineWidth = wide ? 6 : 7;
    const pill = rect(
      layer,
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
    const text = label(pill, '', 0, 0, wide ? 16 : 19, THEME.goldBright, { bold: true });
    let drawn = -1;
    return (now: number) => {
      const left = this.turnLeft(now);
      const ratio = Math.min(1, left / ((this.state.turnSeconds || 20) * 1000));
      const sec = Math.ceil(left / 1000);
      const urgent = sec <= 5 && left > 0;
      // The arc moves less than a pixel per step; tessellating it every frame is wasted work.
      const step = Math.ceil(ratio * 200);
      if (step !== drawn) {
        drawn = step;
        arc.clear();
        arc.strokeColor = color(urgent ? THEME.coral : ratio < 0.45 ? THEME.amber : THEME.gold);
        arc.arc(0, 0, arcR, Math.PI / 2, Math.PI / 2 + Math.PI * 2 * ratio, true);
        arc.stroke();
        text.string = `${sec}s`;
        text.color = color(urgent ? THEME.coral : THEME.goldBright);
      }
      if (isMe && urgent && sec !== this.lastTickSecond) {
        this.lastTickSecond = sec;
        sfx.play('tick');
      }
    };
  }

  private drawPlate(
    layer: Node,
    player: any,
    score: { text: string; color: string },
    isMe: boolean,
    isTurn: boolean,
    canInteract = false,
  ) {
    const wide = this.isWide();
    const plateW = isMe ? (wide ? 164 : 178) : wide ? 128 : 146;
    const plateH = isMe ? (wide ? 68 : 78) : wide ? 46 : 56;
    const plate = panel(layer, isMe ? (wide ? 130 : 146) : 0, isMe ? 0 : wide ? -56 : -68, plateW, plateH, {
      fill: THEME.panel,
      alpha: isMe ? 230 : 232,
      radius: isMe ? 16 : 13,
      border: isTurn ? THEME.gold : THEME.border,
      borderAlpha: isTurn ? 230 : isMe ? 150 : 145,
      shadow: false,
    });
    if (canInteract) onTap(plate, () => this.openSeatMenu(player.seat), { scale: false });
    const textX = isMe ? -plateW / 2 + 16 : 0;
    const options = { bold: true, align: isMe ? 'left' : 'center', maxWidth: plateW - (isMe ? 28 : 14) } as const;
    const nameY = isMe ? (wide ? 14 : 17) : wide ? 10 : 13;
    const scoreY = isMe ? (wide ? -14 : -17) : wide ? -11 : -13;
    label(plate, player.nickname, textX, nameY, isMe ? (wide ? 20 : 23) : wide ? 18 : 21, THEME.text, options);
    const scoreSize = isMe ? (wide ? 19 : 22) : wide ? 18 : 21;
    const scoreLabel = label(plate, score.text, textX, scoreY, scoreSize, score.color, options);

    const { stack } = player;
    if (typeof stack !== 'number' || this.cardsPerPlayer() !== 2) return;
    const from = this.shownStacks.get(player.seat);
    this.shownStacks.set(player.seat, stack);
    if (from === undefined || from === stack || this.state.phase === 'WAITING' || reducedMotion()) return;
    tween(scoreLabel.node).to(0.28, {}, {
      onUpdate: (_, ratio) => {
        const value = Math.round(from + (stack - from) * (ratio ?? 1));
        scoreLabel.string = isMe ? `筹码 ${value}` : String(value);
      },
    }).call(() => { scoreLabel.string = score.text; }).start();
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

  /** Offset from the seat; the own bet stays by the table centre when the seat moves down. */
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
      ? [260, 332 + getViewport().edge]
      : side === 'left'
        ? [94, -62]
        : side === 'right'
          ? [-94, -62]
          : [-108, -6];
  }

  /** What the other players see of a hand: revealed cards, or just backs. */
  protected seatCards(player: any): SeatCards {
    const { phase } = this.state;
    return {
      shown: this.settle?.hands.find((h) => h.seat === player.seat)?.cards,
      backs: player.status === 'active' && phase !== 'DEALING' && phase !== 'WAITING',
      looked: player.looked,
    };
  }

  protected drawSeatCards(layer: Node, { shown, backs, looked }: SeatCards, side: SeatSide, y: number, wide: boolean) {
    if (shown) {
      const cx = side === 'left' ? (wide ? 104 : 102) : side === 'right' ? (wide ? -104 : -102) : 0;
      const cy = side === 'top' ? (wide ? -108 : -136) : !wide && Math.abs(y - 170) < 30 ? 64 : 4;
      const cw = wide ? 42 : 46;
      shown.forEach((c, i) => card(layer, cx + (i - 1) * (wide ? 34 : 36), cy, cw, c, (1 - i) * 5));
      const rank = handRankInfo(shown, this.state.rule235);
      badge(layer, rank.text, cx, cy - (wide ? 36 : 40), {
        fill: rank.tier === 'epic' ? '#6e1d19' : THEME.panel,
        textFill: rank.tier === 'low' ? THEME.muted : THEME.goldBright,
        border: rank.tier === 'epic' ? THEME.gold : THEME.border,
        size: wide ? 15 : 18,
        height: wide ? 24 : 28,
      });
    } else if (backs) {
      const cx = side === 'left' ? (wide ? 74 : 78) : side === 'right' ? (wide ? -74 : -78) : wide ? 76 : 88;
      const cy = side === 'top' ? -2 : 4;
      [0, 1, 2].forEach((i) => card(layer, cx + (i - 1) * (wide ? 12 : 13), cy, wide ? 26 : 29, undefined, (1 - i) * 8));
      if (looked) {
        badge(layer, '已看', cx, cy - (wide ? 24 : 27), {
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

  private look(index = 0, lift = 0) {
    if (this.blocked || this.cards) return;
    this.peekIndex = index;
    this.peekLift = lift;
    sfx.unlock();
    if (sfx.vibration && typeof navigator !== 'undefined') navigator.vibrate?.(16);
    this.submit('look');
  }

  protected renderHand() {
    const wide = this.isWide();
    const hy = this.handY();
    const me = this.me();
    const inHand =
      me && me.status !== 'spectating' && this.state.phase !== 'WAITING' && this.state.phase !== 'ENDED';
    const visible = inHand && this.state.phase !== 'DEALING';
    const cards =
      this.cards ?? (me ? this.settle?.hands.find((h) => h.seat === me.seat)?.cards ?? null : null);
    const canPeek = Boolean(visible && !cards && this.state.phase === 'BETTING' && me.status === 'active' && !me.looked);
    const { handNo } = this.state;
    const key = visible ? JSON.stringify([wide, cards, me.status, canPeek, this.state.rule235, handNo]) : '';
    if (key === this.drawnHand) return;

    const prevParsed = this.drawnHand ? JSON.parse(this.drawnHand) : null;
    const still = reducedMotion();
    const reveal =
      !still &&
      cards !== null &&
      prevParsed !== null &&
      prevParsed[1] === null &&
      this.state.phase !== 'COMPARING' &&
      !this.overlay.children.length;
    const peek = reveal && this.state.phase === 'BETTING' && me.status === 'active' && this.peekIndex !== null;
    const first = peek ? this.peekIndex : 0;
    const order = first === 2 ? [2, 1, 0] : first === 1 ? [1, 0, 2] : [0, 1, 2];
    this.drawnHand = key;
    this.hand.destroyAllChildren();
    if (!visible) return;

    const cardWidth = wide ? 96 : 132;
    const spacing = wide ? 102 : 138;
    const angles = [5, 0, -5];
    const yOffsets = wide ? [-6, 3, -6] : [-8, 4, -8];

    const fan = node(this.hand, 0, hy, spacing * 3 + 30, cardWidth * 1.55);
    if (canPeek) {
      // Keep the hit area stationary; only the backs move before the server replies.
      const hit = node(this.hand, 0, hy, spacing * 3 + 30, cardWidth * 1.55);
      const fold = node(hit, 0, 0);
      const paper = fold.addComponent(Graphics);
      let index = 0;
      let edge = 1;
      let amount = 0;
      // Reflect the lower corner across the crease. The underside is always unprinted.
      const peel = (progress: number) => {
        amount = progress;
        paper.clear();
        if (!still) {
          const y = yOffsets[index] + progress * cardWidth * 0.14;
          fan.children[index].setPosition((index - 1) * spacing, y, 0);
          fold.setPosition((index - 1) * spacing, y, 0);
        }
        if (progress <= 0) return;
        const x = edge * cardWidth * 0.5;
        const y = -cardWidth * 0.71;
        const d = cardWidth * (0.1 + 0.48 * progress);
        const tip = x - edge * d;
        paper.fillColor = color('#07130f', 205);
        paper.moveTo(x, y);
        paper.lineTo(x, y + d);
        paper.lineTo(tip - edge * 4, y + d + 5);
        paper.lineTo(tip, y);
        paper.close();
        paper.fill();
        paper.fillColor = color(THEME.cardFace);
        paper.moveTo(tip, y);
        paper.lineTo(x, y + d);
        paper.lineTo(tip, y + d);
        paper.close();
        paper.fill();
        paper.strokeColor = color(THEME.gold, 230);
        paper.lineWidth = 2;
        paper.moveTo(tip, y);
        paper.lineTo(x, y + d);
        paper.stroke();
      };
      let finger: number | null | undefined;
      let start = { x: 0, y: 0 };
      const hitTransform = hit.getComponent(UITransform)!;
      const localTouch = (event: EventTouch) => {
        const { x, y } = event.getUILocation();
        return hitTransform.convertToNodeSpaceAR(new Vec3(x, y, 0));
      };
      let pressedAt = 0;
      let sliding = false;
      let retryAt = 0;
      let motion: ReturnType<typeof tween<Node>> | undefined;
      const finish = (look: boolean) => {
        if (finger === undefined) return;
        finger = undefined;
        motion?.stop();
        const from = amount;
        if (still || !from) peel(0);
        else motion = tween(fold).to(0.14, {}, {
          onUpdate: (_, ratio) => peel(from * (1 - (ratio ?? 1))),
        }).call(() => peel(0)).start();
        if (!look || pressedAt < retryAt || !hit.activeInHierarchy || this.drawnHand !== key || this.cards) return;
        if (this.state?.handNo !== handNo || this.state.phase !== 'BETTING' || this.menu || this.leaveConfirm) return;
        const player = this.me();
        if (player?.status !== 'active' || player.looked) return;
        retryAt = Date.now() + 800;
        this.look(index, fan.children[index].position.y - yOffsets[index]);
      };
      hit.on(Node.EventType.TOUCH_START, (event: EventTouch) => {
        if (finger !== undefined || this.blocked) return;
        finger = event.getID();
        start = localTouch(event);
        pressedAt = Date.now();
        sliding = false;
        motion?.stop();
        peel(0);
        index = Math.max(0, Math.min(2, Math.round(start.x / spacing) + 1));
        const cx = (index - 1) * spacing;
        edge = start.x < cx ? -1 : 1;
        fold.setPosition(cx, yOffsets[index], 0);
        fold.angle = angles[index];
        peel(0.08);
        motion = tween(fold)
          .to(0.45, {}, { onUpdate: (_, ratio) => {
            if (!still) peel(0.08 + 0.92 * (ratio ?? 1));
          } })
          .call(() => finish(true))
          .start();
      });
      hit.on(Node.EventType.TOUCH_MOVE, (event: EventTouch) => {
        if (finger === undefined || event.getID() !== finger) return;
        const { x, y } = localTouch(event);
        const dy = y - start.y;
        if (Math.abs(x - start.x) > cardWidth * 0.55 || dy < -10) return finish(false);
        if (!sliding && Math.hypot(x - start.x, dy) < 10) return;
        sliding = true;
        motion?.stop();
        const progress = Math.max(0, Math.min(1, dy / (cardWidth * 0.45)));
        peel(progress);
        if (progress === 1) finish(true);
      });
      hit.on(Node.EventType.TOUCH_CANCEL, (event: EventTouch) => {
        if (event.getID() === finger) finish(false);
      });
      hit.on(Node.EventType.TOUCH_END, (event: EventTouch) => {
        if (event.getID() === finger) finish(!sliding);
      });
      // Retain the shared hover cursor and audio unlock without a second look handler.
      onTap(hit, () => {}, { scale: false, silent: true });
    }

    [0, 1, 2].forEach((i) => {
      const cx = (i - 1) * spacing;
      const cy = yOffsets[i];
      const angle = angles[i];
      const face = cards?.[i];
      const shown = card(fan, cx, cy, cardWidth, reveal ? undefined : face, angle);
      if (reveal && face) {
        const back = shown;
        const turn = order.indexOf(i);
        if (peek && turn === 0) back.setPosition(cx, cy + this.peekLift, 0);
        const delay = peek ? [0, 0.095, 0.235][turn] : i * 0.06;
        const lift = peek ? cardWidth * (turn === 2 ? 0.22 : 0.16) : 10;
        tween(back)
          .delay(delay)
          .to(0.13, { scale: new Vec3(0, 1.06, 1), position: new Vec3(cx, cy + lift, 0) }, { easing: 'quadIn' })
          .call(() => {
            if (!fan.isValid) return;
            if (peek) sfx.play(turn === 2 ? 'flip' : 'deal');
            back.destroy();
            const front = card(fan, cx, cy + lift, cardWidth, face, angle);
            front.setScale(0, 1.06, 1);
            tween(front)
              .to(peek ? 0.21 : 0.16, { scale: new Vec3(1, 1, 1), position: new Vec3(cx, cy, 0) }, { easing: 'backOut' })
              .start();
          })
          .start();
      }
    });

    if (reveal && !peek) sfx.play('flip');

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
    if (cards && cards.length === 3) {
      const rank = handRankInfo(cards, this.state.rule235);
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
        const delay = peek ? 0.58 : 0.24;
        const scale = peek ? 0 : 0.6;
        rankBadge.setScale(scale, scale, 1);
        tween(rankBadge).delay(delay).to(0.22, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
        this.celebrateSpecialHand(rankBadge, rank.tier, delay);
      }
    } else if (canPeek) {
      const hint = badge(this.hand, wide ? '轻点、长按、上滑或按 L 看牌' : '轻点、长按或上滑看牌', 0, badgeY, {
        fill: THEME.panel,
        textFill: THEME.goldBright,
        border: THEME.goldDim,
        size: wide ? 16 : 20,
        width: wide ? 248 : 232,
        height: wide ? 28 : 34,
        alpha: 225,
      });
      if (still || quality.low) return;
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
    if (this.blocked) return;
    this.menu = '';
    this.foldConfirmUntil = 0;
    if (type === 'fold') sfx.play('fold');
    this.submit(type, { turnSeq: this.state.turnSeq, ...payload });
  }

  private renderBar() {
    const wide = this.isWide();
    const me = this.me();
    this.bar.active = Boolean(me);
    if (!me) return;
    const { phase, handNo, turnSeat } = this.state;
    const { edge } = getViewport();
    const dockW = this.dockWidth(wide);
    const myTurn = this.isTurnPhase() && turnSeat === me.seat;

    const cooling = this.emojiCooldownUntil > Date.now();
    const open = this.menu === 'emoji';
    const [emojiX, emojiY] = this.emojiPos(wide);
    this.part(this.bar, 'emoji', [open, cooling], (layer) => {
      const face = button(layer, {
        name: 'emoji',
        text: '',
        icon: 'smile',
        hotkey: wide && !cooling ? 'E' : undefined,
        x: emojiX,
        y: emojiY,
        width: wide ? 64 : 78,
        height: wide ? 64 : 78,
        radius: wide ? 18 : 22,
        fill: open ? THEME.secondary : THEME.panelSoft,
        border: open ? THEME.gold : THEME.border,
        enabled: !cooling,
        onClick: () => this.setMenu('emoji'),
      });
      if (!cooling) return;
      const mask = rect(face, 0, 2, wide ? 60 : 74, wide ? 58 : 72, '#000000', wide ? 16 : 20, 155);
      const left = label(mask, '', 0, 0, wide ? 20 : 24, THEME.goldBright, { bold: true });
      return (now) => { left.string = `${Math.ceil((this.emojiCooldownUntil - now) / 1000)}s`; };
    });

    let content: { status: DockStatus; buttons: ButtonOptions[] };
    if (phase === 'WAITING' && handNo === 0) {
      content = this.waitingBar(me, wide);
    } else if (me.status === 'spectating') {
      content = { status: { text: '本局旁观中 · 下一局将自动加入牌桌', fill: THEME.muted, y: 0, size: wide ? 21 : 26, bold: true }, buttons: [] };
    } else {
      content = this.actionBar(me, myTurn, wide);
    }
    const { status, buttons } = content;

    // Bottom Control Dock surface
    const active = myTurn || Boolean(status.countdown && buttons.length);
    this.part(this.bar, 'dock', active, (layer) => {
      panel(layer, 0, 0, dockW, wide ? 92 : 154, {
        fill: '#071b14',
        alpha: 242,
        radius: wide ? 22 : 26,
        border: active ? THEME.gold : THEME.border,
        borderAlpha: active ? 225 : 140,
        shadow: true,
      });
    }).setPosition(0, wide ? -310 : -586 - edge);

    const timed = myTurn || status.countdown;
    const settling = phase === 'SETTLING';
    this.part(this.bar, 'action-status', [status, timed, settling], (layer) => {
      if (!status.text) return;
      const text = label(layer, status.text, status.x ?? 0, status.y ?? (wide ? 32 : 52), status.size ?? (wide ? 17 : 22), status.fill, {
        bold: status.bold ?? (timed || settling),
        maxWidth: status.maxWidth ?? dockW - 40,
      });
      if (settling) return () => { text.string = this.settleText(); };
      if (!timed) return;
      let drawn = -1;
      return (now) => {
        const sec = Math.ceil(this.turnLeft(now) / 1000);
        if (sec === drawn) return;
        drawn = sec;
        text.string = sec > 0 ? `${status.text}  ·  ${sec} 秒` : '时间到，等待结果…';
        text.color = color(sec <= 5 ? THEME.coral : THEME.goldBright);
      };
    }).setPosition(0, wide ? -310 : -586 - edge);

    // The bar holds the emoji button, dock surface and status text before the action buttons.
    const slots = Math.max(buttons.length, this.bar.children.length - 3);
    for (let i = 0; i < slots; i++) {
      const options = buttons[i] && { ...buttons[i], enabled: buttons[i].enabled !== false && !this.blocked };
      this.part(this.bar, `action${i}`, options, (layer) => {
        if (options) button(layer, options);
      }).setPosition(0, wide ? -310 : -586 - edge);
    }
  }

  private waitingBar(me: any, wide: boolean): { status: DockStatus; buttons: ButtonOptions[] } {
    const host = me.seat === this.state.hostSeat;
    const others = this.players().filter((p) => p.online && p.seat !== me.seat);
    const canStart = others.length >= this.minPlayers() - 1 && others.every((p) => p.ready);
    const text = host
      ? canStart
        ? '所有玩家已准备，随时开始'
        : others.length === 0
          ? '等待好友入座后开始'
          : '等待其他玩家准备'
      : me.ready
        ? '已准备，等待房主开始'
        : '点击下方按钮准备开局';
    const dockW = this.dockWidth(wide);
    const pad = 24;
    const gap = 20;
    const btnW = wide ? Math.min(310, Math.round(dockW * 0.4)) : 460;
    const btnX = wide ? dockW / 2 - pad - btnW / 2 : 0;
    const statusLeft = -dockW / 2 + pad;
    const statusRight = btnX - btnW / 2 - gap;
    return {
      status: {
        text,
        fill: canStart || me.ready ? THEME.gold : THEME.muted,
        x: wide ? Math.round((statusLeft + statusRight) / 2) : 0,
        y: wide ? 0 : 52,
        size: wide ? 19 : 20,
        maxWidth: wide ? Math.max(120, Math.round(statusRight - statusLeft)) : 620,
      },
      buttons: [{
        name: host ? 'start' : 'ready',
        text: host ? '开始牌局' : me.ready ? '取消准备' : '准备就绪',
        hotkey: 'Space',
        x: btnX,
        y: wide ? 0 : -14,
        width: btnW,
        height: wide ? 60 : 88,
        radius: wide ? 16 : 20,
        size: wide ? 25 : 34,
        fill: host ? THEME.primary : me.ready ? THEME.panelSoft : THEME.secondary,
        border: host || !me.ready ? THEME.gold : THEME.border,
        enabled: !host || canStart,
        onClick: () => (host ? this.submit('start') : this.submit('ready', { value: !me.ready })),
      }],
    };
  }

  /** Dock text and buttons during a hand. Handlers must read live state: only the look is compared. */
  protected actionBar(me: any, myTurn: boolean, wide: boolean): { status: DockStatus; buttons: ButtonOptions[] } {
    const { phase, turnSeat, round, level } = this.state;
    const turnPlayer = this.players().find((p) => p.seat === turnSeat);
    const status: DockStatus = { text: '', fill: THEME.muted };
    if (myTurn) {
      status.text = me.looked ? '轮到你 · 已看牌，双倍下注' : '轮到你 · 闷牌，单倍下注';
      status.fill = THEME.goldBright;
    } else if (phase === 'BETTING' && turnPlayer) {
      status.text = `等待 ${turnPlayer.nickname} 行动…`;
    } else if (phase === 'COMPARING') {
      status.text = '比牌对决中…';
      status.fill = THEME.gold;
    } else if (phase === 'SETTLING') {
      status.text = '本局结算中…';
      status.fill = THEME.gold;
    }

    const multiplier = me.looked ? 2 : 1;
    const canCompare = myTurn && round >= 2 && this.targets().length > 0;
    const canLook = phase === 'BETTING' && me.status === 'active' && !me.looked;
    const topped = level >= this.state.maxLevel;
    const foldArmed = myTurn && this.foldConfirmUntil > Date.now();

    const actions = [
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
        subtext: round >= 2 ? `${level * 2 * multiplier * this.state.baseStake}分` : '第2轮',
        hotkey: 'B',
        fill: this.menu === 'compare' ? THEME.primary : THEME.amber,
        border: this.menu === 'compare' ? THEME.goldBright : THEME.goldDim,
        enabled: canCompare,
        onClick: () => {
          const targets = this.targets();
          if (targets.length === 1) this.play('compare', { targetSeat: targets[0] });
          else this.setMenu('compare');
        },
      },
      {
        name: 'look',
        text: me.looked ? '已看' : '看牌',
        hotkey: 'L',
        fill: THEME.secondary,
        border: canLook ? THEME.gold : THEME.border,
        enabled: canLook,
        onClick: () => this.look(),
      },
      {
        name: 'raise',
        text: '加注',
        subtext: topped ? '已满' : this.menu === 'raise' ? '收起' : '选档',
        hotkey: 'R',
        fill: this.menu === 'raise' ? THEME.amber : THEME.secondary,
        border: this.menu === 'raise' ? THEME.goldBright : THEME.border,
        enabled: myTurn && !topped,
        onClick: () => this.setMenu('raise'),
      },
      {
        name: 'call',
        text: '跟注',
        subtext: `${level * multiplier * this.state.baseStake}分`,
        hotkey: 'C',
        fill: THEME.primary,
        border: THEME.goldBright,
        enabled: myTurn,
        onClick: () => this.play('call'),
      },
    ];
    return {
      status,
      buttons: actions.map((act, i) => ({
        ...act,
        x: (i - 2) * (wide ? 164 : 141),
        y: wide ? -10 : -14,
        width: wide ? 152 : 132,
        height: wide ? 56 : 92,
        radius: wide ? 13 : 17,
        size: wide ? (act.subtext ? 19 : 22) : act.subtext ? 25 : 29,
        subSize: wide ? 14 : 19,
      })),
    };
  }

  private drawInvitation(layer: Node) {
    const { code, totalHands, baseStake, turnSeconds } = this.state;
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set('room', code);
    const close = () => this.setMenu('');
    backdrop(layer, 165, close);
    const box = panel(layer, 0, 0, 532, 604, { fill: THEME.panel, radius: 28, border: THEME.gold });
    label(box, `房号  ${code}`, 0, 252, 34, THEME.goldBright, { bold: true });
    label(box, `${totalHands} 局  ·  底分 ${baseStake || 1}  ·  每次行动 ${turnSeconds || 20} 秒`, 0, 201, 22, THEME.text);
    button(box, { name: 'closeInvite', text: '×', x: 213, y: 249, width: 66, height: 64, size: 34, onClick: close });

    const qr = qrcode(0, 'M');
    qr.addData(url.href);
    qr.make();
    const size = qr.getModuleCount();
    const unit = 320 / (size + 8);
    const paper = rect(box, 0, 6, 320, 320, '#ffffff', 8);
    const g = node(paper).addComponent(Graphics);
    g.fillColor = color('#06100d');
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size;) {
        if (!qr.isDark(row, col)) { col++; continue; }
        const start = col;
        while (col < size && qr.isDark(row, col)) col++;
        g.rect((start - size / 2) * unit, (size / 2 - row - 1) * unit, (col - start) * unit, unit);
      }
    }
    g.fill();
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    label(box, local ? '本机演示 · 其他设备请使用局域网地址' : '扫码加入好友房', 0, -183, 21, THEME.muted);
    const copy = () => this.actions.invite();
    button(box, { name: 'copyInvite', text: '复制链接', x: -120, y: -244, width: 220, height: 70, size: 26, onClick: copy });
    button(box, {
      name: 'shareInvite', text: '分享邀请', x: 120, y: -244, width: 220, height: 70, size: 26, fill: THEME.primary,
      onClick: () => {
        if (!navigator.share) return copy();
        void navigator.share({ title: '好友房', text: `来一起玩吧，房号 ${code}`, url: url.href })
          .catch((err) => { if (err.name !== 'AbortError') copy(); });
      },
    });
  }

  /** Everything an open menu shows; a menu untouched by the new state keeps its nodes. */
  protected menuKey(): unknown {
    const { code, totalHands, baseStake, turnSeconds, hostSeat, level, phase } = this.state;
    const me = this.me();
    const isHost = me?.seat === hostSeat;
    switch (this.menu) {
      case 'invite':
        return [code, totalHands, baseStake, turnSeconds];
      case 'emoji':
        return isHost;
      case 'seat': {
        if (!this.seatMenu) return null;
        const target = this.players().find((p) => p.seat === this.seatMenu?.seat);
        if (!target) return null;
        return [
          this.seatMenu.seat,
          this.seatMenu.confirm,
          this.slot(target.seat),
          target.nickname,
          target.avatar,
          target.online,
          target.ready,
          this.seatScoreText(target, false).text,
          isHost,
          target.seat === hostSeat,
          phase === 'WAITING',
          this.state.handNo > 0,
          this.giftCooldownUntil > Date.now(),
          this.offline,
        ];
      }
      case 'history':
        return [this.history, this.players().map((p) => [p.nickname, p.score])];
      case 'settings':
        return [tableTheme.id, sfx.enabled, sfx.music, sfx.vibration, animations, this.showRules, this.leaveConfirm,
          isHost, phase === 'WAITING', getViewport().isMobile, getOrientationPreference()];
      case 'raise':
        return [level, me?.looked, this.topBetConfirmUntil];
      default:
        return null;
    }
  }

  private renderMenu() {
    if (this.menu === 'seat') {
      const target = this.players().find((p) => p.seat === this.seatMenu?.seat);
      if (!target || target.seat === this.me()?.seat) {
        this.menu = '';
        this.seatMenu = null;
      } else if (this.seatMenu?.confirm && this.me()?.seat !== this.state.hostSeat) {
        this.seatMenu = { seat: target.seat, confirm: '' };
      }
    }
    this.menuOpening = this.shownMenu !== this.menu;
    this.shownMenu = this.menu;
    this.part(this.menuLayer, 'menu', [this.menu, this.menuKey()], (layer) => this.drawMenu(layer));
  }

  private popIn(target: Node, duration: number) {
    if (!this.menuOpening || reducedMotion()) return;
    target.setScale(0.92, 0.92, 1);
    tween(target).to(duration, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
  }

  private drawMenu(layer: Node): ((now: number) => void) | void {
    if (this.menu === 'invite') return this.drawInvitation(layer);
    if (this.menu === 'seat') return this.drawSeatMenu(layer);
    const wide = this.isWide();
    const me = this.me();
    this.drawGameMenu(layer, wide, me);

    if (this.menu === 'emoji') {
      backdrop(layer, 75, () => this.setMenu(''));
      const trayW = wide ? 656 : 708;
      const trayH = wide ? 330 : 412;
      const tray = panel(layer, 0, wide ? -68 : -284 - getViewport().edge, trayW, trayH, {
        fill: THEME.panel,
        alpha: 248,
        radius: 24,
        border: THEME.goldDim,
        borderAlpha: 200,
      });
      const host = me && me.seat === this.state.hostSeat;
      label(
        tray,
        host ? '点击对手头像可互动送礼或管理玩家' : '点击对手头像可直接发送互动效果',
        0,
        wide ? 148 : 186,
        wide ? 15 : 18,
        THEME.muted,
        { maxWidth: trayW - 40 },
      );
      const chatCol = wide ? 206 : 224;
      QUICK_CHAT.forEach((text, id) => {
        const rowY = id < 3 ? (wide ? 110 : 138) : (wide ? 64 : 78);
        button(tray, {
          name: `chat${id}`,
          text,
          x: (id % 3 - 1) * chatCol,
          y: rowY,
          width: wide ? 196 : 214,
          height: wide ? 40 : 52,
          size: wide ? 19 : 24,
          fill: THEME.panelSoft,
          onClick: () => {
            this.tell('chat', { id });
            this.setMenu('');
          },
        });
      });
      const divider = node(tray, 0, wide ? 32 : 38).addComponent(Graphics);
      divider.strokeColor = color(THEME.border, 120);
      divider.lineWidth = 1.5;
      divider.moveTo(-trayW / 2 + 24, 0);
      divider.lineTo(trayW / 2 - 24, 0);
      divider.stroke();

      const colW = wide ? 154 : 166;
      const tileW = wide ? 144 : 154;
      const tileH = wide ? 74 : 92;
      const exprR = wide ? 21 : 26;
      EXPRESSIONS.forEach((expr, idx) => {
        const col = idx % 4;
        const row = Math.floor(idx / 4);
        const tx = (col - 1.5) * colW;
        const ty = row === 0 ? (wide ? -18 : -22) : (wide ? -102 : -126);
        const item = node(tray, tx, ty, tileW, tileH, `btn:emoji${expr.id}`);
        const face = rect(item, 0, 0, tileW, tileH, THEME.panelSoft, 14, 232, THEME.border, 1.5, 190);
        drawExpression(face, expr.id, 0, wide ? 11 : 13, exprR);
        label(face, expr.label, 0, wide ? -23 : -29, wide ? 14 : 18, THEME.text, { bold: true });
        onTap(
          item,
          () => {
            if (this.tell('emoji', { id: expr.id })) this.emojiCooldownUntil = Date.now() + 2000;
            this.setMenu('');
          },
          { face },
        );
      });
      this.popIn(tray, 0.16);
    }

    // Live Session Ledger Modal (`btn:history`)
    if (this.menu === 'history') {
      backdrop(layer, 145, () => this.setMenu(''));
      const modalW = wide ? 640 : 640;
      const modalH = wide ? 536 : 740;
      const modal = panel(layer, 0, wide ? 12 : 40, modalW, modalH, {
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
          maxWidth: cellW - 96,
        });
        label(standBox, scoreStr, cx + cellW / 2 - 12, cy, wide ? 18 : 21, scColor, {
          bold: true,
          align: 'right',
          maxWidth: 64,
        });
      });

      // Recent Hand-by-Hand Log
      const logTitleY = standY - standH / 2 - (wide ? 26 : 34);
      if (this.drawHistoryLog(modal, logTitleY, wide)) {
        this.popIn(modal, 0.18);
        return;
      }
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

      this.popIn(modal, 0.18);
    }

    // Settings + Rules modal (with mid-game Leave Room confirmation)
    if (this.menu === 'settings') {
      backdrop(layer, 145, () => this.setMenu(''));
      const mobile = getViewport().isMobile;
      const orientRows = mobile ? 1 : 0;
      const modalW = 560;
      const btnH = wide ? 46 : 66;
      const rowGap = wide ? 56 : 80;
      const boxH = wide ? 172 : 212;
      const rulesHeight = this.showRules ? boxH + rowGap - btnH : 0;
      const modalH = (wide ? 420 : 580) + orientRows * rowGap + rulesHeight;
      const modal = panel(layer, 0, wide ? (mobile ? 0 : 12) : 60, modalW, modalH, {
        fill: THEME.panel,
        alpha: 252,
        radius: 26,
        border: THEME.goldDim,
        borderAlpha: 215,
      });

      const topY = modalH / 2;
      label(modal, `牌桌设置 · ${tableTheme.name}`, 0, topY - (wide ? 34 : 46), wide ? 28 : 34, THEME.goldBright, { bold: true });

      const closeBtn = node(modal, 232, topY - (wide ? 38 : 46), 48, 48, 'btn:closeSettings');
      circle(closeBtn, 0, 0, wide ? 19 : 22, THEME.panelSoft, 240, THEME.border, 1.5);
      drawIcon(closeBtn, 'close', 0, 0, wide ? 17 : 20, THEME.muted);
      onTap(closeBtn, () => this.setMenu(''));

      const firstY = topY - (wide ? 92 : 126);
      TABLE_THEMES.forEach((theme, i) => {
        const selected = theme === tableTheme;
        button(modal, {
          name: `theme-${theme.id}`, text: theme.name,
          x: (i - 1.5) * 120, y: firstY, width: 112, height: btnH,
          radius: 14, size: wide ? 19 : 23, fill: theme.light,
          border: selected ? THEME.goldBright : theme.glow,
          textFill: selected ? THEME.goldBright : THEME.text,
          onClick: () => {
            if (selected) return;
            setTableTheme(theme);
            this.drawTable();
            this.render();
          },
        });
      });

      const toggles = [
        { name: 'sound', text: '游戏音效', on: sfx.enabled, toggle: () => sfx.toggle() },
        { name: 'music', text: '背景音乐', on: sfx.music, toggle: () => sfx.toggleMusic() },
        { name: 'vibration', text: '振动提醒', on: sfx.vibration, toggle: () => sfx.toggleVibration() },
        { name: 'animations', text: '桌面动画', on: animations, toggle: toggleAnimations },
      ];
      toggles.forEach(({ name, text, on, toggle }, i) => {
        button(modal, {
          name, text: `${text}：${on ? '开' : '关'}`,
          x: i % 2 ? 121 : -121, y: firstY - (1 + Math.floor(i / 2)) * rowGap,
          width: 230, height: btnH, radius: 15, size: wide ? 21 : 26,
          fill: on ? THEME.secondary : THEME.panelSoft,
          border: on ? THEME.gold : THEME.border,
          onClick: () => {
            toggle();
            this.render();
          },
        });
      });

      if (mobile) {
        const preference = getOrientationPreference();
        const isLandscape = preference === 'landscape';
        button(modal, {
          name: 'orientation',
          text: `屏幕方向：${ORIENTATION_LABELS[preference]}`,
          icon: 'rotate',
          x: 0,
          y: firstY - 3 * rowGap,
          width: 472,
          height: btnH,
          radius: 15,
          size: wide ? 21 : 26,
          fill: isLandscape ? THEME.secondary : THEME.panelSoft,
          border: isLandscape ? THEME.gold : THEME.border,
          onClick: () => this.actions.toggleOrientation(),
        });
      }

      button(modal, {
        name: 'rulesToggle',
        text: this.showRules ? '收起牌型规则' : '查看牌型规则',
        icon: 'book',
        x: 0,
        y: firstY - (3 + orientRows) * rowGap,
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

      let nextY = firstY - (4 + orientRows) * rowGap;
      if (this.showRules) {
        const boxY = nextY - (boxH - btnH) / 2;
        const rulesBox = rect(modal, 0, boxY, 472, boxH, THEME.bgDeep, 16, 225, THEME.border, 1.5, 160);
        const lines = this.ruleLines();
        const ruleStep = (wide ? 116 : 144) / Math.max(4, lines.length - 1);
        lines.forEach((line, idx) => {
          label(
            rulesBox,
            line.text,
            -214,
            (wide ? 58 : 72) - idx * ruleStep,
            wide ? 17 : 20,
            line.highlight ? THEME.gold : THEME.text,
            { align: 'left', maxWidth: 428 },
          );
        });
        nextY -= rulesHeight;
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
          if (this.tell('end')) this.toast(this.state.phase === 'WAITING' ? '牌局结束' : '本局结束后进入总结算');
          this.setMenu('');
        },
      });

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
          if (!this.leaveConfirm && this.state && this.state.phase !== 'WAITING') {
            this.leaveConfirm = true;
            this.render();
            return;
          }
          this.actions.leave();
        },
      });
    }
  }

  protected drawGameMenu(layer: Node, wide: boolean, me: any) {
    if (this.menu === 'compare') {
      const banner = panel(layer, 0, wide ? -214 : -442 - getViewport().edge, wide ? 500 : 540, wide ? 54 : 68, {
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
      backdrop(layer, 75, () => this.setMenu(''));
      const levels = zjhLevels(this.state.maxLevel).filter((l) => l > this.state.level);
      const mult = me.looked ? 2 : 1;
      // A cap of 32 offers more levels than a portrait screen fits at full width.
      const itemStep = wide ? 154 : Math.min(156, Math.floor(682 / levels.length));
      const itemW = itemStep - (wide ? 14 : 12);
      const trayW = Math.max(220, levels.length * itemStep + 36);
      const tray = panel(layer, 0, wide ? -210 : -446 - getViewport().edge, trayW, wide ? 92 : 118, {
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
          text: `${l * mult * this.state.baseStake} 分`,
          subtext: this.topBetConfirmUntil && l === this.state.maxLevel ? '确认加注' : `档位 ${l}`,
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
          onClick: () => this.requestLevel(l),
        });
      });
      this.popIn(tray, 0.16);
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

    if (reducedMotion()) {
      tween(pill).delay(1.65).call(() => pill.destroy()).start();
      return;
    }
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

  protected celebrateSpecialHand(rankBadge: Node, tier: HandTier, delay = 0) {
    if (tier !== 'epic') return;
    tween(rankBadge).delay(delay).call(() => {
      if (!rankBadge.isValid) return;
      sfx.play('bigHand');
      if (reducedMotion()) return;
      const edge = rankBadge.getComponent(UITransform)!.width / 2;
      const rays = node(rankBadge);
      const g = rays.addComponent(Graphics);
      g.strokeColor = color(THEME.goldBright);
      g.lineWidth = 3;
      for (const side of [-1, 1]) {
        for (const row of [-1, 0, 1]) {
          g.moveTo(side * (edge + 6), row * 6);
          g.lineTo(side * (edge + (row ? 20 : 30)), row * 14);
        }
      }
      g.stroke();
      tween(rays).to(0.42, { scale: new Vec3(1.16, 1.2, 1) }, { easing: 'quadOut' }).start();
      tween(setOpacity(rays, 255)).delay(0.35).to(0.3, { opacity: 0 }).call(() => rays.destroy()).start();
    }).start();
  }

  private pulseSeat(seat: number, hex: string, duration: number) {
    if (reducedMotion() || quality.low) return;
    const [x, y] = this.position(seat);
    const radius = this.isWide() ? 48 : 55;
    const halo = ring(this.fx, x, y, radius, hex, 3, 210);
    ring(halo, 0, 0, radius, hex, 12, 55);
    tween(halo).to(duration, { scale: new Vec3(1.24, 1.24, 1) }, { easing: 'quadOut' }).start();
    tween(setOpacity(halo, 255)).to(duration, { opacity: 0 }).call(() => halo.destroy()).start();
  }

  protected showAllIn(seat: number) {
    this.pulseSeat(seat, THEME.coral, 0.45);
    sfx.play('allIn');
  }

  /** Lightweight celebratory golden diamond sparkle burst. */
  protected burstSparkles(cx: number, cy: number, count: number, hex: string) {
    if (reducedMotion() || quality.low) return;
    const radius = this.isWide() ? 120 : 155;
    const key = `spark:${hex}`;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.25;
      const dist = radius * (0.65 + Math.random() * 0.5);
      const star = takeEffect(this.fx, key, (parent) => {
        const spark = node(parent, 0, 0, 16, 16);
        const g = spark.addComponent(Graphics);
        g.fillColor = color(hex);
        g.moveTo(0, 7);
        g.lineTo(4.6, 0);
        g.lineTo(0, -7);
        g.lineTo(-4.6, 0);
        g.close();
        g.fill();
        return spark;
      }, cx, cy);
      const size = 0.7 + Math.random() * 0.6;
      star.setScale(size, size, 1);
      const dur = 0.45 + Math.random() * 0.25;
      tween(star)
        .parallel(
          tween(star).to(dur, { position: new Vec3(cx + Math.cos(angle) * dist, cy + Math.sin(angle) * dist, 0) }, { easing: 'cubicOut' }),
          tween(star).by(dur, { angle: 160 }),
          tween(star).to(dur, { scale: new Vec3(0.35, 0.35, 1) }),
        )
        .call(() => releaseEffect(key, star))
        .start();
      tween(setOpacity(star, 255)).delay(dur * 0.45).to(dur * 0.55, { opacity: 0 }).start();
    }
  }

  protected isSameTurnPhase(phase: string): boolean {
    return phase === 'BETTING';
  }

  private animate(previous: any, state: any) {
    const wide = this.isWide();
    const pot = this.potPos();
    const hy = this.handY();
    const mine = this.me()?.seat;
    const before = (seat: number) => previous.players[String(seat)];

    if (this.isTurnPhase() && state.turnSeat === mine &&
        (!this.isSameTurnPhase(previous.phase) || previous.turnSeq !== state.turnSeq)) {
      sfx.play('turn');
    }
    if (document.hidden) return;

    if (state.handNo > previous.handNo) {
      if (!this.showPot()) return;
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
          const width = player.seat === mine ? (wide ? 54 : 64) : wide ? 30 : 36;
          fly(
            this.fx,
            `card:${width}`,
            (p) => card(p, 0, 0, width),
            pot,
            to,
            DEAL_STEP * 1.8,
            order++ * DEAL_STEP,
            () => sfx.play('deal'),
            player.seat === mine ? 18 - offset * 5 : 180,
          );
        }
      }
      return;
    }

    for (const player of this.players()) {
      if (player.status !== 'folded' || before(player.seat)?.status !== 'active') continue;
      const own = player.seat === mine;
      const [x, y] = this.position(player.seat);
      const count = this.cardsPerPlayer();
      for (let i = 0; i < count; i++) {
        const offset = i - (count - 1) / 2;
        const start: [number, number] = own ? [offset * (wide ? 90 : 138), hy] : [x + offset * 16, y];
        const width = wide ? 40 : 48;
        fly(this.fx, `card:${width}`, (p) => card(p, 0, 0, width), start,
          [pot[0] + 114 + offset * 8, pot[1] - 28], 0.32, i * 0.04, undefined, -115 + i * 18);
      }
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
      if (state.phase !== 'COMPARING' && player.looked && !prev.looked && player.status === 'active' && player.seat !== mine) {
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
        const count = quality.low ? 1 : Math.min(4, Math.max(1, Math.ceil(added / 4)));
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
      }
    }

    if (anyBet) {
      tween(this.fx).delay(0.32).call(() => sfx.play(isRaise ? 'raise' : 'chip')).start();
      this.pulsePot();
    }
  }

  protected flyChip(
    radius: number,
    fill: string,
    from: [number, number],
    to: [number, number],
    duration: number,
    delay: number,
    spin = 0,
  ) {
    fly(this.fx, `chip:${radius}:${fill}`, (p) => chip(p, 0, 0, radius, fill), from, to, duration, delay, undefined, spin);
  }

  protected pulsePot() {
    if (!this.potNode || reducedMotion()) return;
    Tween.stopAllByTarget(this.potNode);
    this.potNode.setScale(1, 1, 1);
    tween(this.potNode)
      .delay(0.28)
      .to(0.1, { scale: new Vec3(1.12, 1.12, 1) }, { easing: 'quadOut' })
      .to(0.16, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' })
      .start();
  }

  private showDuel({ seat, targetSeat, winnerSeat }: Duel) {
    const wide = this.isWide();
    const cards = this.duelCards;
    this.duelCards = [];
    if (document.hidden) return;
    this.overlay.destroyAllChildren();

    const still = reducedMotion();
    const dim = backdrop(this.overlay, 185);
    if (!still) tween(setOpacity(dim, 0)).to(0.18, { opacity: 255 }).start();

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
    slash.moveTo(28, wide ? 142 : 168);
    slash.lineTo(-42, wide ? -165 : -195);
    slash.stroke();

    label(arena, '比牌对决', 0, wide ? 170 : 198, wide ? 24 : 28, THEME.goldBright, { bold: true });

    const players = this.players();
    [seat, targetSeat].forEach((s, side) => {
      const direction = side === 0 ? -1 : 1;
      const targetX = direction * (wide ? 215 : 194);
      const column = node(arena, targetX, -4);
      if (!still) {
        column.setPosition(targetX + direction * 64, -4, 0);
        tween(setOpacity(column, 0)).to(0.16, { opacity: 255 }).start();
        tween(column)
          .to(0.22, { position: new Vec3(targetX - direction * 12, -4, 0) }, { easing: 'quadOut' })
          .to(0.1, { position: new Vec3(targetX, -4, 0) }, { easing: 'quadOut' })
          .start();
      }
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
      for (let i = 0; i < 3; i++) {
        const x = (i - 1) * (wide ? 70 : 76);
        const angle = (1 - i) * 4;
        const face = held?.[i];
        const back = card(column, x, cardY, cw, still ? face : undefined, angle);
        if (still || !face) continue;
        tween(back)
          .delay(0.32 + i * 0.13 + side * 0.055)
          .to(0.1, { scale: new Vec3(0, 1.06, 1) }, { easing: 'quadIn' })
          .call(() => {
            if (!column.isValid) return;
            back.destroy();
            if (side === 0) sfx.play('flip');
            const front = card(column, x, cardY, cw, face, angle);
            front.setScale(0, 1.06, 1);
            tween(front).to(0.16, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
          })
          .start();
      }
      if (held && held.length === 3) {
        const info = handRankInfo(held, this.state?.rule235);
        const rank = badge(column, info.text, 0, wide ? -134 : -156, {
          fill: THEME.panelSoft,
          textFill: THEME.goldBright,
          border: THEME.goldDim,
          size: wide ? 17 : 19,
          height: wide ? 26 : 30,
        });
        if (!still) {
          rank.setScale(0, 0, 1);
          tween(rank).delay(0.9).to(0.16, { scale: new Vec3(1, 1, 1) }, { easing: 'quadOut' }).start();
        }
      }

      const verdict = () => {
        if (!column.isValid) return;
        if (isWinner) {
          ring(column, 0, wide ? 96 : 114, wide ? 52 : 60, THEME.goldBright, 5);
        } else {
          rect(column, 0, 0, wide ? 260 : 266, wide ? 306 : 354, '#000000', 18, 125);
        }
        const ink = isWinner ? THEME.goldBright : THEME.coral;
        const result = badge(column, isWinner ? '胜利' : '惜败', 0, wide ? -172 : -200, {
          fill: isWinner ? THEME.primary : '#2c1718',
          textFill: ink,
          border: ink,
          size: wide ? 22 : 26,
          width: wide ? 114 : 126,
          height: wide ? 38 : 44,
        });
        if (still) return;
        result.setScale(0.65, 0.65, 1);
        tween(result).to(0.2, { scale: new Vec3(1, 1, 1) }, { easing: 'quadOut' }).start();
        if (isWinner) {
          tween(column).by(0.2, { position: new Vec3(0, 6, 0) }, { easing: 'quadOut' }).start();
        } else {
          tween(column).to(0.2, { scale: new Vec3(0.94, 0.94, 1) }, { easing: 'quadOut' }).start();
        }
      };
      if (still) verdict();
      else tween(column).delay(1.08).call(verdict).start();
    });

    const vs = circle(arena, 0, 26, wide ? 38 : 44, THEME.primary, 255, THEME.goldBright, 4);
    label(vs, 'VS', 0, 0, wide ? 30 : 36, THEME.goldBright, { bold: true });
    if (!still) {
      vs.setScale(0, 0, 1);
      tween(vs).delay(0.1)
        .to(0.12, { scale: new Vec3(1.18, 1.18, 1) }, { easing: 'quadOut' })
        .to(0.12, { scale: new Vec3(1, 1, 1) }, { easing: 'quadOut' })
        .start();
      const ripple = ring(arena, 0, 26, wide ? 44 : 51, THEME.goldBright, 3);
      tween(ripple).delay(0.22).to(0.3, { scale: new Vec3(1.8, 1.8, 1) }, { easing: 'quadOut' }).start();
      tween(setOpacity(ripple, 0)).delay(0.22).to(0.03, { opacity: 210 }).to(0.27, { opacity: 0 }).start();
    }

    sfx.play('compare');
    tween(arena)
      .delay(2.35)
      .call(() => {
        if (dim.isValid) dim.destroy();
        if (arena.isValid) arena.destroy();
      })
      .start();
  }

  protected showWin({ winners, deltas, pots }: SettleMessage) {
    if (document.hidden) return;
    sfx.play('win');
    if (reducedMotion()) return;
    const wide = this.isWide();
    const pot = this.potPos();
    const mySeat = this.me()?.seat;

    for (const seat of winners) this.pulseSeat(seat, THEME.goldBright, 0.85);
    const awards = pots?.length ? pots.map((p) => p.winners) : [winners];
    for (const [index, seats] of awards.entries()) {
      for (const seat of seats) {
        const dest = this.position(seat);
        const count = quality.low ? 2 : seat === mySeat ? 7 : 5;
        for (let i = 0; i < count; i++) {
          this.flyChip(
            wide ? 14 : 17, chipColor(pots?.[index]?.amount ?? this.state.pot),
            [pot[0] + (i - count / 2) * 12, pot[1] + 6], dest,
            0.52, index * 0.45 + i * 0.055, 90 + i * 24,
          );
        }
      }
    }

    const myDelta = deltas.find((d) => d.seat === mySeat)?.delta ?? 0;
    if (myDelta > 0) {
      this.burstSparkles(pot[0], pot[1] + 8, 16, THEME.goldBright);
      const ribbonY = this.cardsPerPlayer() === 2 ? (wide ? 176 : 340) : (wide ? 124 : 292);
      const ribbon = panel(this.fx, 0, ribbonY, wide ? 286 : 330, wide ? 56 : 66, {
        fill: '#5c2118',
        alpha: 248,
        radius: 32,
        border: THEME.goldBright,
        borderAlpha: 245,
      });
      let streak = 0;
      for (const hand of this.history) {
        if (hand.myDelta <= 0 || hand.handNo !== this.state.handNo - streak) break;
        streak++;
      }
      const title = streak > 1 ? `${streak} 连胜` : '赢得本局';
      const amount = label(ribbon, `${title}  +0`, 0, 0, wide ? 25 : 30, THEME.goldBright, { bold: true });
      tween(ribbon).delay(0.36).to(0.58, {}, {
        onUpdate: (_, ratio) => {
          amount.string = `${title}  +${Math.round(myDelta * (ratio ?? 1))}`;
        },
      }).call(() => { amount.string = `${title}  +${myDelta}`; }).start();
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
  }

  /** Sends a social or host command; false while disconnected. */
  private tell(type: string, payload: object = {}) {
    if (this.offline || !this.state) return false;
    this.actions.send(type, payload);
    return true;
  }

  private drawSeatMenu(layer: Node): ((now: number) => void) | void {
    const me = this.me();
    const menuState = this.seatMenu;
    if (!me || !menuState) return;
    const target = this.players().find((p) => p.seat === menuState.seat);
    if (!target || target.seat === me.seat) return;

    const wide = this.isWide();
    const isHost = me.seat === this.state.hostSeat;
    const canTransfer = isHost && Boolean(target.online);
    const removable = this.state.handNo > 0 ? !target.online && this.minPlayers() === this.maxSeats() : !target.ready;
    const canKick = isHost && this.state.phase === 'WAITING' && removable;
    const hasHostRow = canTransfer || canKick;

    const cardW = wide ? 340 : 384;
    const cardH = hasHostRow ? (wide ? 228 : 274) : (wide ? 166 : 198);
    const { x: sx, y: sy, side } = this.slot(target.seat);
    const r = wide ? 37 : 44;
    const rawX = side === 'left' ? sx + r + 18 + cardW / 2 : side === 'right' ? sx - r - 18 - cardW / 2 : sx;
    const rawY = side === 'top' ? sy - (wide ? 86 : 104) - cardH / 2 : sy - 8;

    const vp = getViewport();
    const halfW = Math.min(vp.visibleW / 2, wide ? 630 : 368) - cardW / 2 - 10;
    const topLimit = (wide ? 286 : 566 + vp.edge) - cardH / 2;
    const bottomLimit = (wide ? -254 : -498 - vp.edge) + cardH / 2;
    const px = Math.max(-halfW, Math.min(halfW, rawX));
    const py = Math.max(bottomLimit, Math.min(topLimit, rawY));

    backdrop(layer, 70, () => this.setMenu(''));
    const cardNode = panel(layer, px, py, cardW, cardH, {
      fill: THEME.panel,
      alpha: 250,
      radius: 22,
      border: THEME.goldDim,
      borderAlpha: 215,
    });

    const headerY = hasHostRow ? (wide ? 79 : 96) : (wide ? 48 : 58);
    avatar(cardNode, target.avatar, -cardW / 2 + (wide ? 38 : 44), headerY, wide ? 21 : 25);
    label(cardNode, target.nickname, -cardW / 2 + (wide ? 70 : 80), headerY + (wide ? 9 : 11), wide ? 20 : 23, THEME.text, {
      bold: true,
      align: 'left',
      maxWidth: cardW - (wide ? 122 : 138),
    });
    const score = this.seatScoreText(target, false);
    const subtitle = `${target.seat === this.state.hostSeat ? '房主 · ' : ''}${target.seat + 1}号座 · ${target.online ? score.text : '离线'}`;
    label(
      cardNode,
      subtitle,
      -cardW / 2 + (wide ? 70 : 80),
      headerY - (wide ? 11 : 14),
      wide ? 15 : 17,
      target.online ? score.color : THEME.muted,
      {
        align: 'left',
        maxWidth: cardW - (wide ? 122 : 138),
      },
    );

    const closeBtn = node(cardNode, cardW / 2 - (wide ? 26 : 30), headerY + 4, 44, 44, 'btn:closeSeatMenu');
    circle(closeBtn, 0, 0, wide ? 15 : 18, THEME.panelSoft, 240, THEME.border, 1.5);
    drawIcon(closeBtn, 'close', 0, 0, wide ? 14 : 16, THEME.muted);
    onTap(closeBtn, () => this.setMenu(''));

    const giftY = hasHostRow ? (wide ? 7 : 10) : (wide ? -24 : -28);
    const giftCooling = this.giftCooldownUntil > Date.now();
    const canGift = Boolean(target.online) && !this.offline && !giftCooling;
    const tileW = wide ? 96 : 108;
    const tileH = wide ? 76 : 90;
    const tileStep = wide ? 104 : 116;

    GIFTS.forEach((gift, id) => {
      const tx = (id - 1) * tileStep;
      const tile = node(cardNode, tx, giftY, tileW, tileH, canGift ? `btn:gift${id}:${target.seat}` : `off:gift${id}:${target.seat}`);
      const face = rect(
        tile,
        0,
        0,
        tileW,
        tileH,
        canGift ? THEME.panelSoft : THEME.disabled,
        14,
        canGift ? 235 : 155,
        canGift ? THEME.border : THEME.borderSoft,
        1.5,
        canGift ? 200 : 120,
      );
      const art = drawGift(face, gift.id, 0, wide ? 11 : 14, wide ? 22 : 26);
      if (!canGift) setOpacity(art, 130);
      label(face, gift.label, 0, wide ? -20 : -24, wide ? 15 : 18, canGift ? THEME.text : THEME.muted, { bold: true });
      if (canGift) {
        onTap(
          tile,
          () => {
            if (this.tell('gift', { id, targetSeat: target.seat })) {
              this.giftCooldownUntil = Date.now() + 2000;
            }
            this.setMenu('');
          },
          { face },
        );
      }
    });

    let ticker: ((now: number) => void) | undefined;
    if (!target.online) {
      badge(cardNode, '离线暂不可互动', 0, giftY, {
        fill: THEME.bgDeep,
        textFill: THEME.muted,
        border: THEME.border,
        size: wide ? 15 : 18,
        height: wide ? 30 : 36,
        alpha: 235,
      });
    } else if (giftCooling) {
      const coolBadge = badge(cardNode, '', 0, giftY, {
        fill: THEME.bgDeep,
        textFill: THEME.goldBright,
        border: THEME.goldDim,
        size: wide ? 15 : 18,
        width: wide ? 132 : 152,
        height: wide ? 30 : 36,
        alpha: 235,
      });
      const coolLabel = coolBadge.getComponentInChildren(Label)!;
      ticker = (now: number) => {
        const sec = Math.max(1, Math.ceil((this.giftCooldownUntil - now) / 1000));
        coolLabel.string = `互动冷却 ${sec}s`;
      };
    }

    if (hasHostRow) {
      const divider = node(cardNode, 0, wide ? -44 : -50).addComponent(Graphics);
      divider.strokeColor = color(THEME.border, 110);
      divider.lineWidth = 1.5;
      divider.moveTo(-cardW / 2 + 22, 0);
      divider.lineTo(cardW / 2 - 22, 0);
      divider.stroke();

      const btnY = wide ? -78 : -92;
      const btnH = wide ? 44 : 54;
      const both = canTransfer && canKick;
      const btnW = both ? (cardW - 56) / 2 : cardW - 44;

      const drawHostBtn = (action: 'transferHost' | 'kick', text: string, confirmText: string, fill: string, x: number) => {
        const confirmed = menuState.confirm === action;
        button(cardNode, {
          name: `${action}:${target.seat}`,
          text: confirmed ? confirmText : text,
          x,
          y: btnY,
          width: btnW,
          height: btnH,
          radius: 13,
          size: wide ? 17 : 20,
          fill: confirmed ? THEME.primary : fill,
          border: confirmed ? THEME.goldBright : THEME.border,
          onClick: () => {
            if (!confirmed) {
              this.seatMenu = { seat: target.seat, confirm: action };
              this.render();
              return;
            }
            this.tell(action, { seat: target.seat });
            this.setMenu('');
          },
        });
      };

      if (canTransfer) {
        drawHostBtn('transferHost', '转让房主', '确认转让', THEME.secondary, both ? -(cardW - 44) / 4 : 0);
      }
      if (canKick) {
        drawHostBtn('kick', '移出房间', '确认移出', THEME.danger, both ? (cardW - 44) / 4 : 0);
      }
    }

    this.popIn(cardNode, 0.14);
    return ticker;
  }

  private playerName(seat: number) {
    return this.players().find((player) => player.seat === seat)?.nickname ?? `玩家${seat + 1}`;
  }

  private bubblePos(seat: number, wide: boolean, dx: number, dy: number): [number, number] {
    const { x, y, side } = this.slot(seat);
    if (side === 'self') return [x, y + (wide ? 82 : 98)];
    if (side === 'top') return [x + (wide ? 78 : 92), y - (wide ? 8 : 10)];
    return [side === 'right' ? x - dx : x + dx, y + dy];
  }

  private drawBubbleTail(
    parent: Node,
    seat: number,
    halfW: number,
    halfH: number,
    yOffset: number,
    hex: string,
    border: string,
  ) {
    const { side } = this.slot(seat);
    const tail = node(parent, 0, 0).addComponent(Graphics);
    tail.fillColor = color(hex, 246);
    tail.strokeColor = color(border, 235);
    tail.lineWidth = 2;
    if (side === 'self') {
      tail.moveTo(-7, -(halfH - 2));
      tail.lineTo(0, -(halfH + 10));
      tail.lineTo(7, -(halfH - 2));
    } else {
      const dir = side === 'right' ? 1 : -1;
      tail.moveTo(dir * (halfW - 2), yOffset + 7);
      tail.lineTo(dir * (halfW + 10), yOffset);
      tail.lineTo(dir * (halfW - 2), yOffset - 7);
    }
    tail.close();
    tail.fill();
    tail.stroke();
  }

  private showGift(seat: number, targetSeat: number, id: number) {
    const gift = GIFTS[id];
    if (!gift || document.hidden) return;
    const wide = this.isWide();
    const radius = wide ? 26 : 32;
    if (reducedMotion()) {
      const [bx, by] = this.bubblePos(targetSeat, wide, wide ? 58 : 70, wide ? 40 : 50);
      const badgeBox = circle(this.fx, bx, by, wide ? 32 : 40, '#0b2b20', 244, gift.accent, 2.5);
      drawGift(badgeBox, id, 0, 0, wide ? 22 : 27);
      tween(badgeBox).delay(1.4).call(() => {
        if (badgeBox.isValid) badgeBox.destroy();
      }).start();
      return;
    }
    const duration = 0.62;
    fly(
      this.fx,
      `gift:${id}:${radius}`,
      (parent) => drawGift(parent, id, 0, 0, radius),
      this.position(seat),
      this.position(targetSeat),
      duration,
      0,
      () => sfx.play('flip'),
      gift.spin,
    );
    tween(this.fx)
      .delay(duration)
      .call(() => {
        if (!isValid(this.fx, true) || document.hidden) return;
        const to = this.position(targetSeat);
        this.pulseSeat(targetSeat, gift.accent, 0.55);
        this.burstSparkles(to[0], to[1], id === 2 ? 10 : 8, gift.accent);
        sfx.play(gift.sfx);
        const pop = drawGift(this.fx, id, to[0], to[1], radius);
        pop.setScale(0.55, 0.55, 1);
        const op = setOpacity(pop, 255);
        tween(pop)
          .to(0.14, { scale: new Vec3(1.22, 1.22, 1) }, { easing: 'backOut' })
          .to(0.1, { scale: new Vec3(1, 1, 1) })
          .delay(0.42)
          .by(0.26, { position: new Vec3(0, 14, 0) }, { easing: 'quadOut' })
          .call(() => {
            if (pop.isValid) pop.destroy();
          })
          .start();
        tween(op).delay(0.66).to(0.26, { opacity: 0 }).start();
      })
      .start();
  }

  private showExpression(seat: number, id: number) {
    if (document.hidden) return;
    const expr = EXPRESSIONS[Math.abs(id) % EXPRESSIONS.length];
    const wide = this.isWide();
    const bubbleR = wide ? 38 : 46;
    const [bx, by] = this.bubblePos(seat, wide, wide ? 64 : 78, wide ? 42 : 52);

    const bubble = node(this.fx, bx, by, bubbleR * 2, bubbleR * 2, `bubble:expr:${expr.key}`);
    const shadow = node(bubble, 0, -4).addComponent(Graphics);
    shadow.fillColor = color('#000000', 85);
    shadow.circle(0, 0, bubbleR + 2);
    shadow.fill();
    this.drawBubbleTail(bubble, seat, bubbleR - 1, bubbleR - 1, -bubbleR * 0.25, '#0b2b20', expr.accent);
    circle(bubble, 0, 0, bubbleR, '#0b2b20', 244, expr.accent, 2.5);
    const face = drawExpression(bubble, expr.id, 0, wide ? 4 : 5, wide ? 27 : 33);
    badge(bubble, expr.label, 0, -(bubbleR - 4), {
      fill: THEME.bgDeep,
      textFill: expr.accent,
      border: expr.accent,
      size: wide ? 12 : 14,
      width: wide ? 48 : 56,
      height: wide ? 19 : 22,
      alpha: 245,
    });

    sfx.play(expr.sfx);
    if (reducedMotion()) {
      tween(bubble).delay(1.85).call(() => {
        if (bubble.isValid) bubble.destroy();
      }).start();
      return;
    }

    if (expr.motion === 'bounce' || expr.motion === 'pulse' || expr.motion === 'float') {
      this.burstSparkles(bx, by, 6, expr.accent);
    } else if (expr.motion === 'shake') {
      this.pulseSeat(seat, expr.accent, 0.48);
    }

    bubble.setScale(0.22, 0.22, 1);
    const op = setOpacity(bubble, 255);
    tween(bubble)
      .to(0.2, { scale: new Vec3(1.1, 1.1, 1) }, { easing: 'backOut' })
      .to(0.1, { scale: new Vec3(1, 1, 1) })
      .delay(1.25)
      .by(0.32, { position: new Vec3(0, 22, 0) }, { easing: 'quadOut' })
      .call(() => {
        if (bubble.isValid) bubble.destroy();
      })
      .start();
    tween(op).delay(1.55).to(0.32, { opacity: 0 }).start();

    switch (expr.motion) {
      case 'bounce':
        tween(face)
          .delay(0.22)
          .by(0.12, { position: new Vec3(0, 8, 0) }, { easing: 'quadOut' })
          .by(0.12, { position: new Vec3(0, -8, 0) }, { easing: 'quadIn' })
          .by(0.1, { position: new Vec3(0, 5, 0) }, { easing: 'quadOut' })
          .by(0.1, { position: new Vec3(0, -5, 0) }, { easing: 'quadIn' })
          .start();
        break;
      case 'chuckle':
        tween(face)
          .delay(0.2)
          .repeat(
            4,
            tween(face)
              .by(0.075, { position: new Vec3(0, 4, 0), angle: 4 })
              .by(0.075, { position: new Vec3(0, -4, 0), angle: -4 }),
          )
          .start();
        break;
      case 'tilt':
        tween(face)
          .delay(0.2)
          .to(0.22, { angle: -10, scale: new Vec3(1.06, 1.06, 1) }, { easing: 'backOut' })
          .delay(0.45)
          .to(0.2, { angle: 6 })
          .to(0.18, { angle: 0, scale: new Vec3(1, 1, 1) })
          .start();
        break;
      case 'shiver':
        tween(face)
          .delay(0.2)
          .repeat(
            5,
            tween(face)
              .by(0.06, { position: new Vec3(-2.5, -1, 0) })
              .by(0.06, { position: new Vec3(5, 0, 0) })
              .by(0.06, { position: new Vec3(-2.5, 1, 0) }),
          )
          .start();
        break;
      case 'shake':
        tween(face)
          .delay(0.18)
          .repeat(
            4,
            tween(face)
              .by(0.055, { position: new Vec3(-4.5, 0, 0), angle: -5 })
              .by(0.055, { position: new Vec3(9, 0, 0), angle: 10 })
              .by(0.055, { position: new Vec3(-4.5, 0, 0), angle: -5 }),
          )
          .start();
        break;
      case 'curious':
        tween(face)
          .delay(0.2)
          .to(0.25, { angle: 11, position: new Vec3(2, 5, 0) }, { easing: 'sineInOut' })
          .delay(0.45)
          .to(0.25, { angle: -4, position: new Vec3(0, 5, 0) }, { easing: 'sineInOut' })
          .to(0.2, { angle: 0 })
          .start();
        break;
      case 'pulse':
        tween(face)
          .delay(0.2)
          .repeat(
            3,
            tween(face)
              .to(0.15, { scale: new Vec3(1.13, 1.13, 1) }, { easing: 'quadOut' })
              .to(0.15, { scale: new Vec3(1, 1, 1) }, { easing: 'quadIn' }),
          )
          .start();
        break;
      case 'float':
        tween(face)
          .delay(0.2)
          .by(0.42, { position: new Vec3(0, 6, 0), angle: 4 }, { easing: 'sineInOut' })
          .by(0.42, { position: new Vec3(0, -6, 0), angle: -8 }, { easing: 'sineInOut' })
          .to(0.22, { angle: 0 })
          .start();
        break;
    }
  }

  private showChatBubble(seat: number, text: string) {
    if (document.hidden) return;
    const wide = this.isWide();
    const w = Math.max(wide ? 128 : 156, Math.min(wide ? 220 : 250, text.length * (wide ? 24 : 29) + 40));
    const h = wide ? 50 : 62;
    const [bx, by] = this.bubblePos(seat, wide, wide ? 64 + w / 2 - 20 : 72 + w / 2 - 20, wide ? 42 : 52);
    const bubble = node(this.fx, bx, by, w, h, 'bubble:chat');
    this.drawBubbleTail(bubble, seat, w / 2 - 1, h / 2 - 1, -h * 0.16, '#fdfaf0', THEME.gold);
    rect(bubble, 0, 0, w, h, '#fdfaf0', 22, 250, THEME.gold, 2.5);
    label(bubble, text, 0, 0, wide ? 21 : 25, THEME.bgDeep, { bold: true, maxWidth: w - 24 });
    sfx.play('tap');
    if (reducedMotion()) {
      tween(bubble).delay(1.85).call(() => {
        if (bubble.isValid) bubble.destroy();
      }).start();
      return;
    }
    bubble.setScale(0.24, 0.24, 1);
    const op = setOpacity(bubble, 255);
    tween(bubble)
      .to(0.22, { scale: new Vec3(1.06, 1.06, 1) }, { easing: 'backOut' })
      .to(0.1, { scale: new Vec3(1, 1, 1) })
      .delay(1.25)
      .by(0.32, { position: new Vec3(0, 22, 0) }, { easing: 'quadOut' })
      .call(() => {
        if (bubble.isValid) bubble.destroy();
      })
      .start();
    tween(op).delay(1.56).to(0.32, { opacity: 0 }).start();
  }
}
