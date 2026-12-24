import { Graphics, Node, tween, Vec3, type EventTouch, UITransform } from 'cc';
import { encodeCard, type Card, type SettleMessage } from '../shared/protocol';
import { getViewport } from '../widgets/layout';
import { card, decodeCards } from '../widgets/pieces';
import { sfx } from '../widgets/sound';
import {
  badge,
  color,
  label,
  node,
  onTap,
  panel,
  rect,
  reducedMotion,
  setOpacity,
  THEME,
} from '../widgets/ui';
import {
  TableView,
  type DockStatus,
  type SeatCards,
  type SeatSide,
  type SeatSlot,
  type TableActions,
} from './table';

interface CardLayoutItem {
  code: number;
  value: Card;
  x: number;
  y: number;
  w: number;
  h: number;
  row: number;
  node: Node;
  highlight: Node;
}

export abstract class ClimbingView extends TableView {
  protected readonly playLayer: Node;
  protected cardsHandNo = 0;
  protected selectedCodes = new Set<number>();
  protected hintIndex = -1;
  protected lastHints: Card[][] = [];
  private cardItems: CardLayoutItem[] = [];
  private alertedSeats = new Set<number>();
  private drawnPlayKey = '';
  private drawnHandSig = '';
  private dragStartIdx = -1;
  private dragCurrIdx = -1;
  private dragFinger: number | null | undefined;
  private dragMoved = false;

  constructor(root: Node, actions: TableActions) {
    super(root, actions);
    this.playLayer = node(root, 0, 0, 0, 0, 'layer-play');
    this.playLayer.setSiblingIndex(this.stage.getSiblingIndex() + 1);
  }

  protected override minPlayers(): number {
    return 3;
  }

  protected override maxSeats(): number {
    return 3;
  }

  protected override showPot(): boolean {
    return false;
  }

  protected override showDealerPuck(): boolean {
    return false;
  }

  protected override cardsPerPlayer(): number {
    return 17;
  }

  protected override isSameTurnPhase(phase: string): boolean {
    return phase === 'PLAYING' || phase === 'BIDDING';
  }

  protected override dockWidth(wide: boolean): number {
    return wide ? 720 : 734;
  }

  protected override emojiPos(wide: boolean): [number, number] {
    return wide ? [418, -310] : [306, -442 - getViewport().edge];
  }

  protected override slot(seat: number): SeatSlot {
    const me = this.me();
    if (this.isWide() && seat === (me?.seat ?? 0)) {
      return { x: -590, y: -304, side: 'self' };
    }
    return super.slot(seat);
  }

  protected isLandlordSelf(): boolean {
    return false;
  }

  protected idleDockStatus(text: string, wide: boolean, highlight = false): DockStatus {
    return {
      text,
      fill: highlight ? THEME.goldBright : THEME.muted,
      y: 0,
      size: wide ? 21 : 25,
      bold: highlight,
    };
  }

  protected override potPos(): [number, number] {
    return this.isWide() ? [0, 212] : [0, 444 + getViewport().edge];
  }

  protected override handY(): number {
    return this.isWide() ? -172 : -292 - getViewport().edge;
  }

  /**
   * Counter-clockwise Chinese climbing seating:
   * opponents[0] (next player clockwise in server order) goes RIGHT;
   * opponents[1] (previous player) goes LEFT.
   */
  protected override opponentSlots(count: number, wide: boolean): SeatSlot[] {
    if (wide) {
      const right: SeatSlot = { x: 506, y: 82, side: 'right' };
      const left: SeatSlot = { x: -506, y: 82, side: 'left' };
      return count === 1 ? [right] : [right, left];
    }
    const right: SeatSlot = { x: 268, y: 296, side: 'right' };
    const left: SeatSlot = { x: -268, y: 296, side: 'left' };
    return count === 1 ? [right] : [right, left];
  }

  override resync() {
    this.cardsHandNo = 0;
    this.selectedCodes.clear();
    this.hintIndex = -1;
    this.lastHints = [];
    this.alertedSeats.clear();
    this.drawnPlayKey = '';
    this.drawnHandSig = '';
    this.cardItems = [];
    this.playLayer.destroyAllChildren();
    super.resync();
  }

  override refresh() {
    this.drawnPlayKey = '';
    this.drawnHandSig = '';
    super.refresh();
  }

  override relayout() {
    this.drawnPlayKey = '';
    this.drawnHandSig = '';
    super.relayout();
  }

  protected override onHandChanged(handNo: number) {
    if (this.cardsHandNo !== handNo) {
      this.cards = null;
      this.selectedCodes.clear();
    }
    this.hintIndex = -1;
    this.lastHints = [];
    this.alertedSeats.clear();
    this.settle = null;
    this.foldConfirmUntil = 0;
  }

  protected override onStateChanged(previous: any, state: any) {
    if (!previous || previous.turnSeq !== state.turnSeq) {
      this.hintIndex = -1;
      this.lastHints = [];
    }
    const me = this.me();
    for (const p of this.players()) {
      if (p.seat === me?.seat || p.cardCount > 2 || p.cardCount === 0) continue;
      if (state.phase === 'PLAYING' && !this.alertedSeats.has(p.seat)) {
        this.alertedSeats.add(p.seat);
        sfx.play('alert');
      }
    }
  }

  protected override onGameMessage(type: string, payload: any): boolean {
    if (type === 'hand') {
      const nextCards: Card[] = payload.cards ?? [];
      this.cards = nextCards;
      this.cardsHandNo = payload.handNo ?? this.state?.handNo ?? 0;
      const alive = new Set(nextCards.map(encodeCard));
      const kept = new Set<number>();
      this.selectedCodes.forEach((code) => {
        if (alive.has(code)) kept.add(code);
      });
      this.selectedCodes = kept;
      this.hintIndex = -1;
      this.lastHints = [];
      this.render();
      return true;
    }
    return false;
  }

  protected selectedCards(): Card[] {
    if (!this.cards) return [];
    return this.cards.filter((c) => this.selectedCodes.has(encodeCard(c)));
  }

  protected clearSelection() {
    if (this.selectedCodes.size === 0) return;
    this.selectedCodes.clear();
    this.updateSelectionVisuals();
    this.render();
  }

  protected cycleHint() {
    if (!this.lastHints.length) {
      this.lastHints = this.computeHints();
      this.hintIndex = -1;
    }
    if (!this.lastHints.length) {
      this.toast('没有牌能大过上家');
      return;
    }
    this.hintIndex = (this.hintIndex + 1) % this.lastHints.length;
    const next = this.lastHints[this.hintIndex];
    this.selectedCodes = new Set(next.map(encodeCard));
    sfx.play('tap');
    this.updateSelectionVisuals();
    this.render();
  }

  protected playSelected() {
    const sel = this.selectedCards();
    if (sel.length === 0) {
      this.toast('请先选择要出的牌');
      return;
    }
    const check = this.validateSelection(sel);
    if (!check.valid) {
      this.toast(check.label || '出牌不符合规则');
      return;
    }
    this.selectedCodes.clear();
    this.play('play', { cards: sel.map(encodeCard) });
  }

  protected abstract validateSelection(cards: Card[]): { valid: boolean; label: string };
  protected abstract computeHints(): Card[][];
  protected abstract canPass(): boolean;
  protected abstract specialPlayBanner(
    previous: any,
    state: any,
  ): { text: string; color: string; sfx: 'bomb' | 'rocket' | 'plane' | 'play' } | null;

  protected override beforeRender() {
    this.renderPlayedPiles();
  }

  protected override seatBetAmount(_player: any): number {
    return 0;
  }

  protected override seatStatusBadge(player: any, wide: boolean) {
    if (!player.online) return super.seatStatusBadge(player, wide);
    if (player.trustee) {
      return {
        text: '托管中',
        fill: '#47300d',
        textFill: THEME.goldBright,
        border: THEME.gold,
        size: wide ? 14 : 17,
        height: wide ? 24 : 28,
      };
    }
    return null;
  }

  protected override seatCards(player: any): SeatCards {
    const { phase } = this.state;
    const shown = this.settle?.hands.find((h) => h.seat === player.seat)?.cards;
    if (shown && shown.length > 0) return { shown };
    return {
      backs: phase !== 'WAITING' && phase !== 'ENDED' && player.cardCount > 0,
    };
  }

  protected override drawSeatCards(
    layer: Node,
    { shown, backs, open }: SeatCards,
    side: SeatSide,
    _y: number,
    wide: boolean,
  ) {
    if (open?.length) {
      // Keep the open hand above played cards and fan each row left-to-right so ranks stay visible.
      const cards = decodeCards(open);
      const cw = 40;
      const gap = 24;
      const perRow = 10;
      const fromLeft = side === 'left';
      for (let i = 0; i < cards.length; i++) {
        const col = i % perRow;
        const rowStart = i - col;
        const rowLength = Math.min(perRow, cards.length - rowStart);
        const x = fromLeft ? 92 + col * gap : -92 - (rowLength - 1 - col) * gap;
        const y = (wide ? 130 : 24) - (rowStart / perRow) * 60;
        card(layer, x, y, cw, cards[i], 0, { cornerOnly: true });
      }
      return;
    }
    if (shown && shown.length > 0) {
      const dir = side === 'left' ? 1 : -1;
      const cw = wide ? 44 : 46;
      const step = wide ? 22 : 21;
      const perRow = Math.min(8, shown.length);
      const startX = dir * (wide ? 92 : 90);
      shown.forEach((c, i) => {
        const row = Math.floor(i / perRow);
        const col = i % perRow;
        const cx = startX + dir * col * step;
        const cy = (row === 0 ? 18 : -28);
        card(layer, cx, cy, cw, c, 0, { cornerOnly: true });
      });
      return;
    }
    if (!backs) return;
    const seatPlayer = this.players().find((p) => this.slot(p.seat).side === side);
    const count: number = seatPlayer?.cardCount ?? 0;
    const cx = side === 'left' ? (wide ? 78 : 80) : wide ? -78 : -80;
    const urgent = count > 0 && count <= 2 && this.state.phase === 'PLAYING';
    const cw = wide ? 40 : 44;
    // Slight layered back card underneath gives tactile deck thickness.
    card(layer, cx + (side === 'left' ? -5 : 5), 1, cw);
    const stack = card(layer, cx, 5, cw);
    const pill = rect(
      stack,
      0,
      0,
      wide ? 34 : 38,
      wide ? 28 : 32,
      urgent ? '#8f1d1d' : '#081e16',
      10,
      238,
      urgent ? THEME.goldBright : THEME.gold,
      2,
    );
    label(pill, String(count), 0, 0, wide ? 20 : 23, urgent ? THEME.goldBright : THEME.text, {
      bold: true,
    });
    if (urgent) {
      badge(layer, count === 1 ? '报单!' : '报双!', cx, -(wide ? 34 : 38), {
        fill: '#8f1d1d',
        textFill: THEME.goldBright,
        border: THEME.goldBright,
        size: wide ? 12 : 13,
        width: wide ? 50 : 54,
        height: wide ? 20 : 22,
      });
      if (!reducedMotion()) {
        tween(pill)
          .repeatForever(
            tween(pill)
              .to(0.42, { scale: new Vec3(1.16, 1.16, 1) })
              .to(0.42, { scale: new Vec3(1, 1, 1) }),
          )
          .start();
      }
    }
  }

  private renderPlayedPiles() {
    const { phase, handNo } = this.state;
    const wide = this.isWide();
    const players = this.players();
    const key = JSON.stringify([
      wide,
      phase,
      handNo,
      players.map((p) => [p.seat, p.passed, p.lastPlayed]),
    ]);
    if (key === this.drawnPlayKey) return;
    this.drawnPlayKey = key;
    this.playLayer.destroyAllChildren();
    if (phase === 'WAITING' || phase === 'ENDED') return;

    const me = this.me();
    for (const p of players) {
      const side = this.slot(p.seat).side;
      const isMe = p.seat === me?.seat;
      const pileX = isMe ? 0 : side === 'left' ? (wide ? -246 : -148) : wide ? 246 : 148;
      const pileY = isMe ? (wide ? 14 : -10) : wide ? 54 : 116;

      if (p.passed) {
        badge(this.playLayer, '不出', pileX, pileY, {
          fill: '#1e2c26',
          textFill: THEME.muted,
          border: THEME.border,
          size: wide ? 20 : 22,
          width: wide ? 86 : 92,
          height: wide ? 36 : 40,
          alpha: 225,
        });
        continue;
      }

      const codes: number[] = p.lastPlayed ?? [];
      if (!codes.length) continue;
      const cards = decodeCards(codes);
      const cw = wide ? 54 : 56;
      const maxSpan = isMe ? (wide ? 620 : 520) : wide ? 290 : 220;
      const step = Math.min(wide ? 30 : 29, cards.length > 1 ? maxSpan / (cards.length - 1) : 30);
      const startX = pileX - ((cards.length - 1) * step) / 2;
      cards.forEach((c, i) => {
        card(this.playLayer, startX + i * step, pileY, cw, c, 0, { cornerOnly: true });
      });
    }
  }

  protected override renderHand() {
    const wide = this.isWide();
    const hy = this.handY();
    const me = this.me();
    const visible = Boolean(
      me &&
        this.state.phase !== 'WAITING' &&
        this.state.phase !== 'ENDED' &&
        this.cards &&
        this.cards.length > 0,
    );
    const landlordSelf = this.isLandlordSelf();
    const sig = visible
      ? JSON.stringify([wide, hy, landlordSelf, this.cards!.map(encodeCard)])
      : '';
    if (sig === this.drawnHandSig) {
      this.updateSelectionVisuals();
      return;
    }
    this.drawnHandSig = sig;
    this.drawnHand = sig;
    this.cardItems = [];
    this.hand.destroyAllChildren();
    if (!visible) return;

    const cards = this.cards!;
    const n = cards.length;

    // Build rows: landscape always 1 row; portrait splits >12 cards into 2 rows for easy tapping.
    const rows: { cards: Card[]; y: number; w: number; step: number; rowIdx: number }[] = [];
    if (wide) {
      const w = 86;
      const step = Math.max(40, Math.min(60, n > 1 ? 880 / (n - 1) : 60));
      rows.push({ cards, y: hy, w, step, rowIdx: 0 });
    } else if (n <= 12) {
      const w = 92;
      const step = Math.max(48, Math.min(64, n > 1 ? 580 / (n - 1) : 64));
      rows.push({ cards, y: hy + 20, w, step, rowIdx: 0 });
    } else {
      const topCount = Math.min(10, Math.ceil(n / 2));
      const topCards = cards.slice(0, topCount);
      const botCards = cards.slice(topCount);
      const w = 88;
      const topStep = Math.max(54, Math.min(64, topCards.length > 1 ? 576 / (topCards.length - 1) : 64));
      const botStep = Math.max(54, Math.min(64, botCards.length > 1 ? 576 / (botCards.length - 1) : 64));
      rows.push({ cards: topCards, y: hy + 68, w, step: topStep, rowIdx: 0 });
      rows.push({ cards: botCards, y: hy - 6, w, step: botStep, rowIdx: 1 });
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const row of rows) {
      const h = row.w * 1.42;
      const startX = -((row.cards.length - 1) * row.step) / 2;
      row.cards.forEach((value, idx) => {
        const cx = startX + idx * row.step;
        const code = encodeCard(value);
        const cardNode = card(this.hand, cx, row.y, row.w, value);
        if (landlordSelf && row.rowIdx === 0 && idx === row.cards.length - 1) {
          badge(cardNode, '地主', row.w * 0.2, h * 0.36, {
            fill: '#8e221b',
            textFill: THEME.goldBright,
            border: THEME.gold,
            size: 11,
            width: 36,
            height: 18,
          });
        }
        const hl = rect(cardNode, 0, 0, row.w, h, THEME.gold, 8, 0, THEME.goldBright, 3);
        hl.active = false;
        this.cardItems.push({
          code,
          value,
          x: cx,
          y: row.y,
          w: row.w,
          h,
          row: row.rowIdx,
          node: cardNode,
          highlight: hl,
        });
        minX = Math.min(minX, cx - row.w / 2);
        maxX = Math.max(maxX, cx + row.w / 2);
        minY = Math.min(minY, row.y - h / 2);
        maxY = Math.max(maxY, row.y + h / 2 + 30);
      });
    }

    // Touch-drag multi-select hit area spanning all card rows.
    const hitW = maxX - minX + 24;
    const hitH = maxY - minY + 16;
    const hitX = (minX + maxX) / 2;
    const hitY = (minY + maxY) / 2;
    const hit = node(this.hand, hitX, hitY, hitW, hitH, 'hand-touch');
    const ui = hit.getComponent(UITransform)!;

    const findHitIndex = (event: EventTouch): number => {
      const loc = event.getUILocation();
      const local = ui.convertToNodeSpaceAR(new Vec3(loc.x, loc.y, 0));
      const wx = local.x + hitX;
      const wy = local.y + hitY;
      // Check from topmost drawn card backwards.
      for (let i = this.cardItems.length - 1; i >= 0; i--) {
        const it = this.cardItems[i];
        const lift = this.selectedCodes.has(it.code) ? 26 : 0;
        const left = it.x - it.w / 2;
        const right = it.x + it.w / 2;
        const bottom = it.y + lift - it.h / 2;
        const top = it.y + lift + it.h / 2;
        if (wx >= left && wx <= right && wy >= bottom && wy <= top) return i;
      }
      return -1;
    };

    hit.on(Node.EventType.TOUCH_START, (event: EventTouch) => {
      if (this.dragFinger !== undefined) return;
      const idx = findHitIndex(event);
      if (idx === -1) {
        this.clearSelection();
        return;
      }
      sfx.unlock();
      this.dragFinger = event.getID();
      this.dragStartIdx = idx;
      this.dragCurrIdx = idx;
      this.dragMoved = false;
      this.updateSelectionVisuals();
    });

    hit.on(Node.EventType.TOUCH_MOVE, (event: EventTouch) => {
      if (this.dragFinger === undefined || event.getID() !== this.dragFinger) return;
      const idx = findHitIndex(event);
      if (idx === -1 || idx === this.dragCurrIdx) return;
      this.dragCurrIdx = idx;
      this.dragMoved = true;
      this.updateSelectionVisuals();
    });

    const endDrag = (event: EventTouch) => {
      if (this.dragFinger === undefined || event.getID() !== this.dragFinger) return;
      const lo = Math.min(this.dragStartIdx, this.dragCurrIdx);
      const hi = Math.max(this.dragStartIdx, this.dragCurrIdx);
      this.dragFinger = undefined;
      this.dragStartIdx = -1;
      this.dragCurrIdx = -1;
      if (lo >= 0 && hi >= lo) {
        for (let i = lo; i <= hi; i++) {
          const code = this.cardItems[i].code;
          if (this.selectedCodes.has(code)) this.selectedCodes.delete(code);
          else this.selectedCodes.add(code);
        }
        sfx.play('tap');
      }
      this.dragMoved = false;
      this.updateSelectionVisuals();
      this.render();
    };
    hit.on(Node.EventType.TOUCH_END, endDrag);
    hit.on(Node.EventType.TOUCH_CANCEL, () => {
      this.dragFinger = undefined;
      this.dragStartIdx = -1;
      this.dragCurrIdx = -1;
      this.dragMoved = false;
      this.updateSelectionVisuals();
    });
    onTap(hit, () => {}, { scale: false, silent: true });

    this.updateSelectionVisuals();
  }

  private updateSelectionVisuals() {
    const dragging = this.dragFinger !== undefined && this.dragStartIdx >= 0;
    const lo = dragging ? Math.min(this.dragStartIdx, this.dragCurrIdx) : -1;
    const hi = dragging ? Math.max(this.dragStartIdx, this.dragCurrIdx) : -1;
    for (let i = 0; i < this.cardItems.length; i++) {
      const it = this.cardItems[i];
      const sel = this.selectedCodes.has(it.code);
      const preview = dragging && i >= lo && i <= hi;
      const lift = sel ? 26 : 0;
      it.node.setPosition(it.x, it.y + lift);
      it.highlight.active = sel || preview;
      if (it.highlight.active) {
        const g = it.highlight.getComponent(Graphics);
        if (g) {
          g.clear();
          g.fillColor = color(THEME.gold, preview ? 75 : 22);
          g.roundRect(-it.w / 2, -it.h / 2, it.w, it.h, Math.max(4, it.w * 0.095));
          g.fill();
          g.strokeColor = color(THEME.goldBright, 220);
          g.lineWidth = preview ? 3.5 : 2.5;
          g.roundRect(-it.w / 2, -it.h / 2, it.w, it.h, Math.max(4, it.w * 0.095));
          g.stroke();
        }
      }
    }
  }

  protected override handleGameKey(code: string, key: string, me: any): boolean {
    if (this.state.phase !== 'PLAYING' || this.state.turnSeat !== me.seat) return false;
    const lower = key.toLowerCase();
    if (key === 'Escape') {
      this.clearSelection();
      return true;
    }
    if (lower === 'h') {
      sfx.unlock();
      this.cycleHint();
      return true;
    }
    if (lower === 'p' && this.canPass()) {
      sfx.unlock();
      sfx.play('pass');
      this.play('pass');
      return true;
    }
    if (code === 'Space' || key === 'Enter') {
      sfx.unlock();
      this.playSelected();
      return true;
    }
    return false;
  }

  protected override animateAction(previous: any, state: any) {
    if (state.phase !== 'PLAYING') return;
    const banner = this.specialPlayBanner(previous, state);
    if (banner) {
      sfx.play(banner.sfx);
      this.showCenterBanner(banner.text, banner.color);
      return;
    }
    const lastChanged =
      state.lastPlaySeat !== -1 &&
      (state.lastPlaySeat !== previous.lastPlaySeat ||
        JSON.stringify(state.lastPlay) !== JSON.stringify(previous.lastPlay));
    if (lastChanged) {
      sfx.play('play');
      return;
    }
    const anyPass = this.players().some((p) => {
      const prev = previous.players?.[String(p.seat)];
      return prev && p.passed && !prev.passed;
    });
    if (anyPass) sfx.play('pass');
  }

  protected showCenterBanner(text: string, hex: string) {
    if (document.hidden) return;
    const wide = this.isWide();
    const y = wide ? 86 : 168;
    const box = panel(this.fx, 0, y, Math.max(220, text.length * 46 + 90), wide ? 68 : 80, {
      fill: '#231315',
      alpha: 245,
      radius: 36,
      border: hex,
      borderAlpha: 240,
    });
    label(box, text, 0, 0, wide ? 34 : 40, hex, { bold: true });
    if (reducedMotion()) {
      tween(box).delay(1.1).call(() => box.destroy()).start();
      return;
    }
    box.setScale(0.45, 0.45, 1);
    const op = setOpacity(box, 255);
    tween(box)
      .to(0.18, { scale: new Vec3(1.12, 1.12, 1) }, { easing: 'backOut' })
      .to(0.1, { scale: new Vec3(1, 1, 1) })
      .delay(0.7)
      .by(0.28, { position: new Vec3(0, 22, 0) })
      .call(() => box.destroy())
      .start();
    tween(op).delay(0.98).to(0.28, { opacity: 0 }).start();
  }

  protected settleSummary(_msg: SettleMessage): string {
    return '本局结束';
  }

  protected override showWin(msg: SettleMessage) {
    if (document.hidden) return;
    const mySeat = this.me()?.seat;
    const myDelta = msg.deltas.find((d) => d.seat === mySeat)?.delta ?? 0;
    sfx.play(myDelta >= 0 ? 'win' : 'fold');
    if (reducedMotion()) return;
    const wide = this.isWide();
    const y = wide ? 118 : 260;
    const summary = this.settleSummary(msg);
    const deltaText = myDelta > 0 ? `+${myDelta}` : String(myDelta);
    const contentWidth = Math.max(wide ? 300 : 340, (summary.length + deltaText.length) * 24 + 90);
    const width = Math.min(700, contentWidth);
    const ribbon = panel(
      this.fx,
      0,
      y,
      width,
      wide ? 64 : 74,
      {
        fill: myDelta >= 0 ? '#5c2118' : '#1d2723',
        alpha: 248,
        radius: 34,
        border: myDelta >= 0 ? THEME.goldBright : THEME.coral,
        borderAlpha: 240,
      },
    );
    label(
      ribbon,
      `${summary}  ${deltaText}`,
      0,
      0,
      wide ? 26 : 30,
      myDelta >= 0 ? THEME.goldBright : THEME.coral,
      { bold: true, maxWidth: contentWidth > width ? width - 30 : undefined },
    );
    if (myDelta > 0) this.burstSparkles(0, y, 16, THEME.goldBright);
    ribbon.setScale(0.6, 0.6, 1);
    const op = setOpacity(ribbon, 255);
    tween(ribbon)
      .to(0.24, { scale: new Vec3(1.06, 1.06, 1) }, { easing: 'backOut' })
      .to(0.12, { scale: new Vec3(1, 1, 1) })
      .delay(2.2)
      .by(0.35, { position: new Vec3(0, 18, 0) })
      .call(() => ribbon.destroy())
      .start();
    tween(op).delay(2.55).to(0.35, { opacity: 0 }).start();
  }
}
