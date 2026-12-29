import { BlockInputEvents, EditBox, Graphics, isValid, Node, tween, UITransform, Vec3 } from 'cc';
import {
  CHOICES,
  loadGame,
  loadOptions,
  loadProfile,
  roomInUrl,
  saveGame,
  saveOptions,
  type RoomConfig,
} from '../net/session';
import type { Card, GameType } from '../shared/protocol';
import { getOrientationPreference, getViewport, ORIENTATION_LABELS } from '../widgets/layout';
import { AVATARS, avatar, card, drawParlourBackdrop } from '../widgets/pieces';
import { sfx } from '../widgets/sound';
import {
  backdrop,
  badge,
  button,
  circle,
  color,
  drawIcon,
  input,
  label,
  node,
  onTap,
  panel,
  reducedMotion,
  ring,
  section,
  setOpacity,
  THEME,
} from '../widgets/ui';

export interface LobbyForm extends RoomConfig {
  page: 'home' | 'more' | 'settings';
  nickname: string;
  avatar: number;
  code: string;
  profileOpen?: boolean;
  keypadOpen?: boolean;
}

const NAME_PREFIXES = [
  '翡翠',
  '红桃',
  '金花',
  '清风',
  '锦鲤',
  '星辰',
  '月光',
  '满贯',
  '微风',
  '幸运',
  '竹影',
  '云端',
  '逍遥',
  '琉璃',
  '琥珀',
  '银杏',
];
const NAME_SUFFIXES = [
  '牌侠',
  '赌圣',
  '大亨',
  '雀神',
  '掌柜',
  '船长',
  '骑士',
  '狐狸',
  '墨客',
  '玩家',
  '大师',
  '财神',
  '熊猫',
  '少年',
  '行家',
  '赢家',
];

interface GameCardMeta {
  id: GameType;
  btnName: string;
  title: string;
  players: string;
  tagline: string;
  ruleHint: string;
  cta: string;
  felt: string;
  glow: string;
  band: string;
  cards: { card: Card; dx: number; dy: number; angle: number }[];
}

const GAME_CARDS: GameCardMeta[] = [
  {
    id: 'zjh',
    btnName: 'gameZjh',
    title: '炸金花',
    players: '2–6 人',
    tagline: '三张牌心理博弈',
    ruleHint: '豹子 > 同花顺 > 金花 > 顺子',
    cta: '创建炸金花房',
    felt: '#124e38',
    glow: '#258a65',
    band: '#0a2d21',
    cards: [
      { card: { suit: 0, rank: 14 }, dx: -36, dy: -4, angle: 16 },
      { card: { suit: 1, rank: 14 }, dx: 0, dy: 4, angle: 0 },
      { card: { suit: 3, rank: 14 }, dx: 36, dy: -4, angle: -16 },
    ],
  },
  {
    id: 'holdem',
    btnName: 'gameHoldem',
    title: '德州扑克',
    players: '2–6 人',
    tagline: '两张底牌，五张公共牌',
    ruleHint: '无限注 · 边池',
    cta: '创建德州扑克房',
    felt: '#0e2d49',
    glow: '#2a6aa0',
    band: '#081b2e',
    cards: [
      { card: { suit: 0, rank: 14 }, dx: -24, dy: 0, angle: 12 },
      { card: { suit: 1, rank: 14 }, dx: 24, dy: 0, angle: -12 },
    ],
  },
  {
    id: 'ddz',
    btnName: 'gameDdz',
    title: '斗地主',
    players: '3 人局',
    tagline: '叫分或抢地主，炸弹翻倍',
    ruleHint: '叫分翻倍 · 封顶 64 倍',
    cta: '创建斗地主房',
    felt: '#4a1b1d',
    glow: '#9c3633',
    band: '#2b0f11',
    cards: [
      { card: { suit: 0, rank: 15 }, dx: -44, dy: -4, angle: 14 },
      { card: { suit: 1, rank: 16 }, dx: 0, dy: 6, angle: 0 },
      { card: { suit: 0, rank: 2 }, dx: 44, dy: -4, angle: -14 },
    ],
  },
  {
    id: 'pdk',
    btnName: 'gamePdk',
    title: '跑得快',
    players: '3 人局',
    tagline: '每人 16 张，有牌必出',
    ruleHint: '♠3 先出 · 有牌必出',
    cta: '创建跑得快房',
    felt: '#323615',
    glow: '#887a24',
    band: '#1e210c',
    cards: [
      { card: { suit: 0, rank: 3 }, dx: -36, dy: -4, angle: 15 },
      { card: { suit: 1, rank: 14 }, dx: 0, dy: 4, angle: 0 },
      { card: { suit: 0, rank: 2 }, dx: 36, dy: -4, angle: -15 },
    ],
  },
  {
    id: 'nn',
    btnName: 'gameNn',
    title: '牛牛',
    players: '2–6 人',
    tagline: '抢庄或固定坐庄',
    ruleHint: '看四张下注 · 自动凑牛',
    cta: '创建牛牛房',
    felt: '#2c1d4a',
    glow: '#6a48a8',
    band: '#1a1030',
    cards: [
      { card: { suit: 0, rank: 13 }, dx: -56, dy: -7, angle: 14 },
      { card: { suit: 1, rank: 12 }, dx: -28, dy: 0, angle: 7 },
      { card: { suit: 2, rank: 11 }, dx: 0, dy: 4, angle: 0 },
      { card: { suit: 3, rank: 10 }, dx: 28, dy: 0, angle: -7 },
      { card: { suit: 0, rank: 14 }, dx: 56, dy: -7, angle: -14 },
    ],
  },
];

const HOME_GAMES: GameType[] = ['zjh', 'holdem', 'nn'];
const MORE_GAMES = GAME_CARDS.filter(({ id }) => !HOME_GAMES.includes(id));
const MORE_CARD = {
  id: 'more', btnName: 'gameMore', title: '更多玩法',
  tagline: MORE_GAMES.map((game) => game.title).join(' · '),
  felt: '#533519', glow: '#cf8a35', band: '#2e1c0e',
} as const;

export function backInLobby(form: LobbyForm) {
  if (form.page === 'home') return false;
  form.page = form.page === 'settings' && !HOME_GAMES.includes(form.game) ? 'more' : 'home';
  return true;
}

// Reacquire the control by name after an option change rebuilds its section.
export function focusLobby(root: Node, form: LobbyForm, current: string, step: number) {
  const controls: Node[] = [];
  // A destroyed section can still contain valid children until the frame ends.
  const collect = (item: Node) => {
    if (!isValid(item, true) || !item.activeInHierarchy) return;
    if (item.name.startsWith('btn:')) controls.push(item);
    else item.children.forEach(collect);
  };
  for (const layer of root.children) {
    if (form.profileOpen && !layer.name.startsWith('profile-')) continue;
    if (form.keypadOpen && layer.name !== 'room-keypad') continue;
    collect(layer);
  }
  if (!controls.length) return;
  const index = controls.findIndex((item) => item.name === current);
  const next = index < 0 ? Math.min(step, 0) : index + step;
  const target = controls[(next + controls.length) % controls.length];
  const { width, height } = target.getComponent(UITransform)!;
  const outline = node(target, 0, 0, 0, 0, 'keyboard-focus');
  const g = outline.addComponent(Graphics);
  g.strokeColor = color(THEME.goldBright);
  g.lineWidth = 4;
  g.roundRect(-width / 2 - 2, -height / 2 - 2, width + 4, height + 4, 16);
  g.stroke();
  return {
    name: target.name,
    outline,
    activate() {
      const field = target.getComponent(EditBox);
      if (field) field.focus();
      else target.emit('keyboard-activate');
    },
  };
}

function getGameMeta(id: GameType): GameCardMeta {
  return GAME_CARDS.find((g) => g.id === id) ?? GAME_CARDS[0];
}

export function randomNickname(exclude = ''): string {
  for (let i = 0; i < 8; i++) {
    const a = NAME_PREFIXES[Math.floor(Math.random() * NAME_PREFIXES.length)];
    const b = NAME_SUFFIXES[Math.floor(Math.random() * NAME_SUFFIXES.length)];
    const candidate = `${a}${b}`;
    if (candidate !== exclude) return candidate;
  }
  return `${NAME_PREFIXES[0]}${NAME_SUFFIXES[0]}`;
}

/** Extracts a 6-digit room code from pasted invite links/messages or raw digits. */
function extractRoomCode(raw: string): string {
  const six = raw.match(/\d{6}/);
  if (six) return six[0];
  return raw.replace(/\D/g, '').slice(0, 6);
}

export function initialForm(): LobbyForm {
  const profile = loadProfile();
  const code = roomInUrl();
  return {
    ...loadOptions(loadGame()),
    page: 'home',
    nickname: profile?.nickname ?? randomNickname(),
    avatar: profile?.avatar ?? Math.floor(Math.random() * AVATARS.length),
    code: /^\d{6}$/.test(code) ? code : '',
    profileOpen: false,
  };
}

export function closeLobbyProfile(form: LobbyForm): boolean {
  if (!form.profileOpen) return false;
  form.profileOpen = false;
  return true;
}

interface LobbyActions {
  redraw(): void;
  create(): void;
  join(): void;
  toggleOrientation(): void;
}

function drawBrandEmblem(parent: Node, x: number, y: number, r: number) {
  const emblem = node(parent, x, y, r * 2, r * 2);
  const g = emblem.addComponent(Graphics);
  g.fillColor = color(THEME.panelSoft, 240);
  g.strokeColor = color(THEME.gold, 220);
  g.lineWidth = 2;
  g.moveTo(0, r);
  g.lineTo(r * 0.86, 0);
  g.lineTo(0, -r);
  g.lineTo(-r * 0.86, 0);
  g.close();
  g.fill();
  g.stroke();

  g.fillColor = color(THEME.goldBright);
  const ir = r * 0.36;
  g.moveTo(0, ir);
  g.lineTo(ir * 0.86, 0);
  g.lineTo(0, -ir);
  g.lineTo(-ir * 0.86, 0);
  g.close();
  g.fill();
}

function drawHeader(root: Node, form: LobbyForm, actions: LobbyActions, wide: boolean) {
  const vp = getViewport();
  const y = wide ? 296 : 594 + Math.round(vp.edge * 0.55);
  const header = node(root, 0, y, wide ? 1160 : 676, wide ? 62 : 76, 'lobby-header');

  // Left brand mark & title
  if (form.page !== 'home') {
    button(header, {
      name: 'lobbyBack', text: '‹ 返回', x: wide ? -520 : -282, y: 0,
      width: 116, height: wide ? 52 : 60, size: wide ? 21 : 24, fill: THEME.panelSoft,
      onClick: () => {
        backInLobby(form);
        actions.redraw();
      },
    });
    label(header, form.page === 'more' ? '更多玩法' : '开房设置', wide ? -432 : -204, 0,
      wide ? 32 : 30, THEME.goldBright, { bold: true, align: 'left', maxWidth: 140 });
  } else if (wide) {
    drawBrandEmblem(header, -562, 0, 18);
    label(header, '好友牌局', -530, 0, 32, THEME.goldBright, {
      bold: true,
      align: 'left',
      maxWidth: 160,
    });
    const div = node(header, -384, 0).addComponent(Graphics);
    div.strokeColor = color(THEME.goldDim, 140);
    div.lineWidth = 1.5;
    div.moveTo(0, -12);
    div.lineTo(0, 12);
    div.stroke();
    label(header, '选择玩法开房', -366, -1, 18, THEME.muted, {
      align: 'left',
      maxWidth: 260,
    });
  } else {
    drawBrandEmblem(header, -320, 0, 20);
    label(header, '好友牌局', -286, 0, 36, THEME.goldBright, {
      bold: true,
      align: 'left',
      maxWidth: 200,
    });
  }

  // Right profile pill
  const mobile = vp.isMobile;
  const pillW = wide ? 246 : mobile ? 204 : 244;
  const pillH = wide ? 52 : 60;
  const pillX = wide ? (mobile ? 279 : 393) : mobile ? 46 : 146;
  const profileHit = node(header, pillX, 0, pillW, pillH, 'btn:profile');
  const pillFace = panel(profileHit, 0, 0, pillW, pillH, {
    fill: THEME.panel,
    alpha: 242,
    radius: pillH / 2,
    border: THEME.goldDim,
    borderAlpha: 205,
    shadow: false,
    highlight: true,
  });
  const avR = wide ? 19 : 22;
  const avX = -pillW / 2 + avR + 8;
  circle(pillFace, avX, 0, avR + 5, THEME.gold, 28);
  ring(pillFace, avX, 0, avR + 2, THEME.gold, 2, 230);
  avatar(pillFace, form.avatar, avX, 0, avR);
  label(
    pillFace,
    form.nickname.trim() || '未命名玩家',
    avX + avR + 12,
    0,
    wide ? 20 : 22,
    THEME.text,
    {
      bold: true,
      align: 'left',
      maxWidth: pillW - (avR * 2 + 64),
    },
  );
  drawIcon(pillFace, 'edit', pillW / 2 - 22, 0, wide ? 18 : 20, THEME.gold);
  onTap(profileHit, () => {
    form.profileOpen = true;
    actions.redraw();
  }, { face: pillFace });

  if (mobile) {
    const rotW = wide ? 106 : 110;
    const rotX = wide ? 465 : 213;
    const rotHit = node(header, rotX, 0, rotW, pillH, 'btn:lobbyOrientation');
    const rotFace = panel(rotHit, 0, 0, rotW, pillH, {
      fill: THEME.panel,
      alpha: 242,
      radius: pillH / 2,
      border: THEME.goldDim,
      borderAlpha: 205,
      shadow: false,
      highlight: true,
    });
    drawIcon(rotFace, 'rotate', -rotW / 2 + (wide ? 24 : 26), 0, wide ? 19 : 21, THEME.gold);
    label(rotFace, ORIENTATION_LABELS[getOrientationPreference()], 12, 0, wide ? 16 : 17, THEME.text, {
      bold: true,
      maxWidth: rotW - 40,
    });
    onTap(rotHit, () => actions.toggleOrientation(), { face: rotFace });
  }

  // Quick sound toggle styled identically to the profile pill (flat glass + thin gold rim, equal height).
  const soundSize = pillH;
  const soundHit = node(header, wide ? 554 : 308, 0, soundSize, soundSize, 'btn:lobbySound');
  const soundFace = panel(soundHit, 0, 0, soundSize, soundSize, {
    fill: THEME.panel,
    alpha: 242,
    radius: soundSize / 2,
    border: THEME.goldDim,
    borderAlpha: sfx.enabled ? 205 : 115,
    shadow: false,
    highlight: true,
  });
  drawIcon(
    soundFace,
    sfx.enabled ? 'soundOn' : 'soundOff',
    0,
    0,
    wide ? 21 : 24,
    sfx.enabled ? THEME.gold : THEME.muted,
  );
  onTap(soundHit, () => {
    sfx.toggle();
    actions.redraw();
  }, { face: soundFace });

  // Subtle fading brass divider rule beneath the header.
  const lineHalf = wide ? 580 : 338;
  const lineY = wide ? -34 : -42;
  const rule = node(header, 0, lineY).addComponent(Graphics);
  rule.lineWidth = 1.2;
  rule.strokeColor = color(THEME.goldDim, 32);
  rule.moveTo(-lineHalf, 0);
  rule.lineTo(-lineHalf * 0.48, 0);
  rule.moveTo(lineHalf * 0.48, 0);
  rule.lineTo(lineHalf, 0);
  rule.stroke();
  rule.strokeColor = color(THEME.gold, 95);
  rule.moveTo(-lineHalf * 0.48, 0);
  rule.lineTo(lineHalf * 0.48, 0);
  rule.stroke();
}

function drawGameCard(
  parent: Node,
  meta: GameCardMeta | typeof MORE_CARD,
  x: number,
  y: number,
  w: number,
  h: number,
  wide: boolean,
  onSelect: () => void,
) {
  const hit = node(parent, x, y, w, h, `btn:${meta.btnName}`);
  const face = node(hit, 0, 0, w, h, 'face');
  const radius = 22;
  const g = face.addComponent(Graphics);

  // Drop shadow
  g.fillColor = color('#000000', 88);
  g.roundRect(-w / 2, -h / 2 - 5, w, h, radius);
  g.fill();

  // Main felt surface
  g.fillColor = color(meta.felt, 250);
  g.roundRect(-w / 2, -h / 2, w, h, radius);
  g.fill();

  const bandH = wide ? 104 : 122;
  const bandY = -h / 2;
  const fanY = bandH / 2 - 12;
  // Feather the light into the felt before it reaches the frame.
  g.fillColor = color(meta.glow, 10);
  for (let i = 0; i < 14; i++) {
    const radius = 0.49 - i * 0.023;
    g.ellipse(0, fanY, w * radius, (h - bandH) * radius);
    g.fill();
  }

  // Bottom dark info band
  g.fillColor = color(meta.band);
  g.roundRect(-w / 2 + 2, bandY + 2, w - 4, bandH, radius - 2);
  g.fill();
  g.rect(-w / 2 + 2, bandY + bandH * 0.5, w - 4, bandH * 0.52);
  g.fill();

  // Hairline inner parlour border
  const inset = 9;
  g.lineWidth = 1.2;
  g.strokeColor = color('#ffffff', 30);
  g.roundRect(-w / 2 + inset, -h / 2 + inset, w - inset * 2, h - inset * 2, radius - 7);
  g.stroke();

  // Subtle divider above info band
  g.lineWidth = 1;
  g.strokeColor = color('#ffffff', 32);
  g.moveTo(-w / 2 + 18, bandY + bandH);
  g.lineTo(w / 2 - 18, bandY + bandH);
  g.stroke();

  // Top glossy specular highlight
  g.strokeColor = color('#ffffff', 40);
  g.lineWidth = 2;
  g.moveTo(-w / 2 + radius, h / 2 - 2);
  g.lineTo(w / 2 - radius, h / 2 - 2);
  g.stroke();

  // Outer card rim border
  g.lineWidth = 1.6;
  g.strokeColor = color(THEME.gold, 90);
  g.roundRect(-w / 2, -h / 2, w, h, radius);
  g.stroke();

  const spread = meta.id === 'nn' ? 3.85 : meta.id === 'ddz' ? 3.25 : 2.95;
  const cardW = Math.min(w / spread, (h - bandH) * 0.39);
  const fan = node(face, 0, fanY, w, h - bandH, 'fan');
  if (meta.id === 'more') {
    for (const i of [-1, 1, 0]) card(fan, i * cardW * 0.7, i ? -8 : 4, cardW, undefined, -i * 18);
  } else {
    const scale = cardW / 54;
    for (const item of meta.cards) {
      card(fan, item.dx * scale, item.dy * scale, cardW, item.card, item.angle,
        meta.id === 'ddz' && item.card.rank >= 15 ? { cornerOnly: true } : undefined);
    }
    badge(face, meta.players, -w / 2 + (wide ? 70 : 80), h / 2 - (wide ? 36 : 42), {
      fill: meta.band, alpha: 225, textFill: THEME.text, border: meta.glow,
      size: wide ? 18 : 22, width: wide ? 98 : 112, height: wide ? 34 : 40,
    });
  }

  const titleY = bandY + (wide ? 68 : 80);
  label(face, meta.title, -w / 2 + 26, titleY, wide ? 32 : 38, THEME.goldBright, {
    bold: true,
    align: 'left',
    maxWidth: w - 80,
  });
  label(face, meta.tagline, -w / 2 + 26, bandY + (wide ? 30 : 34), wide ? 20 : 24, THEME.text, {
    align: 'left',
    maxWidth: w - 52,
  });
  const arrowX = w / 2 - 36;
  g.strokeColor = color(THEME.gold);
  g.lineWidth = 3;
  g.moveTo(arrowX - 5, titleY + 9);
  g.lineTo(arrowX + 4, titleY);
  g.lineTo(arrowX - 5, titleY - 9);
  g.stroke();

  onTap(hit, onSelect, { face });
}

function drawGames(root: Node, form: LobbyForm, actions: LobbyActions, wide: boolean) {
  const more = form.page === 'more';
  const entries = more ? MORE_GAMES : [...HOME_GAMES.map(getGameMeta), MORE_CARD];
  const columns = wide ? entries.length : more ? 1 : 2;
  const w = wide ? (more ? 408 : 275) : more ? 580 : 328;
  const h = wide ? (more ? 438 : 366) : more ? 470 : 430;
  const top = wide ? (more ? -24 : 48) : more ? 224 : 296;
  entries.forEach((meta, i) => {
    const x = (i % columns - (columns - 1) / 2) * (w + 20);
    const y = top - Math.floor(i / columns) * (h + 22);
    drawGameCard(root, meta, x, y, w, h, wide, () => {
      if (meta.id === 'more') {
        form.page = 'more';
      } else {
        Object.assign(form, loadOptions(meta.id));
        saveGame(meta.id);
        form.page = 'settings';
      }
      actions.redraw();
    });
  });
}

type OptionKey = keyof typeof CHOICES;

interface OptionRow {
  key: OptionKey;
  title: string;
  text(value: any): string;
  /** Button name prefix when it differs from the key. */
  name?: string;
}

const COMMON_ROWS: OptionRow[] = [
  { key: 'totalHands', name: 'hands', title: '局数', text: (v) => `${v}局` },
  { key: 'baseStake', title: '底分', text: (v) => `${v}分` },
  { key: 'turnSeconds', title: '限时', text: (v) => `${v}秒` },
];

const GAME_ROWS: Record<GameType, OptionRow[]> = {
  zjh: [
    { key: 'maxLevel', title: '封顶', text: (v) => `${v}` },
    { key: 'maxRound', title: '轮数', text: (v) => `${v}轮` },
  ],
  holdem: [
    { key: 'bigBlind', title: '盲注', text: (v) => `${v / 2}/${v}` },
    { key: 'buyInBB', title: '带入', text: (v) => `${v}BB` },
  ],
  ddz: [
    { key: 'ddzMode', title: '叫法', text: (v) => (v === 'rob' ? '抢地主' : '叫分') },
    { key: 'ddzCap', title: '封顶', text: (v) => (v ? `${v}倍` : '不封顶') },
  ],
  pdk: [],
  nn: [
    { key: 'nnBanker', title: '坐庄', text: (v) => v === 'fixed' ? '固定坐庄' : '抢庄牛牛' },
    { key: 'nnMode', title: '倍数', text: (v) => v === 'crazy' ? '疯狂' : '经典' },
  ],
};

const GAME_TOGGLES: Record<GameType, { key: OptionKey; text: string }[]> = {
  zjh: [{ key: 'rule235', text: '235' }],
  holdem: [{ key: 'runTwice', text: '发两次' }],
  ddz: [{ key: 'ddzDouble', text: '加倍' }, { key: 'ddzShow', text: '明牌' }],
  pdk: [],
  nn: [],
};

/** One line under the game name, following the current choices. */
function ruleSummary(form: LobbyForm): string {
  if (form.game === 'zjh') return form.rule235 ? '杂色 235 胜豹子' : '豹子 > 同花顺 > 金花';
  if (form.game === 'holdem') {
    return `小盲 ${form.bigBlind / 2} / 大盲 ${form.bigBlind} · 带入 ${form.bigBlind * form.buyInBB}`;
  }
  if (form.game === 'ddz') {
    const mode = form.ddzMode === 'rob' ? '抢地主翻倍' : '叫分翻倍';
    return `${mode} · ${form.ddzCap ? `封顶 ${form.ddzCap} 倍` : '不封顶'}`;
  }
  if (form.game === 'nn' && form.nnBanker === 'fixed') return '有牛连庄 · 无牛顺时针换庄';
  if (form.game === 'nn') return form.nnMode === 'crazy' ? '疯狂倍数 · 牛牛 10 倍' : '经典倍数 · 牛牛 4 倍';
  return getGameMeta(form.game).ruleHint;
}

function renderCreate(root: Node, form: LobbyForm, actions: LobbyActions, wide: boolean) {
  const meta = getGameMeta(form.game);
  const rows = [...COMMON_ROWS, ...GAME_ROWS[form.game]];
  if (form.game === 'nn' && form.nnBanker === 'fixed') rows.splice(rows.length - 1, 0, {
    key: 'nnFirst', title: '首庄', text: (v) => v === 'host' ? '房主坐庄' : '随机坐庄',
  });
  const step = wide ? 54 : 104;
  const boxH = (wide ? 204 : 354) + rows.length * step;
  const boxW = wide ? 854 : 676;
  const box = panel(root, 0, -22, boxW, boxH, {
    fill: THEME.panel,
    alpha: 238,
    radius: wide ? 24 : 26,
    border: THEME.border,
  });

  const innerW = boxW - 64;
  const topY = boxH / 2 - (wide ? 44 : 76);
  const toggles = GAME_TOGGLES[form.game];
  const toggleW = wide ? 124 : 142;
  const toggleGap = 12;
  const togglesW = toggles.length * toggleW + Math.max(0, toggles.length - 1) * toggleGap;

  const titleY = topY + (wide ? 12 : 20);
  const titleSize = wide ? 27 : 35;
  label(box, meta.title, -innerW / 2, titleY, titleSize, THEME.goldBright, {
    bold: true,
    align: 'left',
    maxWidth: wide ? 128 : 180,
  });

  badge(box, meta.players, -innerW / 2 + meta.title.length * titleSize + (wide ? 60 : 72), titleY, {
    fill: meta.felt, border: meta.glow, textFill: THEME.text,
    width: wide ? 86 : 106, height: wide ? 28 : 36, size: wide ? 16 : 20,
  });
  label(box, ruleSummary(form), -innerW / 2, topY - (wide ? 17 : 26), wide ? 18 : 22, THEME.muted, {
    align: 'left',
    maxWidth: innerW - togglesW - 12,
  });
  toggles.forEach(({ key, text }, i) => {
    const on = Boolean(form[key]);
    button(box, {
      name: key,
      text: `${text} ${on ? '开' : '关'}`,
      x: innerW / 2 - togglesW + toggleW / 2 + i * (toggleW + toggleGap),
      y: topY,
      width: toggleW,
      height: wide ? 46 : 70,
      radius: 12,
      size: wide ? 19 : 23,
      fill: on ? THEME.amber : THEME.panelSoft,
      border: on ? THEME.goldBright : THEME.border,
      textFill: on ? THEME.bgDeep : THEME.muted,
      onClick: () => {
        (form as any)[key] = !on;
        saveOptions(form);
        actions.redraw();
      },
    });
  });

  // Subtle horizontal divider
  const divY = topY - (wide ? 40 : 68);
  const div = node(box, 0, divY).addComponent(Graphics);
  div.strokeColor = color(THEME.border, 125);
  div.lineWidth = 1.5;
  div.moveTo(-innerW / 2, 0);
  div.lineTo(innerW / 2, 0);
  div.stroke();

  const groupW = innerW - 100;
  const gap = 10;
  const btnH = wide ? 44 : 80;
  const fontSize = wide ? 20 : 25;
  const labelSize = wide ? 21 : 27;
  const firstY = divY - (wide ? 34 : 68);

  rows.forEach(({ key, title, text, name = key }, r) => {
    const y = firstY - r * step;
    const values: readonly unknown[] = CHOICES[key];
    const btnW = (groupW - gap * (values.length - 1)) / values.length;
    label(box, title, -innerW / 2, y, labelSize, THEME.text, {
      align: 'left',
      maxWidth: innerW - groupW - 8,
    });
    values.forEach((value, i) => {
      const active = form[key] === value;
      const choice = button(box, {
        name: `${name}${value}`,
        text: text(value),
        x: innerW / 2 - groupW + btnW / 2 + i * (btnW + gap),
        y,
        width: btnW,
        height: btnH,
        radius: 12,
        size: fontSize,
        fill: active ? THEME.secondary : THEME.panelSoft,
        border: active ? THEME.gold : THEME.border,
        textFill: active ? THEME.goldBright : THEME.text,
        onClick: () => {
          if (active) return;
          (form as any)[key] = value;
          saveOptions(form);
          actions.redraw();
        },
      });
      if (active) drawIcon(choice, 'check', btnW / 2 - 18, 2, wide ? 18 : 21, THEME.goldBright);
    });
  });

  // Compact live summary above CTA
  const summary = [
    `${form.totalHands} 局`, `底分 ${form.baseStake}`, `限时 ${form.turnSeconds} 秒`,
    ...(form.game === 'zjh' && form.rule235 ? ['235'] : []),
    ...(form.game === 'holdem' && form.runTwice ? ['发两次'] : []),
    ...(form.game === 'ddz' && form.ddzDouble ? ['加倍'] : []),
    ...(form.game === 'ddz' && form.ddzShow ? ['明牌'] : []),
  ].join(' · ');
  const bottom = -boxH / 2;
  label(box, summary, 0, bottom + (wide ? 91 : 158), wide ? 17 : 22, THEME.muted, { maxWidth: innerW });

  // Primary CTA button reflecting active game
  button(box, {
    name: 'create',
    text: meta.cta,
    hotkey: 'Enter',
    x: 0,
    y: bottom + (wide ? 46 : 82),
    width: innerW,
    height: wide ? 58 : 94,
    radius: 18,
    size: wide ? 25 : 32,
    fill: THEME.primary,
    border: THEME.gold,
    onClick: actions.create,
  });
}

// Cocos can rotate the game without rotating the phone's system keyboard.
function drawRoomKeypad(root: Node, form: LobbyForm, actions: LobbyActions) {
  const close = () => {
    form.keypadOpen = false;
    actions.redraw();
  };
  backdrop(root, 175, close);
  const modal = panel(root, 0, 0, 640, 550, { fill: THEME.panel, border: THEME.border, radius: 24 });
  modal.addComponent(BlockInputEvents);
  const hint = label(modal, '输入 6 位房号', 0, 236, 23, THEME.muted);
  const display = label(modal, '', 0, 179, 42, THEME.goldBright, { bold: true });
  let revision = 0;
  const update = (value: string) => {
    revision++;
    form.code = value.slice(0, 6);
    display.string = form.code.padEnd(6, '_').split('').join('  ');
    hint.string = '输入 6 位房号';
  };
  update(form.code);
  const paste = async () => {
    const request = ++revision;
    try {
      const code = extractRoomCode(await navigator.clipboard.readText());
      if (!modal.isValid || !form.keypadOpen || request !== revision) return;
      if (code.length === 6) update(code);
      else hint.string = '未找到 6 位房号';
    } catch {
      if (modal.isValid && form.keypadOpen && request === revision) hint.string = '无法粘贴，请手动输入房号';
    }
  };
  const join = actions.join;
  const keys: (number | [string, () => void])[] = [
    1, 2, 3, ['关闭', close],
    4, 5, 6, ['粘贴', paste],
    7, 8, 9, ['清空', () => update('')],
    ['删除', () => update(form.code.slice(0, -1))], 0, ['加入', join],
  ];
  keys.forEach((key, i) => {
    const digit = typeof key === 'number';
    const [text, onClick] = digit ? [String(key), () => update(form.code + key)] as const : key;
    button(modal, {
      name: `code-${text}`,
      text,
      x: onClick === join ? 150 : (i % 4 - 1.5) * 150,
      y: 95 - Math.floor(i / 4) * 100,
      width: onClick === join ? 288 : 138,
      height: 88,
      size: digit ? 34 : 26,
      fill: onClick === join ? THEME.primary : THEME.secondary,
      onClick,
    });
  });
}

function drawJoin(root: Node, form: LobbyForm, actions: LobbyActions, wide: boolean) {
  if (wide) {
    const joinCard = panel(root, 0, -222, 676, 112, {
      fill: THEME.panel,
      alpha: 238,
      radius: 24,
      border: THEME.border,
    });
    const field = { name: 'code', x: -108, y: 0, width: 404, height: 64 };
    const placeholder = '输入或粘贴 6 位房号';
    const openKeypad = () => {
      form.keypadOpen = true;
      actions.redraw();
    };
    const mobile = getViewport().isMobile;
    if (mobile) {
      button(joinCard, {
        ...field, text: form.code || placeholder, size: 22, fill: THEME.bgDeep, onClick: openKeypad,
      });
    } else {
      const code = input(joinCard, { ...field, value: form.code, placeholder, fontSize: 22, maxLength: 64 });
      code.node.on('text-changed', () => {
        const cleaned = extractRoomCode(code.string);
        form.code = cleaned;
        if (code.string !== cleaned) code.string = cleaned;
      });
    }
    button(joinCard, {
      name: 'join',
      text: '加入房间',
      x: 216,
      y: 0,
      width: 188,
      height: 64,
      radius: 15,
      size: 23,
      fill: THEME.secondary,
      border: THEME.border,
      onClick: mobile && form.code.length !== 6 ? openKeypad : actions.join,
    });
    return;
  }

  const joinCard = panel(root, 0, -488, 676, 140, {
    fill: THEME.panel,
    alpha: 238,
    radius: 26,
    border: THEME.border,
  });
  const code = input(joinCard, {
    name: 'code',
    value: form.code,
    placeholder: '输入或粘贴 6 位房号',
    x: -104,
    y: 0,
    width: 396,
    height: 86,
    fontSize: 26,
    maxLength: 64,
  });
  code.node.on('text-changed', () => {
    const cleaned = extractRoomCode(code.string);
    form.code = cleaned;
    if (code.string !== cleaned) code.string = cleaned;
  });
  button(joinCard, {
    name: 'join',
    text: '加入房间',
    x: 204,
    y: 0,
    width: 196,
    height: 86,
    radius: 18,
    size: 30,
    fill: THEME.secondary,
    border: THEME.border,
    onClick: actions.join,
  });
}

function drawProfileModal(root: Node, form: LobbyForm, actions: LobbyActions, wide: boolean) {
  if (!form.profileOpen) return;
  const close = () => {
    form.profileOpen = false;
    actions.redraw();
  };

  backdrop(root, 175, close);
  const w = wide ? 560 : 650;
  const h = wide ? 496 : 560;
  const modal = panel(root, 0, 0, w, h, {
    fill: THEME.panel,
    alpha: 248,
    radius: 26,
    border: THEME.goldDim,
    borderAlpha: 215,
  });

  const titleY = wide ? 208 : 234;
  label(modal, '玩家名片', -w / 2 + 34, titleY, wide ? 26 : 30, THEME.goldBright, {
    bold: true,
    align: 'left',
    maxWidth: 160,
  });
  label(modal, '牌桌展示信息', -w / 2 + (wide ? 156 : 172), titleY - 1, wide ? 16 : 19, THEME.muted, {
    align: 'left',
    maxWidth: 180,
  });
  button(modal, {
    name: 'closeProfile',
    text: '',
    icon: 'close',
    x: w / 2 - 42,
    y: titleY,
    width: wide ? 48 : 56,
    height: wide ? 48 : 56,
    radius: 14,
    fill: THEME.panelSoft,
    border: THEME.border,
    onClick: close,
  });

  const inputY = wide ? 128 : 144;
  const name = input(modal, {
    name: 'nickname',
    value: form.nickname,
    placeholder: '输入你的昵称',
    x: wide ? 20 : 22,
    y: inputY,
    width: wide ? 304 : 362,
    height: wide ? 64 : 74,
    fontSize: wide ? 24 : 28,
    maxLength: 12,
  });
  name.node.on('text-changed', () => (form.nickname = name.string));

  const diceBtn = button(modal, {
    name: 'randomName',
    text: '',
    icon: 'dice',
    x: wide ? 214 : 248,
    y: inputY,
    width: wide ? 64 : 76,
    height: wide ? 64 : 74,
    radius: 16,
    fill: THEME.panelSoft,
    border: THEME.goldDim,
    textFill: THEME.goldBright,
    onClick: () => {
      form.nickname = randomNickname(form.nickname);
      name.string = form.nickname;
      const iconNode = diceBtn.children[0];
      if (iconNode) {
        tween(iconNode).stop();
        tween(iconNode).by(0.32, { angle: -360 }, { easing: 'backOut' }).start();
      }
    },
  });

  const divY = wide ? 74 : 84;
  const div = node(modal, 0, divY).addComponent(Graphics);
  div.strokeColor = color(THEME.border, 120);
  div.lineWidth = 1.5;
  div.moveTo(-w / 2 + 34, 0);
  div.lineTo(w / 2 - 34, 0);
  div.stroke();

  label(modal, '选择头像', -w / 2 + 34, wide ? 46 : 54, wide ? 18 : 22, THEME.muted, {
    align: 'left',
    maxWidth: 160,
  });

  button(modal, {
    name: 'doneProfile',
    text: '完成',
    x: 0,
    y: wide ? -206 : -226,
    width: wide ? 240 : 320,
    height: wide ? 56 : 68,
    radius: 16,
    size: wide ? 23 : 28,
    fill: THEME.primary,
    border: THEME.gold,
    onClick: close,
  });

  if (!reducedMotion()) {
    modal.setScale(0.94, 0.94, 1);
    const op = setOpacity(modal, 0);
    tween(modal).to(0.16, { scale: new Vec3(1, 1, 1) }, { easing: 'backOut' }).start();
    tween(op).to(0.14, { opacity: 255 }).start();
  }
}

function drawProfileAvatars(root: Node, form: LobbyForm, actions: LobbyActions, wide: boolean) {
  if (!form.profileOpen) return;
  const w = wide ? 560 : 650;
  const previewX = -w / 2 + (wide ? 86 : 94);
  const previewY = wide ? 128 : 144;
  const previewR = wide ? 40 : 46;
  const preview = node(root, previewX, previewY);
  ring(preview, 0, 0, previewR + 6, THEME.gold, 2.5, 190);
  ring(preview, 0, 0, previewR + 2, THEME.goldBright, 1.5, 95);
  avatar(preview, form.avatar, 0, 0, previewR);

  const stepX = wide ? 116 : 140;
  const stepY = wide ? 98 : 104;
  const startX = -stepX * 1.5;
  const startY = wide ? -10 : -14;
  AVATARS.forEach((_, i) => {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const x = startX + col * stepX;
    const y = startY - row * stepY;
    const selected = i === form.avatar;
    const choice = node(root, x, y, wide ? 92 : 108, wide ? 92 : 102, `btn:avatar${i}`);
    if (selected) {
      ring(choice, 0, 0, wide ? 40 : 44, THEME.gold, wide ? 3.5 : 4, 240);
      ring(choice, 0, 0, wide ? 45 : 49, THEME.goldBright, 1.5, 95);
    }
    avatar(choice, i, 0, 0, selected ? (wide ? 34 : 38) : wide ? 31 : 34);
    if (selected) {
      const tick = circle(
        choice,
        wide ? 26 : 29,
        wide ? -24 : -27,
        wide ? 12 : 13,
        THEME.gold,
        255,
        THEME.panel,
        2,
      );
      drawIcon(tick, 'check', 0, 0, wide ? 13 : 14, THEME.bgDeep);
    }
    onTap(choice, () => {
      form.avatar = i;
      actions.redraw();
    });
  });
}

export function renderLobby(root: Node, form: LobbyForm, actions: LobbyActions) {
  const vp = getViewport();
  section(root, 'backdrop', null, drawParlourBackdrop);
  // Keep text inputs in separate sections so toggling options or avatars never drops focus.
  section(root, 'header', [form.page, form.nickname, form.avatar, sfx.enabled, vp.isMobile, getOrientationPreference()], (layer) =>
    drawHeader(layer, form, actions, vp.landscape),
  );
  const page = section(root, 'lobby-page', form.page, (layer) => {
    if (form.page !== 'settings') drawGames(layer, form, actions, vp.landscape);
  });
  if (form.page === 'settings') {
    section(page, 'create', [form.game, ...Object.keys(CHOICES).map((key) => form[key as keyof typeof CHOICES])],
      (layer) => renderCreate(layer, form, actions, vp.landscape));
  }
  // Only the keypad needs the value in the render key; rebuilding an EditBox drops focus.
  const keypad = form.page === 'home' && vp.isMobile && vp.landscape;
  if (!keypad) form.keypadOpen = false;
  if (form.page === 'home') {
    section(page, 'join', [keypad, keypad && form.code], (layer) =>
      drawJoin(layer, form, actions, vp.landscape));
  }
  section(root, 'room-keypad', Boolean(form.keypadOpen), (layer) => {
    if (form.keypadOpen) drawRoomKeypad(layer, form, actions);
  });
  section(root, 'profile-modal', Boolean(form.profileOpen), (layer) =>
    drawProfileModal(layer, form, actions, vp.landscape),
  );
  section(root, 'profile-avatars', form.profileOpen ? form.avatar : null, (layer) =>
    drawProfileAvatars(layer, form, actions, vp.landscape),
  );
}
