import { Graphics, Node, tween, Vec3 } from 'cc';
import { CATEGORY, evaluate, is235 } from '../shared/evaluate';
import { evaluateHoldem, HOLDEM_CATEGORY } from '../shared/holdem-evaluate';
import { decodeCard, type Card, type HandCards } from '../shared/protocol';
import { getViewport } from './layout';
import { color, label, node, setOpacity, THEME } from './ui';

const RANKS: Record<number, string> = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };

export const AVATARS = ['🐶', '🐱', '🐼', '🦊', '🐯', '🐸', '🐵', '🐰'];
const AVATAR_BG = [
  '#b5763a',
  '#5d749c',
  '#4c6066',
  '#c45929',
  '#b89223',
  '#3e854d',
  '#7d5a8f',
  '#b55b7a',
];
const AVATAR_RIM = [
  '#e8b474',
  '#9ab0d6',
  '#8ca3ab',
  '#f09465',
  '#ecd06a',
  '#78c488',
  '#b996cc',
  '#e896b2',
];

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

  // Layered ambient jade radial glow
  const scaleX = vp.landscape ? 1.55 : 1;
  const scaleY = vp.landscape ? 0.62 : 1;
  const glowY = vp.landscape ? 40 : 120;
  const rings: [number, number, string, number][] = [
    [470 * scaleX, 740 * scaleY, THEME.feltEdge, 220],
    [380 * scaleX, 620 * scaleY, THEME.felt, 195],
    [280 * scaleX, 440 * scaleY, THEME.feltLight, 95],
    [180 * scaleX, 260 * scaleY, '#227c5c', 45],
  ];
  for (const [rx, ry, hex, alpha] of rings) {
    g.fillColor = color(hex, alpha);
    g.ellipse(0, glowY, rx, ry);
    g.fill();
  }

  // Subtle decorative gold double hairline frame inside visible safe area
  const frameW = Math.min(vp.visibleW - 36, vp.landscape ? 1228 : 688);
  const frameH = Math.min(vp.visibleH - 36, vp.landscape ? 668 : 1268);
  g.strokeColor = color(THEME.goldDim, 55);
  g.lineWidth = 2;
  g.roundRect(-frameW / 2, -frameH / 2, frameW, frameH, 26);
  g.stroke();

  g.strokeColor = color(THEME.goldDim, 32);
  g.lineWidth = 1.5;
  g.roundRect(-frameW / 2 + 10, -frameH / 2 + 10, frameW - 20, frameH - 20, 20);
  g.stroke();

  return bg;
}

/** Adaptive VIP oval poker table: horizontal stadium on PC Web, vertical oval on H5. */
export function drawPokerTable(parent: Node) {
  const vp = getViewport();
  const fullW = Math.max(vp.visibleW + 240, vp.landscape ? 1800 : 1000);
  const fullH = Math.max(vp.visibleH + 240, vp.landscape ? 1100 : 1800);
  const table = node(parent, 0, 0, fullW, fullH, 'table-surface');
  const g = table.addComponent(Graphics);

  // Room floor / dark perimeter
  g.fillColor = color(THEME.bgDeep);
  g.rect(-fullW / 2, -fullH / 2, fullW, fullH);
  g.fill();

  // Subtle ambient emerald room halo around the table on wide PC monitors
  if (vp.landscape) {
    g.fillColor = color('#0c2b20', 95);
    g.ellipse(0, 32, 740, 390);
    g.fill();
  }

  const cx = 0;
  const cy = vp.landscape ? 34 : 155;
  const railW = vp.landscape ? 1020 : 670;
  const railH = vp.landscape ? 488 : 850;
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
  g.fillColor = color(THEME.wood);
  g.roundRect(cx - railW / 2 + 8, cy - railH / 2 + 8, railW - 16, railH - 16, railR - 6);
  g.fill();

  // Specular highlight along rail crest
  g.strokeColor = color(THEME.woodLight, 145);
  g.lineWidth = 3;
  g.roundRect(cx - railW / 2 + 16, cy - railH / 2 + 16, railW - 32, railH - 32, railR - 14);
  g.stroke();

  // Inner padded rail shadow
  const railThickness = vp.landscape ? 54 : 58;
  const innerW = railW - railThickness;
  const innerH = railH - railThickness;
  const innerR = railR - railThickness / 2;
  g.fillColor = color('#04150f', 220);
  g.roundRect(cx - innerW / 2 - 4, cy - innerH / 2 - 4, innerW + 8, innerH + 8, innerR + 4);
  g.fill();

  // Jade baize felt layers
  g.fillColor = color(THEME.feltEdge);
  g.roundRect(cx - innerW / 2, cy - innerH / 2, innerW, innerH, innerR);
  g.fill();

  g.fillColor = color(THEME.felt);
  g.roundRect(cx - innerW / 2 + 22, cy - innerH / 2 + 22, innerW - 44, innerH - 44, innerR - 18);
  g.fill();

  const spotY = vp.landscape ? cy + 10 : cy + 20;
  g.fillColor = color(THEME.feltLight, 145);
  g.ellipse(cx, spotY, innerW * 0.36, innerH * 0.34);
  g.fill();

  g.fillColor = color('#207859', 58);
  g.ellipse(cx, spotY + 6, innerW * 0.22, innerH * 0.21);
  g.fill();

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
  g.fillColor = color('#04110c', 115);
  if (vp.landscape) {
    g.rect(-fullW / 2, -fullH / 2, fullW, fullH / 2 - 220);
  } else {
    g.rect(-fullW / 2, -fullH / 2, fullW, fullH / 2 - 460);
  }
  g.fill();

  return table;
}

/** Framed circular avatar with subtle drop shadow, metallic rim, and warm radial depth. */
export function avatar(parent: Node, index: number, x: number, y: number, radius: number) {
  const i = Math.abs(index) % AVATARS.length;
  const target = node(parent, x, y, radius * 2, radius * 2);
  const g = target.addComponent(Graphics);

  g.fillColor = color('#000000', 95);
  g.circle(0, -3, radius + 2);
  g.fill();

  g.fillColor = color(AVATAR_BG[i]);
  g.circle(0, 0, radius);
  g.fill();

  g.fillColor = color('#ffffff', 38);
  g.ellipse(0, radius * 0.28, radius * 0.68, radius * 0.44);
  g.fill();

  g.lineWidth = Math.max(2.5, radius * 0.07);
  g.strokeColor = color(AVATAR_RIM[i], 235);
  g.circle(0, 0, radius - g.lineWidth * 0.5);
  g.stroke();

  label(target, AVATARS[i], 0, -radius * 0.02, Math.round(radius * 1.05));
  return target;
}

/** Vector-drawn playing card suit pip (crisp on every OS/browser). */
function drawSuit(g: Graphics, suit: number, cx: number, cy: number, size: number, hex: string) {
  g.fillColor = color(hex);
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
    case 1: {
      // Heart ♥
      const r = s * 0.52;
      g.circle(cx - r * 0.82, cy + r * 0.42, r);
      g.fill();
      g.circle(cx + r * 0.82, cy + r * 0.42, r);
      g.fill();
      g.moveTo(cx - s * 0.94, cy + r * 0.12);
      g.lineTo(cx, cy - s * 1.06);
      g.lineTo(cx + s * 0.94, cy + r * 0.12);
      g.lineTo(cx, cy + r * 0.45);
      g.close();
      g.fill();
      break;
    }
    case 0: {
      // Spade ♠
      const r = s * 0.48;
      g.circle(cx - r * 0.82, cy - r * 0.2, r);
      g.fill();
      g.circle(cx + r * 0.82, cy - r * 0.2, r);
      g.fill();
      g.moveTo(cx - s * 0.88, cy - r * 0.04);
      g.lineTo(cx, cy + s * 1.1);
      g.lineTo(cx + s * 0.88, cy - r * 0.04);
      g.lineTo(cx, cy - r * 0.35);
      g.close();
      g.fill();
      g.moveTo(cx, cy - r * 0.1);
      g.lineTo(cx + s * 0.36, cy - s * 1.02);
      g.lineTo(cx - s * 0.36, cy - s * 1.02);
      g.close();
      g.fill();
      break;
    }
    case 2: {
      // Club ♣
      const r = s * 0.44;
      g.circle(cx, cy + r * 1.05, r);
      g.fill();
      g.circle(cx - r * 0.95, cy - r * 0.18, r);
      g.fill();
      g.circle(cx + r * 0.95, cy - r * 0.18, r);
      g.fill();
      g.circle(cx, cy + r * 0.08, r * 0.55);
      g.fill();
      g.moveTo(cx, cy - r * 0.05);
      g.lineTo(cx + s * 0.36, cy - s * 1.02);
      g.lineTo(cx - s * 0.36, cy - s * 1.02);
      g.close();
      g.fill();
      break;
    }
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
) {
  const height = width * 1.42;
  const radius = Math.max(4, width * 0.095);
  const target = node(parent, x, y, width, height);
  if (angle !== 0) target.angle = angle;
  const g = target.addComponent(Graphics);

  g.fillColor = color('#000000', width >= 80 ? 90 : 70);
  g.roundRect(-width / 2 + 2, -height / 2 - Math.max(2, width * 0.045), width, height, radius);
  g.fill();

  if (!value) {
    g.fillColor = color('#f5ebd4');
    g.roundRect(-width / 2, -height / 2, width, height, radius);
    g.fill();

    const pad = Math.max(2.5, width * 0.07);
    const iw = width - pad * 2;
    const ih = height - pad * 2;
    const ir = Math.max(2, radius * 0.65);
    g.fillColor = color('#9e201b');
    g.roundRect(-iw / 2, -ih / 2, iw, ih, ir);
    g.fill();

    if (width >= 40) {
      const fPad = pad + Math.max(2, width * 0.045);
      g.strokeColor = color(THEME.gold, 195);
      g.lineWidth = Math.max(1.2, width * 0.015);
      g.roundRect(-width / 2 + fPad, -height / 2 + fPad, width - fPad * 2, height - fPad * 2, ir * 0.6);
      g.stroke();

      const dw = iw * 0.3;
      const dh = ih * 0.24;
      g.strokeColor = color(THEME.gold, 215);
      g.moveTo(0, dh);
      g.lineTo(dw, 0);
      g.lineTo(0, -dh);
      g.lineTo(-dw, 0);
      g.close();
      g.stroke();

      g.fillColor = color(THEME.gold, 185);
      g.circle(0, 0, Math.max(2.5, width * 0.055));
      g.fill();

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
    return target;
  }

  g.fillColor = color(THEME.cardFace);
  g.roundRect(-width / 2, -height / 2, width, height, radius);
  g.fill();

  g.lineWidth = Math.max(1.2, width * 0.016);
  g.strokeColor = color('#d9cfb8', 255);
  g.roundRect(-width / 2, -height / 2, width, height, radius);
  g.stroke();

  const isRed = value.suit === 1 || value.suit === 3;
  const ink = isRed ? THEME.cardRed : THEME.cardBlack;
  const rankStr = RANKS[value.rank] ?? String(value.rank);

  if (width >= 76 && value.rank >= 11) {
    g.strokeColor = color(THEME.goldDim, 75);
    g.lineWidth = 1.5;
    g.roundRect(-width * 0.37, -height * 0.39, width * 0.74, height * 0.78, radius * 0.4);
    g.stroke();
  }

  if (width >= 64) {
    const cornerX = -width * 0.31;
    const rankY = height * 0.33;
    const miniSuitY = height * 0.16;
    label(target, rankStr, cornerX, rankY, Math.round(width * 0.24), ink, { bold: true });
    drawSuit(g, value.suit, cornerX, miniSuitY, width * 0.18, ink);

    const brX = width * 0.31;
    const brRankY = -height * 0.33;
    const brSuitY = -height * 0.16;
    label(target, rankStr, brX, brRankY, Math.round(width * 0.22), ink, { bold: true, alpha: 210 });
    drawSuit(g, value.suit, brX, brSuitY, width * 0.15, ink);

    drawSuit(g, value.suit, 0, -height * 0.01, width * 0.44, ink);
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

  g.fillColor = color('#000000', 95);
  g.circle(0, -2.5, radius);
  g.fill();

  g.fillColor = color(fill);
  g.circle(0, 0, radius);
  g.fill();

  g.strokeColor = color('#fff9eb', 225);
  g.lineWidth = Math.max(2, radius * 0.18);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    g.moveTo(Math.cos(a) * radius * 0.72, Math.sin(a) * radius * 0.72);
    g.lineTo(Math.cos(a) * radius * 0.96, Math.sin(a) * radius * 0.96);
  }
  g.stroke();

  g.fillColor = color('#996914');
  g.circle(0, 0, radius * 0.62);
  g.fill();

  g.strokeColor = color('#ffe699', 180);
  g.lineWidth = Math.max(1.2, radius * 0.08);
  g.circle(0, 0, radius * 0.56);
  g.stroke();

  return target;
}

/** Visual chip stack for the center pot (scales with pot value). */
export function chipStack(parent: Node, x: number, y: number, pot: number, radius = 16) {
  const holder = node(parent, x, y);
  const layers = Math.min(6, Math.max(2, Math.ceil(Math.log2(Math.max(2, pot)))));
  const palette = [THEME.gold, '#d44235', '#2a8c69', THEME.gold, '#d44235', THEME.goldBright];
  for (let i = 0; i < layers; i++) {
    chip(holder, 0, i * 4.5 - (layers * 4.5) / 2 + 4, radius, palette[i % palette.length]);
  }
  return holder;
}

/** Moves a temporary node along a smooth trajectory from `from` to `to`, then destroys it. */
export function fly(
  layer: Node,
  make: (parent: Node) => Node,
  from: [number, number],
  to: [number, number],
  duration: number,
  delay = 0,
  onStart?: () => void,
  spin = 0,
) {
  const holder = node(layer, from[0], from[1]);
  make(holder);
  holder.active = false;
  setOpacity(holder, 255);
  tween(layer)
    .delay(delay)
    .call(() => {
      if (!holder.isValid) return;
      holder.active = true;
      holder.setScale(0.75, 0.75, 1);
      onStart?.();
      tween(holder)
        .parallel(
          tween(holder).to(duration, { position: new Vec3(to[0], to[1], 0) }, { easing: 'cubicOut' }),
          tween(holder)
            .to(duration * 0.5, { scale: new Vec3(1.06, 1.06, 1) }, { easing: 'quadOut' })
            .to(duration * 0.5, { scale: new Vec3(1, 1, 1) }),
          ...(spin !== 0 ? [tween(holder).by(duration, { angle: spin }, { easing: 'quadOut' })] : []),
        )
        .call(() => holder.destroy())
        .start();
    })
    .start();
}
