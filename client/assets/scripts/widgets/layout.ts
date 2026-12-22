import { ResolutionPolicy, view } from 'cc';

export type LayoutMode = 'landscape' | 'portrait';

export interface ViewportInfo {
  mode: LayoutMode;
  landscape: boolean;
  isFinePointer: boolean;
  visibleW: number;
  visibleH: number;
  changed: boolean;
}

const LANDSCAPE_W = 1280;
const LANDSCAPE_H = 720;
const PORTRAIT_W = 750;
const PORTRAIT_H = 1334;

let lastKey = '';
let current: ViewportInfo = {
  mode: 'portrait',
  landscape: false,
  isFinePointer: false,
  visibleW: PORTRAIT_W,
  visibleH: PORTRAIT_H,
  changed: false,
};

function detectFinePointer(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: fine)').matches);
  } catch {
    return false;
  }
}

/**
 * Adapts Cocos design resolution and policy to the current browser viewport:
 * - PC Web / landscape (aspect >= 1.15): 1280x720 with no-crop full-bleed policy.
 * - H5 / portrait (aspect < 1.15): 750x1334 with no-crop full-bleed policy.
 */
export function syncViewport(): ViewportInfo {
  const winW = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 750);
  const winH = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1334);
  const aspect = winW / winH;
  const landscape = aspect >= 1.15;
  const mode: LayoutMode = landscape ? 'landscape' : 'portrait';

  let designW: number;
  let designH: number;
  let policy: number;

  if (landscape) {
    designW = LANDSCAPE_W;
    designH = LANDSCAPE_H;
    policy = aspect >= LANDSCAPE_W / LANDSCAPE_H ? ResolutionPolicy.FIXED_HEIGHT : ResolutionPolicy.FIXED_WIDTH;
  } else {
    designW = PORTRAIT_W;
    designH = PORTRAIT_H;
    policy = aspect <= PORTRAIT_W / PORTRAIT_H ? ResolutionPolicy.FIXED_WIDTH : ResolutionPolicy.FIXED_HEIGHT;
  }

  const key = `${designW}x${designH}:${policy}`;
  const modeChanged = current.mode !== mode;
  if (key !== lastKey) {
    lastKey = key;
    view.setDesignResolutionSize(designW, designH, policy);
  }

  const size = view.getVisibleSize();
  const visibleW = Math.round(size.width || designW);
  const visibleH = Math.round(size.height || designH);
  const changed = modeChanged || Math.abs(visibleW - current.visibleW) > 6 || Math.abs(visibleH - current.visibleH) > 6;

  current = {
    mode,
    landscape,
    isFinePointer: detectFinePointer(),
    visibleW,
    visibleH,
    changed,
  };
  return current;
}

export function getViewport(): ViewportInfo {
  return current;
}

export function resetCursor() {
  if (typeof document !== 'undefined' && document.body) {
    document.body.style.cursor = 'default';
  }
}
