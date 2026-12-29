import { BlockInputEvents, Graphics, Node, tween, Vec3 } from 'cc';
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
    tagline: '无限注边池对决',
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
    tagline: '经典叫分炸弹翻倍',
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
    tagline: '16 张有牌必出',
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

let lastSelectedGame: GameType | null = null;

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
  if (wide) {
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
    label(header, '私人牌室 · 五大玩法', -366, -1, 18, THEME.muted, {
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
  meta: GameCardMeta,
  x: number,
  y: number,
  w: number,
  h: number,
  selected: boolean,
  wide: boolean,
  onSelect: () => void,
) {
  const hit = node(parent, x, y, w, h, `btn:${meta.btnName}`);
  const face = node(hit, 0, 0, w, h, 'face');
  const radius = 22;
  const g = face.addComponent(Graphics);

  // Drop shadow
  g.fillColor = color('#000000', selected ? 120 : 88);
  g.roundRect(-w / 2, -h / 2 - (selected ? 8 : 5), w, h, radius);
  g.fill();

  // Optional outer warm glow when selected
  if (selected) {
    g.strokeColor = color(THEME.goldBright, 70);
    g.lineWidth = 7;
    g.roundRect(-w / 2 - 1, -h / 2 - 1, w + 2, h + 2, radius + 1);
    g.stroke();
  }

  // Main felt surface
  g.fillColor = color(meta.felt, 250);
  g.roundRect(-w / 2, -h / 2, w, h, radius);
  g.fill();

  // Soft multi-step elliptical table light above the card fan (no hard edge).
  const glowY = h * 0.15;
  const glowLayers: [number, number, number][] = [
    [0.44, 0.31, selected ? 28 : 18],
    [0.34, 0.24, selected ? 40 : 26],
    [0.24, 0.17, selected ? 48 : 30],
  ];
  for (const [fx, fy, a] of glowLayers) {
    g.fillColor = color(meta.glow, a);
    g.ellipse(0, glowY, w * fx, h * fy);
    g.fill();
  }

  // Bottom dark info band
  const bandH = wide ? 86 : 78;
  const bandY = -h / 2;
  g.fillColor = color(meta.band, 226);
  g.roundRect(-w / 2 + 2, bandY + 2, w - 4, bandH, radius - 2);
  g.fill();
  g.rect(-w / 2 + 2, bandY + bandH * 0.5, w - 4, bandH * 0.52);
  g.fill();

  // Hairline inner parlour border
  const inset = 9;
  g.lineWidth = 1.2;
  g.strokeColor = color(selected ? THEME.gold : '#ffffff', selected ? 120 : 30);
  g.roundRect(-w / 2 + inset, -h / 2 + inset, w - inset * 2, h - inset * 2, radius - 7);
  g.stroke();

  // Subtle brass corner dots inside the upper felt frame (keeps the bottom text band spotless).
  const dotX = w / 2 - 20;
  const topDotY = h / 2 - 20;
  const midDotY = bandY + bandH + 10;
  g.fillColor = color(selected ? THEME.goldBright : THEME.goldDim, selected ? 190 : 80);
  for (const sx of [-1, 1]) {
    g.circle(sx * dotX, topDotY, selected ? 2.2 : 1.6);
    g.circle(sx * dotX, midDotY, selected ? 2.0 : 1.5);
  }
  g.fill();

  // Subtle divider above info band
  g.lineWidth = 1;
  g.strokeColor = color(selected ? THEME.gold : '#ffffff', selected ? 85 : 22);
  g.moveTo(-w / 2 + 18, bandY + bandH);
  g.lineTo(w / 2 - 18, bandY + bandH);
  g.stroke();

  // Bottom gold accent bar on the active table card.
  if (selected) {
    g.strokeColor = color(THEME.goldBright, 225);
    g.lineWidth = 3;
    g.moveTo(-w * 0.24, bandY + 3);
    g.lineTo(w * 0.24, bandY + 3);
    g.stroke();
  }

  // Top glossy specular highlight
  g.strokeColor = color('#ffffff', selected ? 62 : 28);
  g.lineWidth = 2;
  g.moveTo(-w / 2 + radius, h / 2 - 2);
  g.lineTo(w / 2 - radius, h / 2 - 2);
  g.stroke();

  // Outer card rim border
  g.lineWidth = selected ? 2.8 : 1.6;
  g.strokeColor = color(selected ? THEME.goldBright : THEME.border, selected ? 255 : 175);
  g.roundRect(-w / 2, -h / 2, w, h, radius);
  g.stroke();

  // Signature vector card fan on a dedicated node so selection animates cleanly.
  const cardW = wide ? 54 : 48;
  const fanBaseY = (wide ? 32 : 28) + (selected ? 4 : 0);
  const fanScale = wide ? 1 : 0.88;
  const fanNode = node(face, 0, fanBaseY, 160, 100, 'fan');
  for (const item of meta.cards) {
    card(
      fanNode,
      item.dx * fanScale,
      item.dy * fanScale,
      cardW,
      item.card,
      item.angle,
      meta.id === 'ddz' && item.card.rank >= 15 ? { cornerOnly: true } : undefined,
    );
  }
  if (selected && lastSelectedGame !== null && lastSelectedGame !== meta.id && !reducedMotion()) {
    fanNode.setScale(0.92, 0.92, 1);
    fanNode.setPosition(0, fanBaseY - 7, 0);
    tween(fanNode)
      .to(0.22, { scale: new Vec3(1, 1, 1), position: new Vec3(0, fanBaseY, 0) }, { easing: 'backOut' })
      .start();
  }

  // Top-left player count pill
  badge(face, meta.players, -w / 2 + (wide ? 54 : 50), h / 2 - (wide ? 26 : 24), {
    fill: '#000000',
    alpha: 145,
    textFill: selected ? THEME.goldBright : THEME.text,
    border: selected ? THEME.goldDim : meta.glow,
    size: 14,
    width: wide ? 78 : 74,
    height: wide ? 26 : 24,
  });

  // Top-right selected check medallion
  if (selected) {
    const tick = circle(face, w / 2 - 28, h / 2 - 26, wide ? 14 : 13, THEME.gold, 255, THEME.panel, 2);
    drawIcon(tick, 'check', 0, 0, wide ? 15 : 14, THEME.bgDeep);
  }

  // Bottom title, tagline, and subtle selection affordance on the right.
  label(face, meta.title, -w / 2 + 22, bandY + (wide ? 56 : 50), wide ? 28 : 27, selected ? THEME.goldBright : THEME.text, {
    bold: true,
    align: 'left',
    maxWidth: w - 108,
  });
  label(face, meta.tagline, -w / 2 + 22, bandY + (wide ? 24 : 22), wide ? 17 : 18, selected ? '#c9dfd5' : '#9ab9ac', {
    align: 'left',
    maxWidth: w - 40,
  });
  if (selected) {
    badge(face, '已选', w / 2 - 42, bandY + (wide ? 54 : 49), {
      fill: '#47300d',
      alpha: 215,
      textFill: THEME.goldBright,
      border: THEME.goldDim,
      size: 13,
      width: 50,
      height: 22,
    });
  } else {
    label(face, '›', w / 2 - 26, bandY + (wide ? 42 : 39), 30, THEME.muted, { bold: true, alpha: 160 });
  }

  onTap(hit, onSelect, { face });
}

function drawGames(root: Node, form: LobbyForm, actions: LobbyActions, wide: boolean) {
  const h = wide ? 248 : 214;
  const [top, bottom] = wide ? [116, -152] : [418, 184];
  // Three narrow cards above two wide ones, both rows spanning the same width.
  const slots: [x: number, y: number, w: number][] = wide
    ? [
        [-462.5, top, 235],
        [-220, top, 235],
        [22.5, top, 235],
        [-401, bottom, 358],
        [-39, bottom, 358],
      ]
    : [
        [-231, top, 214],
        [0, top, 214],
        [231, top, 214],
        [-174, bottom, 328],
        [174, bottom, 328],
      ];

  GAME_CARDS.forEach((meta, i) => {
    const [x, y, w] = slots[i];
    drawGameCard(root, meta, x, y, w, h, meta.id === form.game, wide, () => {
      if (form.game === meta.id) return;
      Object.assign(form, loadOptions(meta.id));
      saveGame(meta.id);
      actions.redraw();
    });
  });
  lastSelectedGame = form.game;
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

/** Game-specific rows make the card taller; it grows downward and pushes the join card. */
function createBox(game: GameType, wide: boolean) {
  const extra = GAME_ROWS[game].length;
  const step = wide ? (extra ? 46 : 56) : extra ? 60 : 62;
  const height = (wide ? 396 : 392) + (wide ? 32 : 58) * extra;
  const top = wide ? 240 : extra ? 62 : 56;
  return { extra, step, height, top };
}

function renderCreate(root: Node, form: LobbyForm, actions: LobbyActions, wide: boolean) {
  const meta = getGameMeta(form.game);
  const { extra, step, height: boxH, top } = createBox(form.game, wide);
  const boxW = wide ? 416 : 676;
  const box = panel(root, wide ? 372 : 0, top - boxH / 2, boxW, boxH, {
    fill: THEME.panel,
    alpha: 238,
    radius: wide ? 24 : 26,
    border: THEME.border,
  });

  const innerW = wide ? 368 : 612;
  const topY = boxH / 2 - (wide ? 40 : 44);
  const toggles = GAME_TOGGLES[form.game];
  const toggleW = toggles.length > 1 ? (wide ? 88 : 136) : wide ? 108 : 136;
  const toggleGap = wide ? 6 : 10;
  const togglesW = toggles.length * toggleW + Math.max(0, toggles.length - 1) * toggleGap;

  // Top header row: active game name + rule summary and its switches
  label(box, meta.title, -innerW / 2, topY + (toggles.length ? 11 : 0), wide ? 22 : 26, THEME.goldBright, {
    bold: true,
    align: 'left',
    maxWidth: wide ? 128 : 180,
  });

  if (toggles.length) {
    label(box, ruleSummary(form), -innerW / 2, topY - (wide ? 13 : 16), wide ? 13 : 16, THEME.muted, {
      align: 'left',
      maxWidth: Math.min(wide ? 236 : 360, innerW - togglesW - 8),
    });
    toggles.forEach(({ key, text }, i) => {
      const on = Boolean(form[key]);
      button(box, {
        name: key,
        text: `${text} ${on ? '开' : '关'}`,
        x: innerW / 2 - togglesW + toggleW / 2 + i * (toggleW + toggleGap),
        y: topY,
        width: toggleW,
        height: wide ? 38 : 46,
        radius: 12,
        size: wide ? 17 : 21,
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
  } else {
    label(box, ruleSummary(form), innerW / 2, topY, wide ? 15 : 19, THEME.muted, {
      align: 'right',
      maxWidth: wide ? 226 : 390,
    });
  }

  // Subtle horizontal divider
  const fixed = form.game === 'nn' && form.nnBanker === 'fixed';
  const divY = topY - (fixed && !wide ? 28 : 38);
  const div = node(box, 0, divY).addComponent(Graphics);
  div.strokeColor = color(THEME.border, 125);
  div.lineWidth = 1.5;
  div.moveTo(-innerW / 2, 0);
  div.lineTo(innerW / 2, 0);
  div.stroke();

  const groupW = wide ? 310 : 512;
  const gap = wide ? 6 : 10;
  const btnH = wide ? (extra ? 40 : 44) : 52;
  const fontSize = wide ? 18 : 23;
  const labelSize = wide ? 19 : 24;
  const firstY = divY - (wide ? (extra ? 38 : 40) : 38);
  const rows = [...COMMON_ROWS, ...GAME_ROWS[form.game]];
  // Use the summary space for the extra choice without moving the join panel.
  if (fixed) rows.splice(rows.length - 1, 0, {
    key: 'nnFirst', title: '首庄', text: (v) => v === 'host' ? '房主坐庄' : '随机坐庄',
  });

  rows.forEach(({ key, title, text, name = key }, r) => {
    const y = firstY - r * (fixed && !wide ? 56 : step) + (fixed ? 6 : 0);
    const values: readonly unknown[] = CHOICES[key];
    const btnW = (groupW - gap * (values.length - 1)) / values.length;
    label(box, title, -innerW / 2, y, labelSize, THEME.text, {
      align: 'left',
      maxWidth: innerW - groupW - 8,
    });
    values.forEach((value, i) => {
      const active = form[key] === value;
      button(box, {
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
        textFill: active ? THEME.goldBright : THEME.muted,
        onClick: () => {
          if (active) return;
          (form as any)[key] = value;
          saveOptions(form);
          actions.redraw();
        },
      });
    });
  });

  // Compact live summary above CTA
  const summary = [
    `${form.totalHands} 局`, `底分 ${form.baseStake}`, `${form.turnSeconds} 秒`,
    ...(form.game === 'zjh' && form.rule235 ? ['235'] : []),
    ...(form.game === 'holdem' && form.runTwice ? ['发两次'] : []),
    ...(form.game === 'ddz' && form.ddzDouble ? ['加倍'] : []),
    ...(form.game === 'ddz' && form.ddzShow ? ['明牌'] : []),
  ].join(' · ');
  const bottom = -boxH / 2;
  if (!fixed) label(box, summary, 0, bottom + (wide ? 122 : 112), wide ? 15 : 18, THEME.muted, { maxWidth: innerW });

  // Primary CTA button reflecting active game
  button(box, {
    name: 'create',
    text: meta.cta,
    hotkey: 'Enter',
    x: 0,
    y: bottom + (fixed ? 52 : wide ? 70 : 60),
    width: innerW,
    height: wide || fixed ? 64 : 74,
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
  const box = createBox(form.game, wide);
  const createBottom = box.top - box.height;
  if (wide) {
    const joinCard = panel(root, 372, createBottom - 16 - 52, 416, 104, {
      fill: THEME.panel,
      alpha: 238,
      radius: 24,
      border: THEME.border,
    });
    const field = { name: 'code', x: -60, y: 0, width: 248, height: 56 };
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
      text: '加入',
      x: 129,
      y: 0,
      width: 110,
      height: 56,
      radius: 15,
      size: 23,
      fill: THEME.secondary,
      border: THEME.border,
      onClick: mobile && form.code.length !== 6 ? openKeypad : actions.join,
    });
    return;
  }

  const joinCard = panel(root, 0, createBottom - (box.extra ? 16 : 24) - 70, 676, 140, {
    fill: THEME.panel,
    alpha: 238,
    radius: 26,
    border: THEME.border,
  });
  label(joinCard, '加入已有房间', -302, 42, 23, THEME.text, {
    bold: true,
    align: 'left',
    maxWidth: 260,
  });
  const code = input(joinCard, {
    name: 'code',
    value: form.code,
    placeholder: '输入或粘贴 6 位房号',
    x: -104,
    y: -22,
    width: 396,
    height: 72,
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
    text: '加入',
    x: 204,
    y: -22,
    width: 196,
    height: 72,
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
  section(root, 'header', [form.nickname, form.avatar, sfx.enabled, vp.isMobile, getOrientationPreference()], (layer) =>
    drawHeader(layer, form, actions, vp.landscape),
  );
  section(root, 'games', form.game, (layer) => drawGames(layer, form, actions, vp.landscape));
  section(
    root,
    'create',
    [form.game, ...Object.keys(CHOICES).map((key) => form[key as keyof typeof CHOICES])],
    (layer) => renderCreate(layer, form, actions, vp.landscape),
  );
  // Only the keypad needs the value in the render key; rebuilding an EditBox drops focus.
  const keypad = vp.isMobile && vp.landscape;
  if (!keypad) form.keypadOpen = false;
  section(root, 'join', [createBox(form.game, vp.landscape).height, keypad && form.code], (layer) =>
    drawJoin(layer, form, actions, vp.landscape),
  );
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
