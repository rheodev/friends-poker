import { _decorator, Camera, Component, Node, screen, tween, Vec3 } from 'cc';
import { Link } from '../net/link';
import {
  ApiError,
  createRoom,
  findRoom,
  forgetLogin,
  loadProfile,
  login,
  setRoomInUrl,
  type Profile,
} from '../net/session';
import type { GameType, RankEntry } from '../shared/protocol';
import {
  getViewport,
  resetCursor,
  syncViewport,
  toggleOrientationPreference,
  type ViewportInfo,
} from '../widgets/layout';
import { sampleFrame } from '../widgets/quality';
import { color, label, node, panel, setOpacity, THEME } from '../widgets/ui';
import { DdzView } from './ddz';
import { renderFinal } from './final';
import { HoldemView } from './holdem';
import { backInLobby, closeLobbyProfile, focusLobby, initialForm, renderLobby, type LobbyForm } from './lobby';
import { NnView } from './nn';
import { PdkView } from './pdk';
import { TableView } from './table';

const { ccclass } = _decorator;

const MESSAGES: Record<string, string> = {
  ROOM_NOT_FOUND: '房间不存在或已结束',
  UNAUTHORIZED: '登录已失效，请重试',
  RATE_LIMITED: '操作太频繁，请稍后再试',
  INVALID_ACTION: '请检查昵称和房号',
  kicked: '房主已将你移出房间，已返回大厅',
  replaced: '已在其他页面打开',
  gone: '房间已结束',
  full: '房间已满',
  unauthorized: '登录已失效，请重试',
};

/** Root component: switches between lobby, table and final ranking with PC + H5 responsive adaptation. */
@ccclass('App')
export class App extends Component {
  private screen!: Node;
  private banner!: Node;
  private form!: LobbyForm;
  private focused: ReturnType<typeof focusLobby>;
  private readonly clearFocus = () => {
    this.focused?.outline.destroy();
    this.focused = undefined;
  };
  private table: TableView | null = null;
  private link: Link | null = null;
  private mode: 'lobby' | 'table' | 'final' = 'lobby';
  private lastRanking: RankEntry[] = [];
  private isHost = false;
  /** Text of the request in flight; blocks a second one. */
  private busy = '';
  private notice = '';
  private resizeTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly onResize = () => {
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = null;
      // The on-screen keyboard resizes the page; redrawing would drop the field being edited.
      if (this.editing()) return;
      this.applyViewport(syncViewport());
    }, 60);
  };

  private readonly toggleOrientation = () => {
    this.applyViewport(toggleOrientationPreference());
  };

  private applyViewport(vp: ViewportInfo) {
    if (!vp.changed) return;
    this.placeLayers();
    if (this.mode === 'table' && this.table) {
      this.table.relayout();
    } else if (this.mode === 'final' && this.lastRanking.length > 0) {
      this.showFinal(this.lastRanking);
    } else if (this.mode === 'lobby') {
      this.showLobby();
    }
  }

  private readonly onVisible = () => {
    if (!document.hidden) this.table?.refresh();
  };

  private readonly onKeyDown = (event: KeyboardEvent) => {
    const tag = (event.target as HTMLElement | null)?.tagName;
    const editing = tag === 'INPUT' || tag === 'TEXTAREA';

    if (this.mode === 'lobby' && event.key === 'Tab' && !event.altKey && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      if (editing) (event.target as HTMLElement).blur();
      const name = this.focused?.name ?? '';
      this.clearFocus();
      this.focused = focusLobby(this.screen, this.form, name, event.shiftKey ? -1 : 1);
      return;
    }
    if (editing) {
      if (event.key === 'Escape' || (event.key === 'Enter' && this.mode === 'table' && !event.isComposing)) {
        event.preventDefault();
        (event.target as HTMLElement).blur();
        if (event.key === 'Escape' && this.mode === 'lobby' && closeLobbyProfile(this.form)) {
          this.drawLobby();
        }
      }
      if (event.key === 'Enter' && this.mode === 'lobby' && !event.isComposing) {
        if (closeLobbyProfile(this.form)) {
          event.preventDefault();
          (event.target as HTMLElement).blur();
          this.drawLobby();
          return;
        }
        if (this.form.page === 'home') void this.enter(false);
      }
      return;
    }

    if (this.mode === 'table' && this.table) {
      // A held hotkey must never count as a second confirmation.
      if (event.repeat) return;
      if (this.table.handleKey(event.code, event.key)) {
        event.preventDefault();
      }
      return;
    }

    if (this.mode === 'lobby') {
      if (this.focused && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        if (!event.repeat) this.focused.activate();
        return;
      }
      if (event.key === 'Escape') this.clearFocus();
      if (this.form.keypadOpen) {
        if (event.key === 'Enter') {
          event.preventDefault();
          void this.enter(false);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          this.form.keypadOpen = false;
          this.drawLobby();
        }
        return;
      }
      if (event.key === 'Escape' && !event.repeat && (closeLobbyProfile(this.form) || backInLobby(this.form))) {
        event.preventDefault();
        this.drawLobby();
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        if (closeLobbyProfile(this.form)) {
          this.drawLobby();
          return;
        }
        if (event.repeat) return;
        if (this.form.page === 'settings') void this.enter(true);
        else if (this.form.page === 'home' && this.form.code) void this.enter(false);
        return;
      }
    }

    if (this.mode === 'final' && (event.key === 'Enter' || event.key === 'Escape')) {
      event.preventDefault();
      if (!event.repeat) this.returnToLobby();
    }
  };

  start() {
    document.getElementById('boot')?.remove();
    syncViewport();
    window.addEventListener('resize', this.onResize);
    window.addEventListener('orientationchange', this.onResize);
    window.visualViewport?.addEventListener('resize', this.onResize);
    window.addEventListener('focusout', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('pointerdown', this.clearFocus, true);
    document.addEventListener('visibilitychange', this.onVisible);
    screen.on('orientation-change', this.onResize);

    const camera = this.node.getComponentInChildren(Camera)!;
    camera.clearColor = color(THEME.bgDeep);
    this.screen = node(this.node);
    this.banner = node(this.node);
    this.placeLayers();
    this.form = initialForm();
    this.showLobby();
    // An invite link or a refresh goes straight back to the table.
    if (this.form.code && loadProfile()) void this.enter(false);
  }

  onDestroy() {
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('orientationchange', this.onResize);
    window.visualViewport?.removeEventListener('resize', this.onResize);
    window.removeEventListener('focusout', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('pointerdown', this.clearFocus, true);
    document.removeEventListener('visibilitychange', this.onVisible);
    screen.off('orientation-change', this.onResize);
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.link?.close();
    resetCursor();
  }

  update(dt: number) {
    this.table?.tick();
    if (sampleFrame(dt)) this.table?.relayout();
  }

  private editing() {
    const tag = document.activeElement?.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA';
  }

  private placeLayers() {
    const { safeX, safeY, rotateLayers } = getViewport();
    for (const layer of [this.screen, this.banner]) {
      layer.angle = rotateLayers ? -90 : 0;
      if (rotateLayers) layer.setPosition(safeY, -safeX);
      else layer.setPosition(safeX, safeY);
    }
  }

  private clear() {
    this.clearFocus();
    resetCursor();
    this.screen.destroyAllChildren();
    this.screen.removeAllChildren();
    this.banner.destroyAllChildren();
    this.table = null;
  }

  private leaveRoom() {
    this.link?.close();
    this.link = null;
    setRoomInUrl('');
  }

  private returnToLobby(notice = '') {
    this.leaveRoom();
    this.form.code = '';
    this.showLobby(notice);
  }

  private showLobby(notice = this.notice) {
    this.clear();
    this.mode = 'lobby';
    this.notice = '';
    this.drawLobby();
    if (this.busy) return this.showBannerStatus(this.busy, -598, -314);
    if (notice) {
      const vp = getViewport();
      const y = vp.landscape ? -314 : -598;
      const pill = panel(this.banner, 0, y, Math.min(650, notice.length * 30 + 96), vp.landscape ? 58 : 72, {
        fill: '#2e1316',
        alpha: 245,
        radius: 32,
        border: THEME.coral,
        borderAlpha: 220,
      });
      label(pill, notice, 0, 0, vp.landscape ? 22 : 26, THEME.goldBright, { bold: true, maxWidth: 600 });
      const op = setOpacity(pill, 0);
      pill.setPosition(0, y - 16);
      tween(pill).to(0.2, { position: new Vec3(0, y, 0) }, { easing: 'cubicOut' }).start();
      tween(op).to(0.2, { opacity: 255 }).start();
    }
  }

  private drawLobby() {
    const previous = this.focused?.name;
    this.clearFocus();
    renderLobby(this.screen, this.form, {
      redraw: () => {
        if (!this.busy) this.banner.destroyAllChildren();
        this.drawLobby();
      },
      create: () => void this.enter(true),
      join: () => void this.enter(false),
      toggleOrientation: this.toggleOrientation,
    });
    if (previous) this.focused = focusLobby(this.screen, this.form, previous, 0);
  }

  private showFinal(ranking: RankEntry[]) {
    this.clear();
    this.mode = 'final';
    this.lastRanking = ranking;
    renderFinal(
      this.screen,
      ranking,
      () => this.returnToLobby(),
      this.isHost ? () => this.link?.send('rematch', {}) : undefined,
    );
  }

  private showBannerStatus(text: string, yPortrait = 0, yLandscape = 0) {
    const vp = getViewport();
    const y = vp.landscape ? yLandscape : yPortrait;
    this.banner.destroyAllChildren();
    const box = panel(this.banner, 0, y, vp.landscape ? 340 : 360, vp.landscape ? 66 : 84, {
      fill: THEME.panel,
      alpha: 240,
      radius: 38,
      border: THEME.gold,
      borderAlpha: 190,
    });
    label(box, text, 0, 0, vp.landscape ? 23 : 28, THEME.goldBright, { bold: true });
    const op = setOpacity(box, 255);
    tween(op)
      .repeatForever(tween(op).to(0.8, { opacity: 165 }).to(0.8, { opacity: 255 }))
      .start();
  }

  private async enter(create: boolean) {
    if (this.busy) return;
    this.form.profileOpen = false;
    const nickname = this.form.nickname.trim();
    if (!nickname) return this.showLobby('请输入昵称');
    const submitted = { ...this.form };
    let { code } = submitted;
    if (!create && !/^\d{6}$/.test(code)) return this.showLobby('请输入 6 位房号');
    if (this.form.keypadOpen) {
      this.form.keypadOpen = false;
      this.drawLobby();
    }
    this.busy = create ? '正在创建房间…' : '正在加入房间…';
    this.showBannerStatus(this.busy, -598, -314);
    try {
      const profile = await login(nickname, submitted.avatar);
      let roomId: string;
      let game: GameType;
      if (create) {
        game = submitted.game;
        ({ code, roomId } = await createRoom(submitted));
      } else {
        ({ roomId, game } = await findRoom(code));
      }
      this.busy = '';
      this.form.code = code;
      this.showTable(roomId, code, game, profile);
    } catch (error) {
      this.busy = '';
      const reason = error instanceof ApiError ? error.message : '';
      if (reason === 'ROOM_NOT_FOUND') setRoomInUrl('');
      if (reason === 'UNAUTHORIZED') forgetLogin();
      this.showLobby(MESSAGES[reason] ?? '连接失败，请重试');
    }
  }

  private mountTable(game: GameType, profile: Profile) {
    this.clear();
    this.form.page = 'home';
    this.mode = 'table';
    this.lastRanking = [];
    const TableCtor =
      game === 'holdem'
        ? HoldemView
        : game === 'ddz'
          ? DdzView
          : game === 'pdk'
            ? PdkView
            : game === 'nn'
              ? NnView
              : TableView;
    this.table = new TableCtor(this.screen, {
      playerId: profile.playerId,
      send: (type, payload) => this.link?.send(type, payload),
      invite: () => this.invite(),
      leave: () => {
        this.leaveRoom();
        this.showLobby();
      },
      toggleOrientation: this.toggleOrientation,
    });
  }

  private showTable(roomId: string, code: string, game: GameType, profile: Profile) {
    setRoomInUrl(code);
    this.isHost = false;
    this.mountTable(game, profile);
    this.showBannerStatus('正在进入牌桌…', 175, 42);

    this.link = new Link(roomId, {
      joined: () => {
        this.banner.destroyAllChildren();
        this.table?.resync();
      },
      offline: () => {
        this.table?.setOffline();
        this.showBannerStatus('网络波动，重新连接中…', 530 + getViewport().edge, 250);
      },
      state: (state) => {
        const host = state.players?.[state.hostSeat]?.playerId === profile.playerId;
        if (host !== this.isHost) {
          this.isHost = host;
          if (this.mode === 'final') this.showFinal(this.lastRanking);
        }
        // A rematch started while this player was disconnected.
        if (this.mode === 'final' && state.phase !== 'ENDED') this.mountTable(game, profile);
        this.table?.setState(state);
      },
      message: (type, payload) => {
        if (type === 'kicked') return this.returnToLobby(MESSAGES.kicked);
        if (type === 'finalResult') {
          // Sent again after reconnecting to a page that already shows it.
          if (this.mode === 'final' && JSON.stringify(payload.ranking) === JSON.stringify(this.lastRanking)) return;
          return this.showFinal(payload.ranking);
        }
        if (type === 'rematch') {
          // The next state belongs to the new match on this same connection.
          this.mountTable(game, profile);
          return;
        }
        this.table?.message(type, payload);
      },
      closed: (reason) => {
        if (reason === 'unauthorized') forgetLogin();
        this.returnToLobby(MESSAGES[reason] ?? '连接已断开，已返回大厅');
      },
    });
  }

  private invite() {
    const url = location.href;
    const fallback = () => {
      const area = document.createElement('textarea');
      area.value = url;
      document.body.appendChild(area);
      area.select();
      const copied = document.execCommand('copy');
      area.remove();
      this.table?.toast(copied ? '邀请链接已复制' : `房号 ${this.form.code}`);
    };
    if (!navigator.clipboard) return fallback();
    navigator.clipboard.writeText(url).then(() => this.table?.toast('邀请链接已复制'), fallback);
  }
}
