import { Graphics, Node } from 'cc';
import { analyzeDdzPlay, DDZ_PATTERN_NAMES, findDdzBeatingPlays } from '../shared/ddz-evaluate';
import type { Card, SettleMessage } from '../shared/protocol';
import { card, decodeCards } from '../widgets/pieces';
import { sfx } from '../widgets/sound';
import { badge, color, node, panel, THEME, type ButtonOptions } from '../widgets/ui';
import { ClimbingView } from './climbing';
import type { DockStatus } from './table';

export class DdzView extends ClimbingView {
  protected override isTurnPhase(): boolean {
    const p = this.state?.phase;
    return p === 'BIDDING' || p === 'PLAYING';
  }

  protected override cardsPerPlayer(): number {
    return 17;
  }

  protected override topGameTag(): string {
    return '斗地主';
  }

  protected override isLandlordSelf(): boolean {
    return this.state?.phase !== 'WAITING' && this.state?.landlordSeat === this.me()?.seat;
  }

  protected override onGameMessage(type: string, payload: any): boolean {
    if (type === 'redeal') {
      sfx.play('deal');
      this.toast('无人叫分，重新发牌');
      return true;
    }
    return super.onGameMessage(type, payload);
  }

  protected override validateSelection(cards: Card[]): { valid: boolean; label: string } {
    const isLead =
      this.state.lastPlaySeat === -1 || this.state.lastPlaySeat === this.me()?.seat;
    const target = isLead ? null : analyzeDdzPlay(decodeCards(this.state.lastPlay ?? []));
    const pattern = analyzeDdzPlay(cards, target);
    if (!pattern) return { valid: false, label: isLead ? '不是合法牌型' : '打不过上家' };
    return { valid: true, label: DDZ_PATTERN_NAMES[pattern.type] };
  }

  protected override computeHints(): Card[][] {
    if (!this.cards || !this.cards.length) return [];
    const isLead =
      this.state.lastPlaySeat === -1 || this.state.lastPlaySeat === this.me()?.seat;
    const target = isLead ? null : analyzeDdzPlay(decodeCards(this.state.lastPlay ?? []));
    return findDdzBeatingPlays(this.cards, target);
  }

  protected override canPass(): boolean {
    return (
      this.state.phase === 'PLAYING' &&
      this.state.lastPlaySeat !== -1 &&
      this.state.lastPlaySeat !== this.me()?.seat
    );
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
    const pattern = analyzeDdzPlay(decodeCards(lastCodes));
    if (!pattern) return null;
    if (pattern.type === 'ROCKET') {
      return { text: '王 炸 ！', color: THEME.goldBright, sfx: 'rocket' as const };
    }
    if (pattern.type === 'BOMB') {
      return { text: '炸 弹 ！', color: THEME.coral, sfx: 'bomb' as const };
    }
    if (
      pattern.type === 'AIRPLANE' ||
      pattern.type === 'AIRPLANE_SINGLE' ||
      pattern.type === 'AIRPLANE_PAIR'
    ) {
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

  protected override drawExtraSeatMarks(layer: Node, player: any, r: number, wide: boolean) {
    const { phase, landlordSeat } = this.state;
    if (phase !== 'WAITING' && landlordSeat === player.seat) {
      badge(layer, '地主', -r + 2, r - (wide ? 14 : 16), {
        fill: '#8e221b',
        textFill: THEME.goldBright,
        border: THEME.gold,
        size: wide ? 13 : 14,
        width: wide ? 46 : 50,
        height: wide ? 22 : 24,
      });
    }
    if (phase === 'BIDDING' && player.bid >= 0) {
      const text = player.bid === 0 ? '不叫' : `${player.bid} 分`;
      badge(layer, text, r + (wide ? 12 : 16), r - 4, {
        fill: player.bid > 0 ? '#6e450f' : '#202b27',
        textFill: player.bid > 0 ? THEME.goldBright : THEME.muted,
        border: player.bid > 0 ? THEME.gold : THEME.border,
        size: wide ? 14 : 16,
        width: wide ? 56 : 62,
        height: wide ? 24 : 26,
      });
    }
  }

  protected override renderCenterExtra(waiting: boolean, potX: number, potY: number, wide: boolean) {
    const { phase, board = [], bid = 0, multiplier = 1 } = this.state;
    const key = waiting ? null : [phase, board, bid, multiplier];
    this.part(this.center, 'ddz-kitty', key, (layer) => {
      if (waiting) return;
      const tray = panel(layer, potX, potY, wide ? 324 : 336, wide ? 72 : 78, {
        fill: '#06251b',
        alpha: 222,
        radius: 18,
        border: THEME.goldDim,
        borderAlpha: 175,
        shadow: true,
      });
      const kitty = board.length === 3 ? decodeCards(board) : null;
      const cw = wide ? 40 : 42;
      for (let i = 0; i < 3; i++) {
        card(tray, -108 + i * 48, 0, cw, kitty ? kitty[i] : undefined, 0, { cornerOnly: true });
      }
      const sep = node(tray, 22, 0).addComponent(Graphics);
      sep.strokeColor = color(THEME.goldDim, 120);
      sep.lineWidth = 1.5;
      sep.moveTo(0, -19);
      sep.lineTo(0, 19);
      sep.stroke();
      badge(tray, `${bid > 0 ? `${bid}分` : '叫分'} · ×${Math.max(1, multiplier)}`, 92, 0, {
        fill: THEME.panel,
        textFill: THEME.goldBright,
        border: THEME.gold,
        size: wide ? 15 : 17,
        width: wide ? 114 : 118,
        height: wide ? 32 : 36,
      });
    });
  }

  protected override actionBar(
    me: any,
    myTurn: boolean,
    wide: boolean,
  ): { status: DockStatus; buttons: ButtonOptions[] } {
    const { phase, turnSeat, bid = 0 } = this.state;
    const turnPlayer = this.players().find((p) => p.seat === turnSeat);
    const status: DockStatus = { text: '', fill: THEME.muted };

    if (phase === 'DEALING') {
      return {
        status: this.idleDockStatus(
          this.state.landlordSeat >= 0 ? '翻开底牌中…' : '正在发牌…',
          wide,
          this.state.landlordSeat >= 0,
        ),
        buttons: [],
      };
    }
    if (phase === 'SETTLING') {
      return { status: this.idleDockStatus('本局结算中…', wide, true), buttons: [] };
    }

    if (phase === 'BIDDING') {
      if (!myTurn) {
        return {
          status: this.idleDockStatus(`等待 ${turnPlayer?.nickname ?? '对手'} 叫分…`, wide),
          buttons: [],
        };
      }
      status.text = '请叫分（分数最高者坐地主）';
      status.fill = THEME.goldBright;
      const choices: { score: 0 | 1 | 2 | 3; text: string; fill: string }[] = [
        { score: 0, text: '不叫', fill: THEME.panelSoft },
        { score: 1, text: '1 分', fill: THEME.secondary },
        { score: 2, text: '2 分', fill: THEME.secondary },
        { score: 3, text: '3 分', fill: THEME.primary },
      ];
      return {
        status,
        buttons: choices.map((c, i) => ({
          name: `bid${c.score}`,
          text: c.text,
          hotkey: String(c.score),
          x: (i - 1.5) * (wide ? 170 : 172),
          y: wide ? -10 : -14,
          width: wide ? 160 : 158,
          height: wide ? 56 : 86,
          radius: 14,
          size: wide ? 22 : 27,
          fill: c.fill,
          border: c.score === 3 ? THEME.goldBright : THEME.border,
          enabled: c.score === 0 || c.score > bid,
          onClick: () => {
            sfx.play('bid');
            this.play('bid', { score: c.score });
          },
        })),
      };
    }

    // PLAYING phase
    if (!myTurn) {
      return {
        status: this.idleDockStatus(`等待 ${turnPlayer?.nickname ?? '对手'} 出牌…`, wide),
        buttons: [],
      };
    }
    const sel = this.selectedCards();
    const check = sel.length > 0 ? this.validateSelection(sel) : { valid: false, label: '' };
    const passAllowed = this.canPass();
    status.text = sel.length > 0 ? check.label || '请选择合法牌型' : '轮到你出牌';
    status.fill = sel.length > 0 && !check.valid ? THEME.coral : THEME.goldBright;

    const actions = [
      {
        name: 'pass',
        text: '不出',
        hotkey: 'P',
        fill: THEME.panelSoft,
        border: THEME.border,
        enabled: passAllowed,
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
        enabled: true,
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

  protected override handleGameKey(code: string, key: string, me: any): boolean {
    if (this.state.phase === 'BIDDING' && this.state.turnSeat === me.seat) {
      if (['0', '1', '2', '3'].includes(key)) {
        const score = Number(key) as 0 | 1 | 2 | 3;
        if (score === 0 || score > (this.state.bid ?? 0)) {
          sfx.unlock();
          sfx.play('bid');
          this.play('bid', { score });
          return true;
        }
      }
      return false;
    }
    return super.handleGameKey(code, key, me);
  }

  protected override settleSummary(msg: SettleMessage): string {
    const meta = msg.meta;
    const landlordSeat = meta?.landlordSeat;
    const landlordWon = landlordSeat !== undefined && msg.winners.includes(landlordSeat);
    const parts = [landlordWon ? '地主胜' : '农民胜'];
    if (meta?.spring === 'spring') parts.push('春天');
    if (meta?.spring === 'anti-spring') parts.push('反春天');
    if (meta?.multiplier && meta.multiplier > 1) parts.push(`×${meta.multiplier}`);
    return parts.join(' · ');
  }

  protected override ruleLines(): { text: string; highlight?: boolean }[] {
    return [
      { text: '牌组人数：固定 3 人，54 张含大小王，每人 17 张留 3 张底牌' },
      { text: '叫分规则：不叫 / 1 / 2 / 3 分递增叫分，全不叫重发（连 3 次强制 1 分）' },
      { text: '牌型大小：王炸 > 炸弹 > 其他同类型牌（顺子/连对/飞机不含 2 与王）' },
      { text: '倍数结算：炸弹/王炸 ×2，春天/反春天 ×2，最高封顶 64 倍', highlight: true },
      { text: '超时托管：离线超 60 秒进入托管自动行动，重连立即解除' },
    ];
  }
}
