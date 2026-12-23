import { sameCard, SPADE_3 } from '../shared/climbing';
import { nextSeat } from '../shared/hand';
import { analyzePdkPlay, canBeatPdk, findPdkBeatingPlays, PDK_PATTERN_NAMES } from '../shared/pdk-evaluate';
import type { Card, SettleMessage } from '../shared/protocol';
import { decodeCards } from '../widgets/pieces';
import { sfx } from '../widgets/sound';
import { badge, THEME, type ButtonOptions } from '../widgets/ui';
import { ClimbingView } from './climbing';
import type { DockStatus } from './table';

export class PdkView extends ClimbingView {
  protected override isTurnPhase(): boolean {
    return this.state?.phase === 'PLAYING';
  }

  protected override cardsPerPlayer(): number {
    return 16;
  }

  protected override topGameTag(): string {
    return '跑得快';
  }

  private nextIsSingle(seat: number): boolean {
    const seats = this.players().map((p) => p.seat);
    if (seats.length < 2) return false;
    const next = nextSeat(seats, seat);
    return this.players().find((p) => p.seat === next)?.cardCount === 1;
  }

  private mustContainSpade3(seat: number): boolean {
    return this.state.round === 0 && this.state.dealerSeat === seat;
  }

  private currentOptions() {
    const me = this.me();
    if (!me || !this.cards || this.state.phase !== 'PLAYING') {
      return { isLead: true, mustPlay: false, mustContainSpade3: false, mustPlayMaxSingle: false, hints: [] as Card[][] };
    }
    const isLead = this.state.lastPlaySeat === -1 || this.state.lastPlaySeat === me.seat;
    const mustContainSpade3 = this.mustContainSpade3(me.seat);
    const mustPlayMaxSingle = this.nextIsSingle(me.seat);
    const target = isLead ? null : analyzePdkPlay(decodeCards(this.state.lastPlay ?? []));
    const hints = findPdkBeatingPlays(this.cards, target, {
      mustContain: mustContainSpade3 ? SPADE_3 : undefined,
      nextPlayerSingle: mustPlayMaxSingle,
    });
    return {
      isLead,
      mustPlay: isLead || hints.length > 0,
      mustContainSpade3,
      mustPlayMaxSingle,
      hints,
    };
  }

  protected override validateSelection(cards: Card[]): { valid: boolean; label: string } {
    const me = this.me();
    if (!me || !this.cards) return { valid: false, label: '' };
    const isLead = this.state.lastPlaySeat === -1 || this.state.lastPlaySeat === me.seat;
    if (this.mustContainSpade3(me.seat) && !cards.some((c) => sameCard(c, SPADE_3))) {
      return { valid: false, label: '首手必须包含 ♠3' };
    }
    const isLastHand = cards.length === this.cards.length;
    const pattern = analyzePdkPlay(cards, isLead && isLastHand);
    if (!pattern) return { valid: false, label: '不是合法牌型' };
    if (!isLead) {
      const target = analyzePdkPlay(decodeCards(this.state.lastPlay ?? []));
      if (!target || !canBeatPdk(pattern, target)) {
        return { valid: false, label: '打不过上家' };
      }
    }
    if (pattern.type === 'SINGLE' && this.nextIsSingle(me.seat)) {
      const maxCardWeight = Math.max(
        ...this.cards.map((c) => (c.rank === 2 ? 15 : c.rank)),
      );
      const playedWeight = cards[0].rank === 2 ? 15 : cards[0].rank;
      if (playedWeight < maxCardWeight) {
        return { valid: false, label: '下家报单，出单须顶大' };
      }
    }
    return { valid: true, label: PDK_PATTERN_NAMES[pattern.type] };
  }

  protected override computeHints(): Card[][] {
    return this.currentOptions().hints;
  }

  protected override canPass(): boolean {
    const opts = this.currentOptions();
    return this.state.phase === 'PLAYING' && !opts.isLead && !opts.mustPlay;
  }

  protected override specialPlayBanner(previous: any, state: any) {
    const lastCodes: number[] = state.lastPlay ?? [];
    if (
      state.lastPlaySeat === -1 ||
      (state.lastPlaySeat === previous.lastPlaySeat &&
        JSON.stringify(lastCodes) === JSON.stringify(previous.lastPlay ?? []))
    ) {
      return null;
    }
    const pattern = analyzePdkPlay(decodeCards(lastCodes), false);
    if (!pattern) return null;
    if (pattern.type === 'BOMB') {
      return { text: '炸 弹 ！ +20', color: THEME.coral, sfx: 'bomb' as const };
    }
    if (pattern.type === 'AIRPLANE_TWO') {
      return { text: '飞 机', color: THEME.goldBright, sfx: 'plane' as const };
    }
    if (pattern.type === 'STRAIGHT') {
      return { text: '顺 子', color: THEME.gold, sfx: 'play' as const };
    }
    if (pattern.type === 'STRAIGHT_PAIR') {
      return { text: '连 对', color: THEME.gold, sfx: 'play' as const };
    }
    return null;
  }

  protected override renderCenterExtra(waiting: boolean, potX: number, potY: number, wide: boolean) {
    const { phase, round, turnSeat, multiplier = 0 } = this.state;
    const me = this.me();
    const myTurn = phase === 'PLAYING' && turnSeat === me?.seat;
    const mustS3 = myTurn && this.mustContainSpade3(me.seat);
    const mustMax = myTurn && this.nextIsSingle(me.seat);
    const key = waiting ? null : [phase, round, mustS3, mustMax, multiplier];
    this.part(this.center, 'pdk-info', key, (layer) => {
      if (waiting) return;
      const text = mustS3
        ? '首手必含 ♠3'
        : mustMax
          ? '下家报单 · 出单须顶大'
          : `16 张跑得快 · 炸弹 ${multiplier}`;
      const urgent = mustS3 || mustMax;
      badge(layer, text, potX, potY, {
        fill: urgent ? '#5e211b' : THEME.panel,
        textFill: THEME.goldBright,
        border: urgent ? THEME.goldBright : THEME.goldDim,
        size: wide ? 17 : 19,
        width: Math.max(wide ? 236 : 260, text.length * 19 + 46),
        height: wide ? 36 : 42,
        alpha: 230,
      });
    });
  }

  protected override actionBar(
    me: any,
    myTurn: boolean,
    wide: boolean,
  ): { status: DockStatus; buttons: ButtonOptions[] } {
    const { phase, turnSeat } = this.state;
    const turnPlayer = this.players().find((p) => p.seat === turnSeat);
    const status: DockStatus = { text: '', fill: THEME.muted };

    if (phase === 'DEALING') {
      return { status: this.idleDockStatus('正在发牌…', wide), buttons: [] };
    }
    if (phase === 'SETTLING') {
      return { status: this.idleDockStatus('本局结算中…', wide, true), buttons: [] };
    }
    if (!myTurn) {
      return {
        status: this.idleDockStatus(`等待 ${turnPlayer?.nickname ?? '对手'} 出牌…`, wide),
        buttons: [],
      };
    }

    const opts = this.currentOptions();
    const sel = this.selectedCards();
    const check = sel.length > 0 ? this.validateSelection(sel) : { valid: false, label: '' };
    const noBeat = !opts.isLead && !opts.mustPlay;
    status.text = noBeat
      ? '没有大过上家的牌，请点要不起'
      : sel.length > 0
        ? check.label || '请选择合法牌型'
        : opts.mustContainSpade3
          ? '轮到你首出（必须含 ♠3）'
          : opts.mustPlayMaxSingle
            ? '下家报单，出单张须顶最大'
            : '轮到你出牌';
    status.fill = sel.length > 0 && !check.valid ? THEME.coral : THEME.goldBright;

    const actions = [
      {
        name: 'pass',
        text: noBeat ? '要不起' : '不出',
        subtext: !opts.isLead && opts.mustPlay ? '有牌必出' : undefined,
        hotkey: 'P',
        fill: noBeat ? THEME.primary : THEME.panelSoft,
        border: noBeat ? THEME.goldBright : THEME.border,
        enabled: noBeat,
        onClick: () => {
          sfx.play('pass');
          this.play('pass');
        },
      },
      {
        name: 'clear',
        text: '重选',
        hotkey: 'Esc',
        fill: THEME.panelSoft,
        border: THEME.border,
        enabled: sel.length > 0,
        onClick: () => this.clearSelection(),
      },
      {
        name: 'hint',
        text: '提示',
        hotkey: 'H',
        fill: THEME.secondary,
        border: THEME.border,
        enabled: opts.hints.length > 0,
        onClick: () => this.cycleHint(),
      },
      {
        name: 'play',
        text: '出牌',
        subtext: check.valid ? check.label : undefined,
        hotkey: 'Space',
        fill: THEME.primary,
        border: THEME.goldBright,
        enabled: check.valid,
        onClick: () => this.playSelected(),
      },
    ];
    return {
      status,
      buttons: actions.map((act, i) => ({
        ...act,
        x: (i - 1.5) * (wide ? 170 : 172),
        y: wide ? -10 : -14,
        width: wide ? 160 : 158,
        height: wide ? 56 : 86,
        radius: 14,
        size: wide ? 22 : 27,
        subSize: wide ? 14 : 17,
      })),
    };
  }

  protected override settleSummary(msg: SettleMessage): string {
    const meta = msg.meta;
    const parts = ['本局获胜'];
    if (meta?.fullShutSeats?.length) parts.push(`全关×${meta.fullShutSeats.length}`);
    if (meta?.bombCount) parts.push(`炸弹×${meta.bombCount}`);
    return parts.join(' · ');
  }

  protected override ruleLines(): { text: string; highlight?: boolean }[] {
    return [
      { text: '牌组人数：固定 3 人，48 张（去 ♥2/♣2/♦2/♠A），每人 16 张' },
      { text: '先手规则：每局持有 ♠3 者先出，首手必须包含 ♠3' },
      { text: '特殊规则：有牌必出；下家报单时出单张须顶最大；2 连对可出', highlight: true },
      { text: '计分结算：剩 1 张不扣分，16 张全关双倍扣 32；炸弹现结 ±10/家' },
      { text: '超时托管：离线超 60 秒进入托管自动出牌，重连立即解除' },
    ];
  }
}
