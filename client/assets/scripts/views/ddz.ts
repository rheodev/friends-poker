import { Graphics, Node } from 'cc';
import { analyzeDdzPlay, DDZ_PATTERN_NAMES, findDdzBeatingPlays } from '../shared/ddz-evaluate';
import type { Card, DdzDouble, PublicPlayer, SettleMessage } from '../shared/protocol';
import { card, decodeCards } from '../widgets/pieces';
import { sfx } from '../widgets/sound';
import { badge, color, node, panel, THEME, type ButtonOptions } from '../widgets/ui';
import { ClimbingView } from './climbing';
import type { DockStatus, SeatCards } from './table';

const DOUBLE_CHOICES = [
  { factor: 1, text: '不加倍', fill: THEME.panelSoft },
  { factor: 2, text: '加倍', fill: THEME.secondary },
  { factor: 4, text: '超级加倍', fill: THEME.primary },
] as const;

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
      this.toast(this.state.ddzMode === 'rob' ? '无人叫地主，重新发牌' : '无人叫分，重新发牌');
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

  protected override seatCards(player: PublicPlayer): SeatCards {
    return player.open?.length ? { open: player.open } : super.seatCards(player);
  }

  protected override extraSeatMarksKey(player: PublicPlayer): unknown {
    return [
      this.state.landlordSeat, player.bid, player.robAct, Boolean(player.open?.length), this.multiplierMark(player),
    ];
  }

  private multiplierMark(player: PublicPlayer): string {
    if (player.status === 'spectating') return '';
    const { phase, landlordSeat, ddzCap = 64, ddzDouble, ddzShow, multiplier } = this.state;
    const farmer = player.seat !== landlordSeat;
    const choice = DOUBLE_CHOICES.find((item) => item.factor === player.double)?.text;
    if (phase === 'DOUBLING') return choice ?? '未选择';
    const customized = ddzDouble || ddzShow || ddzCap !== 64;
    if (phase === 'SETTLING' && customized && farmer) {
      const factor = this.settle?.meta?.multipliers?.[player.seat];
      return factor ? `结算 ×${factor}` : '';
    }
    if (phase !== 'PLAYING' || !customized) return '';
    if (!farmer) return choice ?? '';
    const pair = Math.max(1, multiplier) * (player.double || 1);
    const capped = ddzCap === 0 ? pair : Math.min(ddzCap, pair);
    return choice ? `${choice} · ×${capped}` : `农民 ×${capped}`;
  }

  protected override drawExtraSeatMarks(layer: Node, player: PublicPlayer, r: number, wide: boolean) {
    const { phase, landlordSeat } = this.state;
    if (phase !== 'WAITING' && landlordSeat === player.seat) {
      const open = Boolean(player.open?.length);
      badge(layer, open ? '地主明牌' : '地主', -r + (open ? 9 : 2), r - (wide ? 14 : 16), {
        fill: '#8e221b',
        textFill: THEME.goldBright,
        border: THEME.gold,
        size: wide ? 13 : 14,
        width: open ? (wide ? 72 : 80) : wide ? 46 : 50,
        height: wide ? 22 : 24,
      });
    }
    const rob = this.state.ddzMode === 'rob';
    const acted = rob ? player.robAct : player.bid;
    if (phase === 'BIDDING' && acted >= 0) {
      const text = rob ? ['不叫', '叫地主', '抢地主', '不抢'][acted] : acted === 0 ? '不叫' : `${acted} 分`;
      const wants = rob ? acted === 1 || acted === 2 : acted > 0;
      badge(layer, text, r + (wide ? 12 : 16), r - 4, {
        fill: wants ? '#6e450f' : '#202b27',
        textFill: wants ? THEME.goldBright : THEME.muted,
        border: wants ? THEME.gold : THEME.border,
        size: wide ? 14 : 16,
        width: wide ? 56 : 62,
        height: wide ? 24 : 26,
      });
    }
    const mark = this.multiplierMark(player);
    if (mark) {
      const self = player.seat === this.me()?.seat;
      const muted = phase === 'DOUBLING' && player.double < 2;
      badge(layer, mark, self ? (wide ? 130 : 146) : 0, self ? (wide ? 52 : -51) : wide ? -96 : -115, {
        fill: THEME.panel,
        textFill: muted ? THEME.muted : THEME.goldBright,
        border: muted ? THEME.border : THEME.goldDim,
        size: wide ? 14 : 16,
        height: wide ? 24 : 28,
        width: Math.min(self ? 174 : 156, Math.max(68, mark.length * (wide ? 10 : 12) + 24)),
      });
    }
  }

  protected override renderCenterExtra(waiting: boolean, potX: number, potY: number, wide: boolean) {
    const { phase, board = [], bid = 0, multiplier = 1, ddzMode } = this.state;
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
      const stake = ddzMode === 'rob' ? '抢地主' : bid > 0 ? `${bid}分` : '叫分';
      badge(tray, `${stake} · ×${Math.max(1, multiplier)}`, 92, 0, {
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
    me: PublicPlayer,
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
    if (phase === 'DOUBLING') {
      const choosing = this.canDouble(me);
      const status = choosing
        ? { text: '请选择加倍', fill: THEME.goldBright }
        : this.idleDockStatus('等待其他玩家选择加倍…', wide);
      return {
        status: { ...status, countdown: true },
        buttons: choosing ? DOUBLE_CHOICES.map(({ factor, text, fill }, i) => ({
          name: `double${factor}`,
          text: `${text} ×${factor}`,
          hotkey: String(factor),
          x: (i - 1) * (wide ? 194 : 196),
          y: wide ? -10 : -14,
          width: wide ? 182 : 184,
          height: wide ? 56 : 86,
          radius: 14,
          size: wide ? 22 : 26,
          fill,
          border: factor === 4 ? THEME.goldBright : THEME.border,
          onClick: () => this.chooseDouble(factor),
        })) : [],
      };
    }
    if (phase === 'SETTLING') {
      return { status: this.idleDockStatus('本局结算中…', wide, true), buttons: [] };
    }

    if (phase === 'BIDDING') {
      const rob = this.state.ddzMode === 'rob';
      const verb = !rob ? '叫分' : this.robbing() ? '抢地主' : '叫地主';
      if (!myTurn) {
        return {
          status: this.idleDockStatus(`等待 ${turnPlayer?.nickname ?? '对手'} ${verb}…`, wide),
          buttons: [],
        };
      }
      status.text = rob ? `请选择是否${verb}` : '请叫分（分数最高者坐地主）';
      status.fill = THEME.goldBright;
      const choices = rob ? this.robChoices() : this.bidChoices(bid);
      return {
        status,
        buttons: choices.map((c, i) => ({
          name: c.name,
          text: c.text,
          hotkey: c.hotkey,
          x: (i - (choices.length - 1) / 2) * (wide ? 170 : 172),
          y: wide ? -10 : -14,
          width: wide ? 160 : 158,
          height: wide ? 56 : 86,
          radius: 14,
          size: wide ? 22 : 27,
          fill: c.fill,
          border: c.fill === THEME.primary ? THEME.goldBright : THEME.border,
          enabled: c.enabled,
          onClick: () => {
            sfx.play('bid');
            this.play(c.type, c.payload);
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
    const canShow = this.canShow(me);
    status.text = sel.length > 0 ? check.label || '请选择合法牌型' : '轮到你出牌';
    status.fill = sel.length > 0 && !check.valid ? THEME.coral : THEME.goldBright;

    const actions = [
      canShow ? {
        name: 'show',
        text: '明牌',
        subtext: '×2',
        hotkey: 'M',
        fill: THEME.amber,
        border: THEME.gold,
        enabled: true,
        onClick: () => this.play('show'),
      } : {
        name: 'pass',
        text: '不出',
        hotkey: 'P',
        fill: THEME.panelSoft,
        border: THEME.border,
        enabled: this.canPass(),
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

  private canDouble(me: PublicPlayer): boolean {
    return this.state.phase === 'DOUBLING' && me.status === 'active' && me.double === 0;
  }

  private chooseDouble(factor: DdzDouble) {
    if (this.blocked) return;
    sfx.play('bid');
    this.submit('double', { factor });
  }

  private canShow(me: PublicPlayer): boolean {
    const { ddzShow, phase, landlordSeat, turnSeat } = this.state;
    return ddzShow && phase === 'PLAYING' && me.seat === landlordSeat && me.seat === turnSeat &&
      me.cardCount === 20 && !me.open?.length;
  }

  /** Rob mode: someone has called, so the others now rob or decline. */
  private robbing() {
    return this.players().some((p) => p.robAct === 1);
  }

  private bidChoices(highest: number) {
    return ([0, 1, 2, 3] as const).map((score) => ({
      name: `bid${score}`,
      text: score ? `${score} 分` : '不叫',
      hotkey: String(score),
      fill: score === 3 ? THEME.primary : score ? THEME.secondary : THEME.panelSoft,
      enabled: score === 0 || score > highest,
      type: 'bid',
      payload: { score } as object,
    }));
  }

  private robChoices() {
    const robbing = this.robbing();
    return [false, true].map((want) => ({
      name: want ? 'rob1' : 'rob0',
      text: want ? (robbing ? '抢地主' : '叫地主') : robbing ? '不抢' : '不叫',
      hotkey: want ? '1' : '0',
      fill: want ? THEME.primary : THEME.panelSoft,
      enabled: true,
      type: 'rob',
      payload: { want } as object,
    }));
  }

  protected override handleGameKey(code: string, key: string, me: PublicPlayer): boolean {
    if (this.blocked) return false;
    if (this.canDouble(me)) {
      const choice = DOUBLE_CHOICES.find(({ factor }) => String(factor) === key);
      if (!choice) return false;
      sfx.unlock();
      this.chooseDouble(choice.factor);
      return true;
    }
    if (key.toLowerCase() === 'm' && this.canShow(me)) {
      this.play('show');
      return true;
    }
    if (this.state.phase === 'BIDDING' && this.state.turnSeat === me.seat) {
      const choices = this.state.ddzMode === 'rob' ? this.robChoices() : this.bidChoices(this.state.bid ?? 0);
      const choice = choices.find((c) => c.hotkey === key);
      if (!choice?.enabled) return false;
      sfx.unlock();
      sfx.play('bid');
      this.play(choice.type, choice.payload);
      return true;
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
    const pairs = Object.values(meta?.multipliers ?? {});
    const me: PublicPlayer | undefined = this.me();
    const myPair = me && meta?.multipliers?.[me.seat];
    const factor = myPair ?? meta?.multiplier;
    if (!myPair && pairs.length === 2 && pairs[0] !== pairs[1]) {
      parts.push(`农民 ×${pairs[0]} / ×${pairs[1]}`);
    } else if (factor && factor > 1) {
      parts.push(`×${factor}`);
    }
    return parts.join(' · ');
  }

  protected override ruleLines(): { text: string; highlight?: boolean }[] {
    const rob = this.state.ddzMode === 'rob';
    const { ddzCap = 64, ddzDouble, ddzShow } = this.state;
    const cap = ddzCap ? `最高封顶 ${ddzCap} 倍` : '不封顶';
    const variants = [
      ...(ddzDouble ? ['加倍限时 5 秒（×1/×2/×4）'] : []),
      ...(ddzShow ? ['地主首次出牌前可明牌 ×2'] : []),
    ];
    return [
      { text: '牌组人数：固定 3 人，54 张含大小王，每人 17 张留 3 张底牌' },
      {
        text: rob
          ? '抢地主：叫地主后其他人可抢，每抢一次 ×2，叫主最后可再抢；全不叫重发（连 3 次强制地主）'
          : '叫分规则：不叫 / 1 / 2 / 3 分递增叫分，全不叫重发（连 3 次强制 1 分）',
      },
      { text: '牌型大小：王炸 > 炸弹 > 其他同类型牌（顺子/连对/飞机不含 2 与王）' },
      { text: `倍数结算：炸弹/王炸 ×2，春天/反春天 ×2，${cap}`, highlight: true },
      ...(variants.length ? [{ text: variants.join(' · ') }] : []),
      { text: '超时托管：离线超 60 秒进入托管自动行动，重连立即解除' },
    ];
  }
}
