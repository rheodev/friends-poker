import {
  BlockInputEvents,
  Color,
  EditBox,
  EventTouch,
  Graphics,
  isValid,
  Label,
  Node,
  sys,
  tween,
  UIOpacity,
  UITransform,
  Vec3,
} from 'cc';
import { getViewport, resetCursor } from './layout';
import { sfx } from './sound';

export let animations = sys.localStorage.getItem('fgf.animations') !== 'off';

export function toggleAnimations() {
  animations = !animations;
  sys.localStorage.setItem('fgf.animations', animations ? 'on' : 'off');
}

export function reducedMotion() {
  return !animations || (typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

export const color = (hex: string, alpha = 255) => {
  const value = parseInt(hex.slice(1), 16);
  return new Color(value >> 16, (value >> 8) & 255, value & 255, alpha);
};

export const FONT_FAMILY = 'PingFang SC, Hiragino Sans GB, Microsoft YaHei, sans-serif';

export const THEME = {
  bgDeep: '#061711',
  feltEdge: '#0b3325',
  felt: '#114a36',
  feltLight: '#186248',
  woodDark: '#26140d',
  wood: '#4a291b',
  woodLight: '#6e3f2a',
  panel: '#092219',
  panelSoft: '#103125',
  border: '#255c47',
  borderSoft: '#1b4737',
  primary: '#b83229',
  primaryDark: '#8b2019',
  secondary: '#1c6d52',
  secondaryDark: '#104735',
  amber: '#e5a544',
  amberDark: '#85520d',
  danger: '#6b272a',
  dangerDark: '#451618',
  disabled: '#22362f',
  disabledDark: '#182722',
  gold: '#f0c451',
  goldDim: '#a68232',
  goldBright: '#ffe38f',
  text: '#f7f3e8',
  muted: '#8eb5a5',
  coral: '#f06c5b',
  cardFace: '#fcf9f0',
  cardRed: '#c82828',
  cardBlack: '#1a1f24',
};

export function node(parent: Node, x = 0, y = 0, width = 0, height = 0, name = 'node') {
  const child = new Node(name);
  child.layer = parent.layer;
  parent.addChild(child);
  child.addComponent(UITransform).setContentSize(width, height);
  child.setPosition(x, y);
  return child;
}

const drawnKeys = new WeakMap<Node, string>();

/** A named child layer that stays in place and redraws only when `key` or the viewport changes. */
export function section(parent: Node, name: string, key: unknown, draw: (layer: Node) => void) {
  // Strict: a layer destroyed earlier this frame is still listed among the children.
  const layer = parent.children.find((c) => c.name === name && isValid(c, true)) ?? node(parent, 0, 0, 0, 0, name);
  const { landscape, visibleW, visibleH, edge } = getViewport();
  const next = JSON.stringify([landscape, visibleW, visibleH, edge, key]);
  if (drawnKeys.get(layer) !== next) {
    drawnKeys.set(layer, next);
    layer.destroyAllChildren();
    draw(layer);
  }
  return layer;
}

export function setOpacity(target: Node, value: number) {
  const comp = target.getComponent(UIOpacity) ?? target.addComponent(UIOpacity);
  comp.opacity = value;
  return comp;
}

export function rect(
  parent: Node,
  x: number,
  y: number,
  width: number,
  height: number,
  fill: string,
  radius = 16,
  alpha = 255,
  stroke?: string,
  strokeWidth = 2,
  strokeAlpha = 255,
) {
  const target = node(parent, x, y, width, height);
  const g = target.addComponent(Graphics);
  g.fillColor = color(fill, alpha);
  g.roundRect(-width / 2, -height / 2, width, height, radius);
  g.fill();
  if (stroke) {
    g.lineWidth = strokeWidth;
    g.strokeColor = color(stroke, strokeAlpha);
    g.roundRect(-width / 2, -height / 2, width, height, radius);
    g.stroke();
  }
  return target;
}

export function panel(
  parent: Node,
  x: number,
  y: number,
  width: number,
  height: number,
  options: {
    fill?: string;
    alpha?: number;
    radius?: number;
    border?: string;
    borderAlpha?: number;
    shadow?: boolean;
    highlight?: boolean;
  } = {},
) {
  const {
    fill = THEME.panel,
    alpha = 235,
    radius = 22,
    border = THEME.border,
    borderAlpha = 180,
    shadow = true,
    highlight = true,
  } = options;
  const target = node(parent, x, y, width, height);
  const g = target.addComponent(Graphics);
  if (shadow) {
    g.fillColor = color('#000000', 85);
    g.roundRect(-width / 2, -height / 2 - 6, width, height, radius);
    g.fill();
  }
  g.fillColor = color(fill, alpha);
  g.roundRect(-width / 2, -height / 2, width, height, radius);
  g.fill();
  if (highlight) {
    g.strokeColor = color('#ffffff', 22);
    g.lineWidth = 2;
    g.moveTo(-width / 2 + radius, height / 2 - 1.5);
    g.lineTo(width / 2 - radius, height / 2 - 1.5);
    g.stroke();
  }
  if (border) {
    g.lineWidth = 2;
    g.strokeColor = color(border, borderAlpha);
    g.roundRect(-width / 2, -height / 2, width, height, radius);
    g.stroke();
  }
  return target;
}

export function circle(
  parent: Node,
  x: number,
  y: number,
  radius: number,
  fill: string,
  alpha = 255,
  stroke?: string,
  strokeWidth = 2,
) {
  const target = node(parent, x, y, radius * 2, radius * 2);
  const g = target.addComponent(Graphics);
  g.fillColor = color(fill, alpha);
  g.circle(0, 0, radius);
  g.fill();
  if (stroke) {
    g.lineWidth = strokeWidth;
    g.strokeColor = color(stroke);
    g.circle(0, 0, radius);
    g.stroke();
  }
  return target;
}

export function ring(
  parent: Node,
  x: number,
  y: number,
  radius: number,
  stroke: string,
  width = 6,
  alpha = 255,
) {
  const target = node(parent, x, y, radius * 2, radius * 2);
  const g = target.addComponent(Graphics);
  g.lineWidth = width;
  g.strokeColor = color(stroke, alpha);
  g.circle(0, 0, radius);
  g.stroke();
  return target;
}

export interface LabelOptions {
  bold?: boolean;
  maxWidth?: number;
  align?: 'left' | 'center' | 'right';
  alpha?: number;
  lineHeight?: number;
}

export function label(
  parent: Node,
  text: string,
  x: number,
  y: number,
  size: number,
  fill = THEME.text,
  options: LabelOptions = {},
) {
  const { bold = false, maxWidth = 0, align = 'center', alpha = 255, lineHeight } = options;
  const lh = lineHeight ?? Math.round(size * 1.3);
  const holder = node(parent, x, y, maxWidth, lh);
  const anchorX = align === 'left' ? 0 : align === 'right' ? 1 : 0.5;
  holder.getComponent(UITransform)!.setAnchorPoint(anchorX, 0.5);
  const comp = holder.addComponent(Label);
  comp.fontFamily = FONT_FAMILY;
  comp.useSystemFont = true;
  comp.string = text;
  comp.fontSize = size;
  comp.lineHeight = lh;
  comp.isBold = bold;
  comp.color = color(fill, alpha);
  comp.verticalAlign = Label.VerticalAlign.CENTER;
  comp.horizontalAlign =
    align === 'left'
      ? Label.HorizontalAlign.LEFT
      : align === 'right'
        ? Label.HorizontalAlign.RIGHT
        : Label.HorizontalAlign.CENTER;
  if (maxWidth > 0) {
    comp.overflow = Label.Overflow.SHRINK;
  }
  return comp;
}

export function badge(
  parent: Node,
  text: string,
  x: number,
  y: number,
  options: {
    fill?: string;
    textFill?: string;
    border?: string;
    size?: number;
    width?: number;
    height?: number;
    alpha?: number;
    bold?: boolean;
  } = {},
) {
  const {
    fill = THEME.panel,
    textFill = THEME.text,
    border,
    size = 20,
    height = size + 16,
    alpha = 230,
    bold = true,
  } = options;
  const width = options.width ?? Math.max(height, text.length * (size * 0.92) + 28);
  const pill = rect(parent, x, y, width, height, fill, height / 2, alpha, border, 1.5, 200);
  label(pill, text, 0, 0, size, textFill, { bold, maxWidth: width - 14 });
  return pill;
}

export function backdrop(parent: Node, alpha = 155, onClose?: () => void) {
  const vp = getViewport();
  const w = Math.max(2600, vp.visibleW + 400);
  const h = Math.max(2600, vp.visibleH + 400);
  const layer = rect(parent, 0, 0, w, h, '#000000', 0, alpha);
  layer.addComponent(BlockInputEvents);
  if (onClose) {
    layer.on(Node.EventType.TOUCH_END, () => {
      sfx.unlock();
      sfx.play('tap');
      onClose();
    });
  }
  return layer;
}

export function onTap(
  target: Node,
  handler: () => void,
  options: { scale?: boolean; silent?: boolean; face?: Node } = {},
) {
  const { scale = true, silent = false, face = target } = options;
  let finger: number | null | undefined;
  let motion: ReturnType<typeof tween<Node>> | undefined;
  const resize = (factor: number, seconds: number) => {
    if (!scale) return;
    motion?.stop();
    if (reducedMotion()) {
      face.setScale(1, 1, 1);
      return;
    }
    motion = tween(face).to(seconds, { scale: new Vec3(factor, factor, 1) }, { easing: 'quadOut' }).start();
  };
  let hovered = false;

  // PC Web mouse hover lift & pointer cursor
  target.on(Node.EventType.MOUSE_ENTER, () => {
    hovered = true;
    if (typeof document !== 'undefined' && document.body) {
      document.body.style.cursor = 'pointer';
    }
    if (finger === undefined) resize(1.015, 0.1);
  });
  target.on(Node.EventType.MOUSE_LEAVE, () => {
    hovered = false;
    resetCursor();
    if (finger === undefined) resize(1, 0.1);
  });
  target.on(Node.EventType.NODE_DESTROYED, () => hovered && resetCursor());

  target.on(Node.EventType.TOUCH_START, (event: EventTouch) => {
    if (finger !== undefined) return;
    finger = event.getID();
    resize(0.965, 0.055);
  });
  const release = (event: EventTouch) => {
    if (finger === undefined || finger !== event.getID()) return false;
    finger = undefined;
    resize(hovered ? 1.015 : 1, 0.12);
    return true;
  };
  target.on(Node.EventType.TOUCH_CANCEL, release);
  const activate = () => {
    resetCursor();
    sfx.unlock();
    if (!silent) sfx.play('tap');
    handler();
  };
  target.on('keyboard-activate', activate);
  target.on(Node.EventType.TOUCH_END, (event: EventTouch) => {
    if (release(event)) activate();
  });
}

export type IconKind =
  | 'gear'
  | 'share'
  | 'smile'
  | 'soundOn'
  | 'soundOff'
  | 'crown'
  | 'close'
  | 'book'
  | 'check'
  | 'dice'
  | 'list'
  | 'edit'
  | 'rotate';

export function drawIcon(parent: Node, kind: IconKind, x: number, y: number, size: number, stroke = THEME.text) {
  const holder = node(parent, x, y, size, size);
  const g = holder.addComponent(Graphics);
  const r = size * 0.42;
  g.strokeColor = color(stroke);
  g.fillColor = color(stroke);
  g.lineWidth = Math.max(2.2, size * 0.085);

  switch (kind) {
    case 'gear': {
      g.circle(0, 0, r * 0.42);
      g.stroke();
      g.circle(0, 0, r * 0.78);
      g.stroke();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        g.moveTo(Math.cos(a) * r * 0.78, Math.sin(a) * r * 0.78);
        g.lineTo(Math.cos(a) * r * 1.12, Math.sin(a) * r * 1.12);
      }
      g.stroke();
      break;
    }
    case 'share': {
      const b = r * 0.78;
      g.moveTo(-b * 0.35, b * 0.65);
      g.lineTo(-b, b * 0.65);
      g.lineTo(-b, -b * 0.9);
      g.lineTo(b * 0.85, -b * 0.9);
      g.lineTo(b * 0.85, -b * 0.15);
      g.stroke();
      g.moveTo(-b * 0.1, -b * 0.1);
      g.lineTo(b * 0.9, b * 0.9);
      g.moveTo(b * 0.2, b * 0.9);
      g.lineTo(b * 0.9, b * 0.9);
      g.lineTo(b * 0.9, b * 0.2);
      g.stroke();
      break;
    }
    case 'smile': {
      g.circle(0, 0, r);
      g.stroke();
      g.circle(-r * 0.34, r * 0.24, r * 0.12);
      g.fill();
      g.circle(r * 0.34, r * 0.24, r * 0.12);
      g.fill();
      g.arc(0, -r * 0.04, r * 0.45, Math.PI * 1.15, Math.PI * 1.85, true);
      g.stroke();
      break;
    }
    case 'soundOn':
    case 'soundOff': {
      g.moveTo(-r * 0.9, -r * 0.32);
      g.lineTo(-r * 0.4, -r * 0.32);
      g.lineTo(r * 0.15, -r * 0.78);
      g.lineTo(r * 0.15, r * 0.78);
      g.lineTo(-r * 0.4, r * 0.32);
      g.lineTo(-r * 0.9, r * 0.32);
      g.close();
      g.fill();
      if (kind === 'soundOn') {
        g.arc(r * 0.22, 0, r * 0.42, -0.7, 0.7, true);
        g.stroke();
        g.arc(r * 0.22, 0, r * 0.76, -0.75, 0.75, true);
        g.stroke();
      } else {
        g.moveTo(r * 0.42, -r * 0.36);
        g.lineTo(r * 1.0, r * 0.36);
        g.moveTo(r * 1.0, -r * 0.36);
        g.lineTo(r * 0.42, r * 0.36);
        g.stroke();
      }
      break;
    }
    case 'crown': {
      g.moveTo(-r * 0.9, -r * 0.55);
      g.lineTo(-r * 0.95, r * 0.45);
      g.lineTo(-r * 0.38, -r * 0.02);
      g.lineTo(0, r * 0.72);
      g.lineTo(r * 0.38, -r * 0.02);
      g.lineTo(r * 0.95, r * 0.45);
      g.lineTo(r * 0.9, -r * 0.55);
      g.close();
      g.fill();
      break;
    }
    case 'close': {
      g.moveTo(-r * 0.7, -r * 0.7);
      g.lineTo(r * 0.7, r * 0.7);
      g.moveTo(r * 0.7, -r * 0.7);
      g.lineTo(-r * 0.7, r * 0.7);
      g.stroke();
      break;
    }
    case 'book': {
      g.roundRect(-r * 0.85, -r * 0.75, r * 1.7, r * 1.5, r * 0.2);
      g.stroke();
      g.moveTo(0, -r * 0.75);
      g.lineTo(0, r * 0.75);
      g.stroke();
      break;
    }
    case 'check': {
      g.moveTo(-r * 0.72, 0);
      g.lineTo(-r * 0.18, -r * 0.58);
      g.lineTo(r * 0.82, r * 0.58);
      g.stroke();
      break;
    }
    case 'dice': {
      const s = r * 0.86;
      g.roundRect(-s, -s, s * 2, s * 2, r * 0.34);
      g.stroke();
      const d = s * 0.46;
      const pip = Math.max(1.8, r * 0.14);
      for (const [px, py] of [
        [0, 0],
        [-d, d],
        [d, d],
        [-d, -d],
        [d, -d],
      ]) {
        g.circle(px, py, pip);
        g.fill();
      }
      break;
    }
    case 'list': {
      const ys = [r * 0.56, 0, -r * 0.56];
      const dotR = Math.max(1.8, r * 0.14);
      for (const ly of ys) {
        g.circle(-r * 0.68, ly, dotR);
        g.fill();
        g.moveTo(-r * 0.3, ly);
        g.lineTo(r * 0.82, ly);
        g.stroke();
      }
      break;
    }
    case 'edit': {
      g.moveTo(-r * 0.72, -r * 0.56);
      g.lineTo(r * 0.38, r * 0.54);
      g.lineTo(r * 0.76, r * 0.16);
      g.lineTo(-r * 0.34, -r * 0.94);
      g.close();
      g.stroke();
      g.moveTo(-r * 0.72, -r * 0.56);
      g.lineTo(-r * 0.88, -r * 0.98);
      g.lineTo(-r * 0.34, -r * 0.94);
      g.stroke();
      g.moveTo(r * 0.16, r * 0.32);
      g.lineTo(r * 0.54, -r * 0.06);
      g.stroke();
      g.moveTo(-r * 0.88, -r * 1.02);
      g.lineTo(r * 0.85, -r * 1.02);
      g.stroke();
      break;
    }
    case 'rotate': {
      const R = r * 0.86;
      const a = r * 0.34;
      const ex = R * Math.cos(Math.PI * 0.06);
      const ey = R * Math.sin(Math.PI * 0.06);
      g.arc(0, 0, R, Math.PI * 0.86, Math.PI * 0.06, false);
      g.stroke();
      g.moveTo(ex - a, ey + a * 0.45);
      g.lineTo(ex, ey);
      g.lineTo(ex + a * 0.32, ey + a);
      g.stroke();
      g.arc(0, 0, R, -Math.PI * 0.14, -Math.PI * 0.94, false);
      g.stroke();
      g.moveTo(-ex + a, -ey - a * 0.45);
      g.lineTo(-ex, -ey);
      g.lineTo(-ex - a * 0.32, -ey - a);
      g.stroke();
      break;
    }
  }
  return holder;
}

export interface ButtonOptions {
  name: string;
  text: string;
  subtext?: string;
  icon?: IconKind;
  hotkey?: string;
  x: number;
  y: number;
  width: number;
  height?: number;
  radius?: number;
  fill?: string;
  bevel?: string;
  border?: string;
  textFill?: string;
  size?: number;
  subSize?: number;
  enabled?: boolean;
  onClick: () => void;
}

function defaultBevel(fill: string): string {
  if (fill === THEME.primary) return THEME.primaryDark;
  if (fill === THEME.secondary) return THEME.secondaryDark;
  if (fill === THEME.amber) return THEME.amberDark;
  if (fill === THEME.danger) return THEME.dangerDark;
  if (fill === THEME.panel || fill === THEME.panelSoft) return THEME.bgDeep;
  return THEME.disabledDark;
}

export function button(parent: Node, options: ButtonOptions) {
  const {
    name,
    text,
    subtext,
    icon,
    hotkey,
    x,
    y,
    width,
    height = 88,
    radius = 18,
    size = 30,
    subSize = 21,
    enabled = true,
  } = options;
  const fill = enabled ? (options.fill ?? THEME.secondary) : THEME.disabled;
  const bevel = enabled ? (options.bevel ?? defaultBevel(fill)) : THEME.disabledDark;
  const textFill = enabled ? (options.textFill ?? (fill === THEME.amber ? THEME.bgDeep : THEME.text)) : THEME.muted;
  const border = enabled
    ? (options.border ?? (fill === THEME.primary ? THEME.gold : THEME.border))
    : THEME.borderSoft;

  // Keep the touch bounds fixed while the face compresses under the finger.
  const hit = node(parent, x, y, width, height, enabled ? `btn:${name}` : `off:${name}`);
  const target = enabled ? node(hit, 0, 0, width, height, 'face') : hit;
  const g = target.addComponent(Graphics);

  // Soft ambient crimson-gold halo under enabled primary CTAs.
  if (enabled && fill === THEME.primary) {
    g.strokeColor = color(THEME.coral, 42);
    g.lineWidth = 6;
    g.roundRect(-width / 2 - 1, -height / 2 - 2, width + 2, height + 2, radius + 1);
    g.stroke();
  }

  // Soft drop shadow
  g.fillColor = color('#000000', enabled ? 95 : 45);
  g.roundRect(-width / 2, -height / 2 - 5, width, height, radius);
  g.fill();

  // 3D bottom lip / bevel
  g.fillColor = color(bevel, 255);
  g.roundRect(-width / 2, -height / 2 - 2, width, height, radius);
  g.fill();

  // Main face
  const faceY = -height / 2 + 3;
  const faceH = height - 5;
  g.fillColor = color(fill, 255);
  g.roundRect(-width / 2, faceY, width, faceH, radius);
  g.fill();

  // Top glossy specular hairline
  if (enabled) {
    g.strokeColor = color('#ffffff', fill === THEME.primary ? 60 : 36);
    g.lineWidth = 2;
    g.moveTo(-width / 2 + radius, height / 2 - 3);
    g.lineTo(width / 2 - radius, height / 2 - 3);
    g.stroke();
  }

  // Rim border
  g.lineWidth = fill === THEME.primary && enabled ? 2.2 : 1.5;
  g.strokeColor = color(border, enabled ? (fill === THEME.primary ? 235 : 140) : 90);
  g.roundRect(-width / 2, faceY, width, faceH, radius);
  g.stroke();

  if (icon && !text) {
    drawIcon(target, icon, 0, 2, Math.min(width, height) * 0.46, textFill);
  } else if (icon && text) {
    drawIcon(target, icon, -width * 0.28, 2, size * 0.88, textFill);
    label(target, text, width * 0.1, 2, size, textFill, { bold: true, maxWidth: width * 0.62 });
  } else if (subtext) {
    const dy = Math.round(height * 0.16);
    label(target, text, 0, dy, size, textFill, { bold: true, maxWidth: width - 16 });
    const subFill = fill === THEME.amber || fill === THEME.primary ? textFill : THEME.goldBright;
    label(target, subtext, 0, -dy - 2, subSize, enabled ? subFill : THEME.muted, {
      bold: true,
      maxWidth: width - 16,
    });
  } else {
    label(target, text, 0, 2, size, textFill, { bold: true, maxWidth: width - 20 });
  }

  // Subtle PC desktop keyboard shortcut hint badge (shown only on desktop landscape)
  const vp = getViewport();
  if (hotkey && enabled && vp.landscape && vp.isFinePointer) {
    const kw = Math.max(20, hotkey.length * 8 + 10);
    const cap = rect(
      target,
      width / 2 - kw / 2 - (radius >= 16 ? 12 : 6),
      height / 2 - (height >= 56 ? 15 : 12),
      kw,
      16,
      '#000000',
      4,
      130,
      '#ffffff',
      1,
      55,
    );
    label(cap, hotkey, 0, 0, 11, THEME.text, { bold: true, alpha: 210 });
  }

  if (enabled) onTap(hit, options.onClick, { face: target });
  return target;
}

export function input(
  parent: Node,
  options: {
    name: string;
    value: string;
    placeholder: string;
    x: number;
    y: number;
    width: number;
    height?: number;
    fontSize?: number;
    maxLength: number;
    numeric?: boolean;
  },
) {
  const { x, y, width, height = 84, fontSize = 30 } = options;
  const lineH = Math.round(fontSize * 1.35);
  const background = node(parent, x, y, width, height);
  const g = background.addComponent(Graphics);
  const drawField = (focused: boolean) => {
    g.clear();
    g.fillColor = color(THEME.bgDeep, 235);
    g.roundRect(-width / 2, -height / 2, width, height, 16);
    g.fill();
    g.lineWidth = focused ? 3 : 2;
    g.strokeColor = color(focused ? THEME.gold : THEME.border);
    g.roundRect(-width / 2, -height / 2, width, height, 16);
    g.stroke();
  };
  drawField(false);

  const field = node(background, 0, 0, width - 24, lineH, `btn:${options.name}`);
  for (const name of ['TEXT_LABEL', 'PLACEHOLDER_LABEL']) {
    const text = node(field, -(width - 24) / 2, lineH / 2, width - 24, lineH, name);
    text.getComponent(UITransform)!.setAnchorPoint(0, 1);
    const labelComponent = text.addComponent(Label);
    labelComponent.fontFamily = FONT_FAMILY;
    labelComponent.useSystemFont = true;
    labelComponent.fontSize = fontSize;
    labelComponent.lineHeight = lineH;
    labelComponent.isBold = name === 'TEXT_LABEL';
    labelComponent.color = color(
      name === 'TEXT_LABEL' ? THEME.text : THEME.muted,
      name === 'TEXT_LABEL' ? 255 : 170,
    );
    labelComponent.horizontalAlign = Label.HorizontalAlign.CENTER;
    labelComponent.overflow = Label.Overflow.CLAMP;
  }
  const edit = field.addComponent(EditBox);
  edit.inputMode = options.numeric ? EditBox.InputMode.NUMERIC : EditBox.InputMode.SINGLE_LINE;
  edit.maxLength = options.maxLength;
  edit.placeholder = options.placeholder;
  edit.string = options.value;
  field.on('editing-did-began', () => drawField(true));
  field.on('editing-did-ended', () => drawField(false));
  onTap(background, () => edit.focus(), { scale: false, silent: true });
  return edit;
}

export interface SliderOptions {
  name?: string;
  x: number;
  y: number;
  width: number;
  height?: number;
  min: number;
  max: number;
  value: number;
  step?: number;
  onChange: (value: number) => void;
}

export interface SliderHandle {
  node: Node;
  setValue(value: number): void;
}

/** Interactive horizontal slider supporting both mouse and touch dragging. */
export function slider(parent: Node, options: SliderOptions): SliderHandle {
  const { name = 'slider', x, y, width, height = 56, min, max, step = 1, onChange } = options;
  const knobR = height >= 52 ? 19 : 16;
  const trackW = Math.max(40, width - knobR * 2);
  const trackH = 10;
  const holder = node(parent, x, y, width, height, `btn:${name}`);
  const trackG = node(holder, 0, 0, width, height).addComponent(Graphics);
  const knob = node(holder, 0, 0, knobR * 2 + 8, knobR * 2 + 8);
  const knobG = knob.addComponent(Graphics);

  knobG.fillColor = color('#000000', 110);
  knobG.circle(0, -3, knobR + 1);
  knobG.fill();
  knobG.fillColor = color(THEME.goldBright);
  knobG.circle(0, 0, knobR);
  knobG.fill();
  knobG.fillColor = color(THEME.primary);
  knobG.circle(0, 0, knobR * 0.56);
  knobG.fill();
  knobG.strokeColor = color('#fff7dc', 235);
  knobG.lineWidth = 2.5;
  knobG.circle(0, 0, knobR - 1.2);
  knobG.stroke();

  let current = Math.max(min, Math.min(max, Math.round(options.value)));

  const draw = () => {
    const ratio = max <= min ? 1 : (current - min) / (max - min);
    const fillW = trackW * ratio;
    trackG.clear();
    trackG.fillColor = color(THEME.bgDeep, 240);
    trackG.roundRect(-trackW / 2, -trackH / 2, trackW, trackH, trackH / 2);
    trackG.fill();
    trackG.strokeColor = color(THEME.border, 200);
    trackG.lineWidth = 1.5;
    trackG.roundRect(-trackW / 2, -trackH / 2, trackW, trackH, trackH / 2);
    trackG.stroke();

    if (fillW > 2) {
      trackG.fillColor = color(THEME.gold, 245);
      trackG.roundRect(-trackW / 2, -trackH / 2, fillW, trackH, trackH / 2);
      trackG.fill();
    }
    knob.setPosition(-trackW / 2 + fillW, 0);
  };

  let finger: number | null | undefined;
  let grabOffset = 0;
  const transform = holder.getComponent(UITransform)!;
  const applyTouch = (event: EventTouch) => {
    event.propagationStopped = true;
    if (finger !== event.getID()) return;
    const uiPos = event.getUILocation();
    const local = transform.convertToNodeSpaceAR(new Vec3(uiPos.x, uiPos.y, 0));
    if (event.type === Node.EventType.TOUCH_START) {
      const offset = local.x - knob.position.x;
      if (Math.abs(offset) <= knobR) {
        grabOffset = offset;
        return;
      }
      grabOffset = 0;
    }
    const ratio = Math.max(0, Math.min(1, (local.x - grabOffset + trackW / 2) / trackW));
    // The far end is always the maximum, even when it is not a whole step away.
    const next =
      max <= min
        ? min
        : ratio >= 1
          ? max
          : Math.min(max, min + Math.round((ratio * (max - min)) / step) * step);
    if (next !== current) {
      current = next;
      draw();
      onChange(current);
    }
  };

  holder.on(Node.EventType.TOUCH_START, (event: EventTouch) => {
    event.propagationStopped = true;
    if (finger !== undefined || max <= min) return;
    finger = event.getID();
    knob.setScale(1.2, 1.2, 1);
    sfx.unlock();
    applyTouch(event);
  });
  holder.on(Node.EventType.TOUCH_MOVE, applyTouch);
  const release = (event: EventTouch) => {
    event.propagationStopped = true;
    if (finger !== event.getID()) return;
    finger = undefined;
    knob.setScale(1, 1, 1);
  };
  holder.on(Node.EventType.TOUCH_END, release);
  holder.on(Node.EventType.TOUCH_CANCEL, release);
  holder.on(Node.EventType.MOUSE_ENTER, () => {
    if (typeof document !== 'undefined' && document.body) {
      document.body.style.cursor = 'pointer';
    }
  });
  holder.on(Node.EventType.MOUSE_LEAVE, () => resetCursor());
  holder.on(Node.EventType.NODE_DESTROYED, () => resetCursor());

  draw();
  return {
    node: holder,
    setValue(value: number) {
      const clamped = Math.max(min, Math.min(max, Math.round(value)));
      if (current === clamped) return;
      current = clamped;
      draw();
    },
  };
}
