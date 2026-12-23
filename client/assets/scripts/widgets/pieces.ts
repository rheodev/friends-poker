import { Graphics, isValid, Node, sys, Tween, tween, Vec3 } from 'cc';
import { CATEGORY, evaluate, is235 } from '../shared/evaluate';
import { evaluateHoldem, HOLDEM_CATEGORY } from '../shared/holdem-evaluate';
import { decodeCard, type Card, type HandCards } from '../shared/protocol';
import { getViewport } from './layout';
import { quality } from './quality';
import { color, label, node, reducedMotion, setOpacity, THEME } from './ui';

const RANKS: Record<number, string> = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };

// Indices are persisted in player profiles. Keep this order stable.
export const AVATARS = [
  { animal: 'dog', bg: '#925336', fur: '#ffda94' },
  { animal: 'cat', bg: '#415881', fur: '#bbcfea' },
  { animal: 'panda', bg: '#387874', fur: '#fff8e8' },
  { animal: 'fox', bg: '#763848', fur: '#ff9142' },
  { animal: 'tiger', bg: '#844224', fur: '#ffbd43' },
  { animal: 'frog', bg: '#225f50', fur: '#9edc69' },
  { animal: 'monkey', bg: '#65487e', fur: '#ae6542' },
  { animal: 'rabbit', bg: '#a34e70', fur: '#fff3e6' },
] as const;

export type HandTier = 'low' | 'mid' | 'high' | 'epic';

export function handRankInfo(cards: Card[], rule235 = false): { text: string; tier: HandTier } {
  if (cards.length !== 3) return { text: '', tier: 'low' };
  const hand = cards as HandCards;
  if (rule235 && is235(hand)) return { text: '特殊 235', tier: 'epic' };
  const { category } = evaluate(hand);
  switch (category) {
    case CATEGORY.TRIPLE:
      return { text: '豹子', tier: 'epic' };
    case CATEGORY.STRAIGHT_FLUSH:
      return { text: '同花顺', tier: 'epic' };
    case CATEGORY.FLUSH:
      return { text: '金花', tier: 'high' };
    case CATEGORY.STRAIGHT:
      return { text: '顺子', tier: 'high' };
    case CATEGORY.PAIR:
      return { text: '对子', tier: 'mid' };
    default:
      return { text: '单张', tier: 'low' };
  }
}

export function decodeBoard(codes: readonly number[]): Card[] {
  return codes.map(decodeCard);
}

export const decodeCards = decodeBoard;

export function holdemRankInfo(cards: readonly Card[]): { text: string; tier: HandTier } {
  if (cards.length < 5) return { text: '', tier: 'low' };
  const { category, ranks } = evaluateHoldem(cards);
  switch (category) {
    case HOLDEM_CATEGORY.STRAIGHT_FLUSH:
      return { text: ranks[0] === 14 ? '皇家同花顺' : '同花顺', tier: 'epic' };
    case HOLDEM_CATEGORY.QUADS:
      return { text: '四条', tier: 'epic' };
    case HOLDEM_CATEGORY.FULL_HOUSE:
      return { text: '葫芦', tier: 'epic' };
    case HOLDEM_CATEGORY.FLUSH:
      return { text: '同花', tier: 'high' };
    case HOLDEM_CATEGORY.STRAIGHT:
      return { text: '顺子', tier: 'high' };
    case HOLDEM_CATEGORY.TRIPS:
      return { text: '三条', tier: 'high' };
    case HOLDEM_CATEGORY.TWO_PAIR:
      return { text: '两对', tier: 'mid' };
    case HOLDEM_CATEGORY.PAIR:
      return { text: '一对', tier: 'mid' };
    default:
      return { text: '高牌', tier: 'low' };
  }
}

/** Adaptive ambient parlour background for both PC Web landscape and H5 portrait. */
export function drawParlourBackdrop(parent: Node) {
  const vp = getViewport();
  const fullW = Math.max(vp.visibleW + 240, vp.landscape ? 1800 : 1000);
  const fullH = Math.max(vp.visibleH + 240, vp.landscape ? 1100 : 1800);
  const bg = node(parent, 0, 0, fullW, fullH, 'bg');
  const g = bg.addComponent(Graphics);

  // Outer deep vignette covering full ultrawide / tall phone bounds
  g.fillColor = color(THEME.bgDeep);
  g.rect(-fullW / 2, -fullH / 2, fullW, fullH);
  g.fill();

  // Smooth radial jade glow (soft multi-step falloff avoids hard concentric rings).
  const scaleX = vp.landscape ? 1.55 : 1;
  const scaleY = vp.landscape ? 0.66 : 1;
  const glowY = vp.landscape ? 36 : 110;
  const layers = quality.low ? 3 : 10;
  for (let i = 0; i < layers; i++) {
    const t = i / layers;
    const rx = (560 - t * 380) * scaleX;
    const ry = (840 - t * 560) * scaleY;
    const hex = i < layers * 0.4 ? THEME.feltEdge : i < layers * 0.75 ? THEME.felt : THEME.feltLight;
    const alpha = Math.round((quality.low ? 85 : 34) + t * (quality.low ? 12 : 10));
    g.fillColor = color(hex, alpha);
    g.ellipse(0, glowY, rx, ry);
    g.fill();
  }

  // Subtle decorative gold double hairline frame inside visible safe area
  const frameW = Math.min(vp.visibleW - 36, vp.landscape ? 1228 : 688);
  const frameH = Math.min(vp.visibleH - 36, vp.landscape ? 668 : 1268);
  g.strokeColor = color(THEME.goldDim, 58);
  g.lineWidth = 2;
  g.roundRect(-frameW / 2, -frameH / 2, frameW, frameH, 26);
  g.stroke();

  g.strokeColor = color(THEME.goldDim, 30);
  g.lineWidth = 1.5;
  g.roundRect(-frameW / 2 + 10, -frameH / 2 + 10, frameW - 20, frameH - 20, 20);
  g.stroke();

  // Restrained brass L-brackets at the four corners of the inner frame.
  const cx = frameW / 2 - 18;
  const cy = frameH / 2 - 18;
  const arm = 22;
  g.strokeColor = color(THEME.gold, 115);
  g.lineWidth = 1.8;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      g.moveTo(sx * cx, sy * (cy - arm));
      g.lineTo(sx * cx, sy * cy);
      g.lineTo(sx * (cx - arm), sy * cy);
    }
  }
  g.stroke();

  return bg;
}

export const TABLE_THEMES = [
  { id: 'green', name: '经典绿', floor: THEME.bgDeep, edge: THEME.feltEdge, light: THEME.feltLight,
    glow: '#44ad7d', grain: '#b2fad2', rail: THEME.wood, trim: THEME.woodLight },
  { id: 'blue', name: '午夜蓝', floor: '#050e20', edge: '#0b2344', light: '#194e83',
    glow: '#559ed5', grain: '#bbdbff', rail: '#202c41', trim: '#6881a1' },
  { id: 'gold', name: '黑金', floor: '#090807', edge: '#111113', light: '#323033',
    glow: '#97713c', grain: '#ffe5a1', rail: '#493516', trim: THEME.gold },
  { id: 'wine', name: '酒红', floor: '#190810', edge: '#401122', light: '#81263d',
    glow: '#d26676', grain: '#ffc5cb', rail: '#471e1c', trim: '#b96f50' },
];
export let tableTheme = TABLE_THEMES.find(t => t.id === sys.localStorage.getItem('fgf.tableTheme')) ?? TABLE_THEMES[0];

export function setTableTheme(theme: typeof tableTheme) {
  tableTheme = theme;
  sys.localStorage.setItem('fgf.tableTheme', theme.id);
}

/** Adaptive VIP oval poker table: horizontal stadium on PC Web, vertical oval on H5. */
export function drawPokerTable(parent: Node) {
  const vp = getViewport();
  const fullW = Math.max(vp.visibleW + 240, vp.landscape ? 1800 : 1000);
  const fullH = Math.max(vp.visibleH + 240, vp.landscape ? 1100 : 1800);
  const table = node(parent, 0, 0, fullW, fullH, 'table-surface');
  const g = table.addComponent(Graphics);

  // Room floor / dark perimeter
  g.fillColor = color(tableTheme.floor);
  g.rect(-fullW / 2, -fullH / 2, fullW, fullH);
  g.fill();

  // Ambient room halo on wide PC monitors
  if (vp.landscape) {
    g.fillColor = color(tableTheme.edge, 95);
    g.ellipse(0, 32, 740, 390);
    g.fill();
  }

  const cx = 0;
  const cy = vp.landscape ? 34 : 155;
  const railW = vp.landscape ? 1020 : 670;
  const railH = vp.landscape ? 488 : 850 + vp.edge;
  const railR = vp.landscape ? 244 : 290;

  // Ambient shadow beneath table rail
  g.fillColor = color('#000000', 115);
  g.roundRect(cx - railW / 2 - 10, cy - railH / 2 - 14, railW + 20, railH + 18, railR + 8);
  g.fill();

  // Outer mahogany rim
  g.fillColor = color(THEME.woodDark);
  g.roundRect(cx - railW / 2, cy - railH / 2, railW, railH, railR);
  g.fill();

  // Sculpted walnut rail body
  g.fillColor = color(tableTheme.rail);
  g.roundRect(cx - railW / 2 + 8, cy - railH / 2 + 8, railW - 16, railH - 16, railR - 6);
  g.fill();

  // Specular highlight along rail crest
  g.strokeColor = color(tableTheme.trim, 145);
  g.lineWidth = 3;
  g.roundRect(cx - railW / 2 + 16, cy - railH / 2 + 16, railW - 32, railH - 32, railR - 14);
  g.stroke();

  // Fine walnut grain and a brass inlay, following the curve of the rail.
  for (const inset of [5, 11, 19, 23]) {
    g.strokeColor = inset === 5 ? color('#f2bd72', 165) : color('#170807', 112);
    g.lineWidth = inset === 5 ? 2 : 1.5;
    g.roundRect(-railW / 2 + inset, cy - railH / 2 + inset, railW - 2 * inset, railH - 2 * inset, railR - inset);
    g.stroke();
  }

  // Inner padded rail shadow
  const railThickness = vp.landscape ? 54 : 58;
  const innerW = railW - railThickness;
  const innerH = railH - railThickness;
  const innerR = railR - railThickness / 2;
  g.fillColor = color(tableTheme.floor, 220);
  g.roundRect(cx - innerW / 2 - 4, cy - innerH / 2 - 4, innerW + 8, innerH + 8, innerR + 4);
  g.fill();

  // Baize felt layers
  g.fillColor = color(tableTheme.edge);
  g.roundRect(cx - innerW / 2, cy - innerH / 2, innerW, innerH, innerR);
  g.fill();

  // Soft pool of light rather than a hard edge behind the community cards.
  // Slow GPUs get fewer, stronger layers: overdraw of the whole table is the largest fill cost.
  const layers = quality.low ? 3 : 12;
  for (let i = 0; i < layers; i++) {
    const inset = 5 + (i * 36) / layers;
    g.fillColor = color(tableTheme.light, 144 / layers);
    g.roundRect(-innerW / 2 + inset, cy - innerH / 2 + inset, innerW - 2 * inset, innerH - 2 * inset, innerR - inset);
    g.fill();
  }
  const glows = quality.low ? 3 : 10;
  for (let i = 0; i < glows; i++) {
    const t = (i * 10) / glows;
    g.fillColor = color(tableTheme.glow, 70 / glows);
    g.ellipse(0, cy + 12, innerW * (0.46 - t * 0.034), innerH * (0.45 - t * 0.032));
    g.fill();
  }

  // Stable speckle pattern, batched once when the table is laid out.
  g.strokeColor = color(tableTheme.grain, 22);
  g.lineWidth = 1.6;
  for (let i = 1; i <= (quality.low ? 0 : 950); i++) {
    const x = (i * 0.754877666 % 1 - 0.5) * (innerW - 12);
    const y = (i * 0.569840291 % 1 - 0.5) * (innerH - 12);
    const dx = Math.max(0, Math.abs(x) - innerW / 2 + innerR);
    const dy = Math.max(0, Math.abs(y) - innerH / 2 + innerR);
    if (dx * dx + dy * dy > (innerR - 6) ** 2) continue;
    g.moveTo(x, cy + y);
    g.lineTo(x + 2, cy + y + (i % 2 ? 2 : -2));
  }
  g.stroke();

  // Classic casino betting line (gold hairline inset inside felt)
  const lineInset = vp.landscape ? 64 : 72;
  const lineW = innerW - lineInset;
  const lineH = innerH - lineInset;
  const lineR = innerR - lineInset / 2;
  g.strokeColor = color(THEME.gold, 56);
  g.lineWidth = 2;
  g.roundRect(cx - lineW / 2, cy - lineH / 2, lineW, lineH, lineR);
  g.stroke();

  // Subtle inner ornamental diamond emblem at pot center
  g.strokeColor = color(THEME.gold, 34);
  g.lineWidth = 1.5;
  const d = vp.landscape ? 88 : 116;
  const emblemY = vp.landscape ? cy + 12 : cy + 25;
  g.moveTo(cx, emblemY + d);
  g.lineTo(cx + d * (vp.landscape ? 1.15 : 0.85), emblemY);
  g.lineTo(cx, emblemY - d);
  g.lineTo(cx - d * (vp.landscape ? 1.15 : 0.85), emblemY);
  g.close();
  g.stroke();

  g.circle(cx, emblemY, vp.landscape ? 52 : 62);
  g.stroke();

  // Subtle ambient vignette behind bottom hand & control dock
  g.fillColor = color(tableTheme.floor, 115);
  if (vp.landscape) {
    g.rect(-fullW / 2, -fullH / 2, fullW, fullH / 2 - 220);
  } else {
    g.rect(-fullW / 2, -fullH / 2, fullW, fullH / 2 - 460 - vp.edge);
  }
  g.fill();

  return table;
}

/** Framed circular avatar with subtle drop shadow, metallic rim, and warm radial depth. */
export function avatar(parent: Node, index: number, x: number, y: number, radius: number) {
  const { animal, bg, fur } = AVATARS[index] ?? AVATARS[0];
  const target = node(parent, x, y, radius * 2, radius * 2, `avatar:${animal}`);
  const g = target.addComponent(Graphics);

  g.fillColor = color('#000000', 95);
  g.circle(0, -3, radius + 2);
  g.fill();

  g.fillColor = color(bg);
  g.circle(0, 0, radius);
  g.fill();

  g.lineWidth = radius * 0.065;
  g.strokeColor = color('#efd397');
  g.circle(0, 0, radius - g.lineWidth * 0.5);
  g.stroke();

  // A common 100-unit portrait grid keeps facial features legible at every seat size.
  const u = radius / 50;
  const ink = '#302128';
  const cream = '#fff4d9';
  const oval = (cx: number, cy: number, rx: number, ry: number, fill: string) => {
    g.fillColor = color(fill);
    g.ellipse(cx * u, cy * u, rx * u, ry * u);
    g.fill();
  };
  const ear = (side: number, size: number, fill: string) => {
    g.fillColor = color(fill);
    g.moveTo(side * (21 + size) * u, 6 * u);
    g.lineTo(side * 24 * u, (14 + size * 1.55) * u);
    g.lineTo(side * (21 - size) * u, 16 * u);
    g.close();
    g.fill();
  };
  const cy = animal === 'rabbit' ? -9 : -4;
  for (const s of [-1, 1]) {
    switch (animal) {
      case 'rabbit':
        oval(s * 13, 20, 9, 20, fur);
        oval(s * 13, 21, 4, 14, '#ee96a0');
        break;
      case 'cat':
      case 'fox':
        ear(s, 13, fur);
        ear(s, 8, '#b65556');
        break;
      case 'frog':
        oval(s * 16, 14, 15, 15, fur);
        break;
      case 'dog':
        oval(s * 27, 6, 12, 19, '#693726');
        break;
      default: {
        const monkey = animal === 'monkey';
        oval(s * 26, monkey ? 0 : 18, 13, 13, animal === 'panda' ? ink : fur);
        if (animal !== 'panda') oval(s * 26, monkey ? 0 : 18, 7, 7, '#eb926e');
      }
    }
  }
  oval(0, cy, 31, 27, fur);
  if (animal === 'tiger') {
    for (const s of [-1, 0, 1]) oval(10 * s, 15, 3, s ? 6 : 8, ink);
  }
  for (const s of [-1, 1]) {
    if (animal === 'panda') oval(s * 13, 0, 10, 12, ink);
    if (animal === 'dog' && s === -1) oval(-13, 1, 10, 12, '#c58144');
    if (animal === 'monkey') oval(s * 10, 0, 14, 17, '#ffcf91');
    if (animal === 'fox') oval(s * 14, -14, 15, 10, cream);
    if (animal === 'frog') oval(s * 15, 12, 10, 10, cream);
    const ex = s * (animal === 'frog' ? 15 : 13);
    const ey = animal === 'frog' ? 12 : cy + 5;
    if (animal === 'panda') oval(ex, ey, 5.5, 6, cream);
    oval(ex, ey, 4, 5, ink);
    oval(ex - 1, ey + 2, 1.5, 1.5, '#ffffff');
    oval(s * 21, cy - 6, 5, 2.6, '#f28d7d');
  }
  const frog = animal === 'frog';
  if (!frog) {
    oval(0, cy - 12, 13, 10, cream);
    oval(0, cy - 7, 5, 3.5, animal === 'rabbit' ? '#cf637a' : ink);
  }
  g.lineWidth = 2.8 * u;
  g.strokeColor = color(ink);
  const smile = frog ? 13 : 6;
  g.moveTo(-smile * u, (cy - 12) * u);
  g.quadraticCurveTo(0, (cy - 19) * u, smile * u, (cy - 12) * u);
  g.stroke();
  return target;
}

/** Vector-drawn playing card suit pip (crisp on every OS/browser). */
function drawSuit(g: Graphics, suit: number, cx: number, cy: number, size: number, hex: string) {
  g.fillColor = color(hex);
  // Negative size turns the bottom index upside down.
  const s = size * 0.5;
  switch (suit) {
    case 3: // Diamond ♦
      g.moveTo(cx, cy + s * 1.12);
      g.lineTo(cx + s * 0.88, cy);
      g.lineTo(cx, cy - s * 1.12);
      g.lineTo(cx - s * 0.88, cy);
      g.close();
      g.fill();
      break;
    case 1: // Heart ♥
    case 0: { // Spade ♠
      const t = suit === 1 ? s : -s;
      const y = cy + (suit === 1 ? 0 : s * 0.18);
      const h = suit === 1 ? t : t * 0.84;
      g.moveTo(cx, y + h * 0.48);
      g.bezierCurveTo(cx - t * 0.4, y + h * 1.25, cx - t, y + h * 0.86, cx - t, y + h * 0.3);
      g.bezierCurveTo(cx - t, y - h * 0.2, cx - t * 0.4, y - h * 0.55, cx, y - h);
      g.bezierCurveTo(cx + t * 0.4, y - h * 0.55, cx + t, y - h * 0.2, cx + t, y + h * 0.3);
      g.bezierCurveTo(cx + t, y + h * 0.86, cx + t * 0.4, y + h * 1.25, cx, y + h * 0.48);
      g.close();
      g.fill();
      break;
    }
    case 2: {
      // Club ♣
      const r = s * 0.44;
      g.circle(cx, cy + r * 1.18, Math.abs(r));
      g.circle(cx - r, cy - r * 0.2, Math.abs(r));
      g.circle(cx + r, cy - r * 0.2, Math.abs(r));
      g.fill();
      break;
    }
  }
  if (suit === 0 || suit === 2) {
    g.moveTo(cx - s * 0.12, cy);
    g.lineTo(cx + s * 0.12, cy);
    g.bezierCurveTo(cx + s * 0.1, cy - s * 0.5, cx + s * 0.18, cy - s * 0.8, cx + s * 0.42, cy - s);
    g.lineTo(cx - s * 0.42, cy - s);
    g.bezierCurveTo(cx - s * 0.18, cy - s * 0.8, cx - s * 0.1, cy - s * 0.5, cx - s * 0.12, cy);
    g.close();
    g.fill();
  }
}

/** A face-down ornate lacquer card when `value` is omitted, or a tactile linen face card. */
export function card(
  parent: Node,
  x: number,
  y: number,
  width: number,
  value?: Card,
  angle = 0,
  options?: { cornerOnly?: boolean },
) {
  const height = width * 1.42;
  const radius = Math.max(4, width * 0.095);
  const target = node(parent, x, y, width, height);
  if (angle !== 0) target.angle = angle;
  const g = target.addComponent(Graphics);

  const depth = Math.max(1, width * 0.016);
  if (width >= 64) {
    g.fillColor = color('#07130f', 48);
    g.roundRect(-width / 2, -height / 2 - depth * 5, width + depth * 3, height + depth * 3, radius + depth);
    g.fill();
  }
  g.fillColor = color('#080e0c', 90);
  g.roundRect(-width / 2 + depth, -height / 2 - depth * 3, width, height, radius);
  g.fill();

  // Cut edge under the stock, visible even on the smallest fanned backs.
  g.fillColor = color('#c7b99e');
  g.roundRect(-width / 2, -height / 2 - depth, width, height, radius);
  g.fill();
  g.fillColor = color(THEME.cardFace);
  g.roundRect(-width / 2, -height / 2, width, height, radius);
  g.fill();

  if (!value) {

    const pad = Math.max(2.5, width * 0.07);
    const iw = width - pad * 2;
    const ih = height - pad * 2;
    const ir = Math.max(2, radius * 0.65);
    g.fillColor = color('#901e26');
    g.roundRect(-iw / 2, -ih / 2, iw, ih, ir);
    g.fill();

    if (width >= 64) {
      // Two families of diagonals clipped to the printed field.
      const dx = iw * 0.46;
      const dy = ih * 0.46;
      g.lineWidth = 1;
      g.strokeColor = color('#ffdbaf', 49);
      for (let i = -5; i <= 5; i++) {
        const b = (i * (dx + dy)) / 6;
        const left = Math.max(-dx, -dy - b);
        const right = Math.min(dx, dy - b);
        g.moveTo(left, left + b);
        g.lineTo(right, right + b);
        g.moveTo(-left, left + b);
        g.lineTo(-right, right + b);
      }
      g.stroke();
    }
    if (width >= 40) {
      const fPad = pad + Math.max(2, width * 0.045);
      g.strokeColor = color(THEME.gold, 195);
      g.lineWidth = Math.max(1.2, width * 0.015);
      g.roundRect(-width / 2 + fPad, -height / 2 + fPad, width - fPad * 2, height - fPad * 2, ir * 0.6);
      g.stroke();

      const dw = iw * 0.3;
      const dh = ih * 0.24;
      g.fillColor = color('#691523');
      g.strokeColor = color(THEME.gold, 215);
      g.moveTo(0, dh);
      g.lineTo(dw, 0);
      g.lineTo(0, -dh);
      g.lineTo(-dw, 0);
      g.close();
      g.fill();
      g.stroke();

      if (width >= 85) {
        g.fillColor = color(THEME.gold, 130);
        const cx = iw * 0.34;
        const cy = ih * 0.37;
        for (const sx of [-1, 1]) {
          for (const sy of [-1, 1]) {
            g.circle(sx * cx, sy * cy, 2.8);
            g.fill();
          }
        }
      }
    }
    drawSuit(g, 3, 0, 0, width * 0.23, THEME.goldBright);
    return target;
  }

  g.lineWidth = depth;
  g.strokeColor = color('#e3d9c3');
  g.roundRect(-width / 2, -height / 2, width, height, radius);
  g.stroke();

  if (width >= 80) {
    // Faint laid-paper lines, batched and kept inside the rounded corners.
    g.lineWidth = 1;
    g.strokeColor = color('#94673c', 12);
    for (let i = -9; i <= 9; i++) {
      const lineY = i * width * 0.068;
      g.moveTo(-width * 0.45, lineY);
      g.lineTo(width * 0.45, lineY);
    }
    g.stroke();
  }

  if (value.rank === 15 || value.rank === 16) {
    const isBig = value.rank === 16;
    const ink = isBig ? THEME.cardRed : '#22262b';
    const text = isBig ? '大\n王' : '小\n王';
    const useCorner = width >= 64 || Boolean(options?.cornerOnly);
    if (useCorner) {
      const cornerX = width * 0.3;
      const fontSize = Math.max(11, Math.round(width * 0.2));
      const topLbl = label(target, text, -cornerX, height * 0.24, fontSize, ink, { bold: true });
      topLbl.lineHeight = fontSize + 1;
      if (width >= 64) {
        const botLbl = label(target, text, cornerX, -height * 0.24, fontSize, ink, { bold: true });
        botLbl.lineHeight = fontSize + 1;
        botLbl.node.angle = 180;
        // Vector crown emblem in the center of Joker card.
        const cw = width * 0.24;
        const ch = width * 0.16;
        g.fillColor = color(isBig ? THEME.gold : '#6b7280');
        g.strokeColor = color(ink, 200);
        g.lineWidth = Math.max(1.2, width * 0.015);
        g.moveTo(-cw, -ch * 0.6);
        g.lineTo(-cw * 1.05, ch * 0.6);
        g.lineTo(-cw * 0.45, 0);
        g.lineTo(0, ch * 0.95);
        g.lineTo(cw * 0.45, 0);
        g.lineTo(cw * 1.05, ch * 0.6);
        g.lineTo(cw, -ch * 0.6);
        g.close();
        g.fill();
        g.stroke();
        label(target, 'JOKER', 0, -height * 0.24, Math.max(9, Math.round(width * 0.12)), ink, {
          bold: true,
        });
      } else {
        // Mini vector crown in bottom-right corner for compact cornerOnly joker cards.
        const ox = width * 0.14;
        const oy = -height * 0.16;
        const cw = width * 0.22;
        const ch = width * 0.15;
        g.fillColor = color(isBig ? THEME.gold : '#9ca3af');
        g.strokeColor = color(ink, 210);
        g.lineWidth = Math.max(1, width * 0.022);
        g.moveTo(ox - cw, oy - ch * 0.6);
        g.lineTo(ox - cw * 1.05, oy + ch * 0.6);
        g.lineTo(ox - cw * 0.45, oy);
        g.lineTo(ox, oy + ch * 0.95);
        g.lineTo(ox + cw * 0.45, oy);
        g.lineTo(ox + cw * 1.05, oy + ch * 0.6);
        g.lineTo(ox + cw, oy - ch * 0.6);
        g.close();
        g.fill();
        g.stroke();
      }
    } else {
      const fontSize = Math.max(11, Math.round(width * 0.28));
      const mid = label(target, text, 0, 0, fontSize, ink, { bold: true });
      mid.lineHeight = fontSize + 2;
      mid.node.angle = 0;
    }
    return target;
  }

  const isRed = value.suit === 1 || value.suit === 3;
  const ink = isRed ? THEME.cardRed : THEME.cardBlack;
  const rankStr = RANKS[value.rank] ?? String(value.rank);

  if (width >= 76 && value.rank >= 11) {
    g.strokeColor = color(THEME.goldDim, 75);
    g.lineWidth = 1.5;
    g.circle(0, 0, width * 0.28);
    g.stroke();
  }

  if (width >= 64) {
    const cornerX = width * 0.31;
    const rankY = height * 0.35;
    const miniSuitY = height * 0.18;
    const fontSize = Math.round(width * (value.rank === 10 ? 0.24 : 0.28));
    label(target, rankStr, -cornerX, rankY, fontSize, ink, { bold: true });
    drawSuit(g, value.suit, -cornerX, miniSuitY, width * 0.18, ink);
    label(target, rankStr, cornerX, -rankY, fontSize, ink, { bold: true }).node.angle = 180;
    drawSuit(g, value.suit, cornerX, -miniSuitY, -width * 0.18, ink);
    drawSuit(g, value.suit, 0, 0, width * 0.44, ink);
  } else if (options?.cornerOnly) {
    const cornerX = width * 0.28;
    const fontSize = Math.max(12, Math.round(width * (value.rank === 10 ? 0.27 : 0.32)));
    label(target, rankStr, -cornerX, height * 0.31, fontSize, ink, { bold: true });
    drawSuit(g, value.suit, -cornerX, height * 0.1, width * 0.22, ink);
    drawSuit(g, value.suit, width * 0.12, -height * 0.16, width * 0.34, ink);
  } else {
    label(target, rankStr, 0, height * 0.21, Math.round(width * 0.44), ink, { bold: true });
    drawSuit(g, value.suit, 0, -height * 0.2, width * 0.46, ink);
  }

  return target;
}

/** Authentic notched casino chip with edge stripes and inner brass ring. */
export function chip(parent: Node, x: number, y: number, radius: number, fill = THEME.gold) {
  const target = node(parent, x, y, radius * 2, radius * 2);
  const g = target.addComponent(Graphics);

  const depth = radius * 0.14;
  g.fillColor = color('#07100c', 105);
  g.circle(depth * 0.5, -depth * 1.9, radius);
  g.fill();
  g.fillColor = color(fill);
  g.circle(0, -depth, radius);
  g.fill();
  g.fillColor = color('#251309', 125);
  g.circle(0, -depth, radius);
  g.fill();
  g.fillColor = color(fill);
  g.circle(0, 0, radius);
  g.fill();

  // Flat-ended ivory inserts, with fewer, wider marks on bet icons.
  const count = radius < 12 ? 6 : 8;
  g.fillColor = color('#fff7df');
  for (let i = 0; i < count; i++) {
    const a = (i * Math.PI * 2) / count;
    const dx = Math.cos(a) * radius;
    const dy = Math.sin(a) * radius;
    const w = 1.15 / count;
    g.moveTo(dx * 0.98 - dy * w, dy * 0.98 + dx * w);
    g.lineTo(dx * 0.98 + dy * w, dy * 0.98 - dx * w);
    g.lineTo(dx * 0.68 + dy * w, dy * 0.68 - dx * w);
    g.lineTo(dx * 0.68 - dy * w, dy * 0.68 + dx * w);
    g.close();
  }
  g.fill();

  g.fillColor = color('#321707', 82);
  g.circle(0, 0, radius * 0.63);
  g.fill();
  g.strokeColor = color('#fff0bd', 225);
  g.lineWidth = Math.max(1, radius * 0.08);
  g.circle(0, 0, radius * 0.55);
  g.stroke();
  if (radius >= 12) {
    drawSuit(g, 3, 0, 0, radius * 0.55, '#fff1c4');
  }

  return target;
}

const denominations = [
  [100, '#7653b9'], [25, '#16845a'], [5, '#cb3934'], [1, '#e3a32e'],
] as const;

export function chipColor(amount: number) {
  return denominations.find(([value]) => amount >= value)?.[1] ?? THEME.gold;
}

/** Show one stack per denomination. Tall stacks are compressed; the pot label is exact. */
export function chipStack(parent: Node, x: number, y: number, pot: number, radius = 16) {
  const holder = node(parent, x, y);
  const stacks = [];
  for (const [value, fill] of denominations) {
    const count = Math.floor(pot / value);
    if (count) stacks.push({ count, fill });
    pot %= value;
  }
  const r = stacks.length > 1 ? radius * 0.78 : radius;
  for (const [index, stack] of stacks.entries()) {
    const dx = stacks.length === 1 ? 0 : (index % 2 ? 1 : -1) * r * 0.88;
    const dy = stacks.length <= 2 ? -4 : index < 2 ? 6 : -10;
    for (let i = 0; i < Math.min(4, stack.count); i++) {
      chip(holder, dx, dy + i * r * 0.29, r, stack.fill);
    }
  }
  return holder;
}

const POOL_LIMIT = 24;
const pools = new Map<string, Node[]>();

/** Reuses a finished effect with the same look, or draws a new one inside a fresh holder. */
export function takeEffect(layer: Node, key: string, make: (parent: Node) => Node, x: number, y: number) {
  const pool = pools.get(key);
  let holder = pool?.pop();
  while (holder && !isValid(holder, true)) holder = pool!.pop();
  if (holder) {
    layer.addChild(holder);
    holder.setPosition(x, y);
    holder.setScale(1, 1, 1);
    holder.angle = 0;
    setOpacity(holder, 255);
  } else {
    holder = node(layer, x, y);
    make(holder);
  }
  return holder;
}

export function releaseEffect(key: string, holder: Node) {
  if (!isValid(holder, true)) return;
  const pool = pools.get(key) ?? [];
  pools.set(key, pool);
  if (pool.length >= POOL_LIMIT) return void holder.destroy();
  holder.removeFromParent();
  pool.push(holder);
}

/** Moves a pooled piece along a smooth trajectory; pieces with the same `key` must look the same. */
export function fly(
  layer: Node,
  key: string,
  make: (parent: Node) => Node,
  from: [number, number],
  to: [number, number],
  duration: number,
  delay = 0,
  onStart?: () => void,
  spin = 0,
) {
  if (reducedMotion()) {
    if (onStart) tween(layer).delay(delay).call(onStart).start();
    return;
  }
  const lift = Math.min(60, Math.hypot(to[0] - from[0], to[1] - from[1]) * 0.19);
  const start = () => {
    onStart?.();
    const holder = takeEffect(layer, key, make, from[0], from[1]);
    const piece = holder.children[0];
    holder.setScale(0.75, 0.75, 1);
    piece.setPosition(0, 0);
    tween(piece)
      .by(duration * 0.45, { position: new Vec3(0, lift, 0) }, { easing: 'quadOut' })
      .by(duration * 0.55, { position: new Vec3(0, -lift, 0) }, { easing: 'quadIn' })
      .start();
    tween(holder)
      .parallel(
        tween(holder).to(duration, { position: new Vec3(to[0], to[1], 0) }, { easing: 'sineOut' }),
        tween(holder)
          .to(duration * 0.5, { scale: new Vec3(1.06, 1.06, 1) }, { easing: 'quadOut' })
          .to(duration * 0.5, { scale: new Vec3(1, 1, 1) }),
        ...(spin !== 0 && !quality.low ? [tween(holder).by(duration, { angle: spin }, { easing: 'quadOut' })] : []),
      )
      .call(() => {
        Tween.stopAllByTarget(piece);
        releaseEffect(key, holder);
      })
      .start();
  };
  if (delay) tween(layer).delay(delay).call(start).start();
  else start();
}
