import { Graphics, Node, tween, Vec3 } from 'cc';
import { loadGame, loadProfile, roomInUrl, saveGame, type RoomConfig } from '../net/session';
import type { Card, GameType } from '../shared/protocol';
import { getViewport } from '../widgets/layout';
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
  rect,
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
    ruleHint: '小盲 1 / 大盲 2 · 带入 200',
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
  return {
    game: loadGame(),
    nickname: profile?.nickname ?? randomNickname(),
    avatar: profile?.avatar ?? Math.floor(Math.random() * AVATARS.length),
    totalHands: 10,
    baseStake: 1,
    turnSeconds: 20,
    rule235: false,
    code: roomInUrl(),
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
    label(header, '私人牌室 · 四大玩法', -366, -1, 18, THEME.muted, {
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
  const pillW = wide ? 246 : 244;
  const pillH = wide ? 52 : 60;
  const pillX = wide ? 393 : 146;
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
    maxWidth: w - 92,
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
  const w = wide ? 350 : 328;
  const h = wide ? 248 : 214;
  const slots: [number, number][] = wide
    ? [
        [-405, 116],
        [-35, 116],
        [-405, -152],
        [-35, -152],
      ]
    : [
        [-174, 418],
        [174, 418],
        [-174, 184],
        [174, 184],
      ];

  GAME_CARDS.forEach((meta, i) => {
    const [x, y] = slots[i];
    drawGameCard(root, meta, x, y, w, h, meta.id === form.game, wide, () => {
      if (form.game === meta.id) return;
      form.game = meta.id;
      saveGame(meta.id);
      actions.redraw();
    });
  });
  lastSelectedGame = form.game;
}

function renderCreate(root: Node, form: LobbyForm, actions: LobbyActions, wide: boolean) {
  const meta = getGameMeta(form.game);
  const boxW = wide ? 416 : 676;
  const boxH = wide ? 396 : 392;
  const box = panel(root, wide ? 372 : 0, wide ? 42 : -140, boxW, boxH, {
    fill: THEME.panel,
    alpha: 238,
    radius: wide ? 24 : 26,
    border: THEME.border,
  });

  const innerW = wide ? 368 : 612;
  const zjh = form.game === 'zjh';
  const topY = wide ? 158 : 152;

  // Top header row: active game name + rule hint or 235 toggle
  label(box, meta.title, -innerW / 2, topY + (zjh ? 11 : 0), wide ? 22 : 26, THEME.goldBright, {
    bold: true,
    align: 'left',
    maxWidth: wide ? 128 : 180,
  });

  if (zjh) {
    const zjhRule = form.rule235 ? '杂色 235 胜豹子' : '豹子 > 同花顺 > 金花';
    label(box, zjhRule, -innerW / 2, topY - (wide ? 13 : 16), wide ? 13 : 16, THEME.muted, {
      align: 'left',
      maxWidth: wide ? 236 : 360,
    });
    button(box, {
      name: 'rule235',
      text: form.rule235 ? '235 开' : '235 关',
      x: innerW / 2 - (wide ? 54 : 68),
      y: topY,
      width: wide ? 108 : 136,
      height: wide ? 38 : 46,
      radius: 12,
      size: wide ? 17 : 21,
      fill: form.rule235 ? THEME.amber : THEME.panelSoft,
      border: form.rule235 ? THEME.goldBright : THEME.border,
      textFill: form.rule235 ? THEME.bgDeep : THEME.muted,
      onClick: () => {
        form.rule235 = !form.rule235;
        actions.redraw();
      },
    });
  } else {
    label(box, meta.ruleHint, innerW / 2, topY, wide ? 15 : 19, THEME.muted, {
      align: 'right',
      maxWidth: wide ? 226 : 390,
    });
  }

  // Subtle horizontal divider
  const divY = wide ? 120 : 114;
  const div = node(box, 0, divY).addComponent(Graphics);
  div.strokeColor = color(THEME.border, 125);
  div.lineWidth = 1.5;
  div.moveTo(-innerW / 2, 0);
  div.lineTo(innerW / 2, 0);
  div.stroke();

  const btnW = wide ? 86 : 150;
  const btnGap = wide ? 8 : 12;
  const btnH = wide ? 44 : 52;
  const fontSize = wide ? 18 : 23;
  const labelSize = wide ? 19 : 24;
  const groupStartX = innerW / 2 - (btnW * 3 + btnGap * 2) + btnW / 2;

  function row<K extends 'totalHands' | 'baseStake' | 'turnSeconds'>(
    key: K,
    title: string,
    values: LobbyForm[K][],
    y: number,
    unit: string,
  ) {
    label(box, title, -innerW / 2, y, labelSize, THEME.text, {
      align: 'left',
      maxWidth: wide ? 84 : 118,
    });
    values.forEach((value, i) => {
      const active = form[key] === value;
      button(box, {
        name: `${key === 'totalHands' ? 'hands' : key}${value}`,
        text: `${value}${unit}`,
        x: groupStartX + i * (btnW + btnGap),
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
          form[key] = value;
          actions.redraw();
        },
      });
    });
  }

  row('totalHands', '局数', [5, 10, 20], wide ? 80 : 76, '局');
  row('baseStake', '底分', [1, 2, 5], wide ? 24 : 14, '分');
  row('turnSeconds', '限时', [10, 20, 30], wide ? -32 : -48, '秒');

  // Compact live summary above CTA
  const summary = `${form.totalHands} 局 · 底分 ${form.baseStake} · ${form.turnSeconds} 秒${zjh && form.rule235 ? ' · 235' : ''}`;
  label(box, summary, 0, wide ? -76 : -84, wide ? 15 : 18, THEME.muted, { maxWidth: innerW });

  // Primary CTA button reflecting active game
  button(box, {
    name: 'create',
    text: meta.cta,
    hotkey: 'Enter',
    x: 0,
    y: wide ? -128 : -136,
    width: innerW,
    height: wide ? 64 : 74,
    radius: 18,
    size: wide ? 25 : 32,
    fill: THEME.primary,
    border: THEME.gold,
    onClick: actions.create,
  });
}

function drawJoin(root: Node, form: LobbyForm, actions: LobbyActions, wide: boolean) {
  if (wide) {
    const joinCard = panel(root, 372, -224, 416, 104, {
      fill: THEME.panel,
      alpha: 238,
      radius: 24,
      border: THEME.border,
    });
    const code = input(joinCard, {
      name: 'code',
      value: form.code,
      placeholder: '输入或粘贴 6 位房号',
      x: -60,
      y: 0,
      width: 248,
      height: 56,
      fontSize: 22,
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
      x: 129,
      y: 0,
      width: 110,
      height: 56,
      radius: 15,
      size: 23,
      fill: THEME.secondary,
      border: THEME.border,
      onClick: actions.join,
    });
    return;
  }

  const joinCard = panel(root, 0, -430, 676, 140, {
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
  section(root, 'header', [form.nickname, form.avatar, sfx.enabled], (layer) =>
    drawHeader(layer, form, actions, vp.landscape),
  );
  section(root, 'games', form.game, (layer) => drawGames(layer, form, actions, vp.landscape));
  section(
    root,
    'create',
    [form.game, form.totalHands, form.baseStake, form.turnSeconds, form.rule235],
    (layer) => renderCreate(layer, form, actions, vp.landscape),
  );
  section(root, 'join', null, (layer) => drawJoin(layer, form, actions, vp.landscape));
  section(root, 'profile-modal', Boolean(form.profileOpen), (layer) =>
    drawProfileModal(layer, form, actions, vp.landscape),
  );
  section(root, 'profile-avatars', form.profileOpen ? form.avatar : null, (layer) =>
    drawProfileAvatars(layer, form, actions, vp.landscape),
  );
}
