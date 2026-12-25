import { ResolutionPolicy, view } from 'cc';

export type LayoutMode = 'landscape' | 'portrait';

export interface ViewportInfo {
  mode: LayoutMode;
  landscape: boolean;
  isFinePointer: boolean;
  visibleW: number;
  visibleH: number;
  /** Centre of the safe area relative to the screen centre. */
  safeX: number;
  safeY: number;
  /** Spare height above and below the portrait layout; bars move out by it on tall screens. */
  edge: number;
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
  safeX: 0,
  safeY: 0,
  edge: 0,
  changed: false,
};

function detectFinePointer(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: fine)').matches);
  } catch {
    return false;
  }
}

/** Notch and home-indicator insets in CSS pixels, exposed by style.css. */
function safeInsets() {
  const css = getComputedStyle(document.documentElement);
  const read = (side: string) => parseFloat(css.getPropertyValue(`--safe-${side}`)) || 0;
  const versionSpace = parseFloat(css.getPropertyValue('--build-version-space')) || 0;
  return { top: read('top'), right: read('right'), bottom: read('bottom') + versionSpace, left: read('left') };
}

/**
 * Fits the 1280x720 (aspect >= 1.15) or 750x1334 layout inside the safe area.
 * The canvas itself stays full-bleed, so backgrounds also cover the notch.
 */
export function syncViewport(): ViewportInfo {
  const winW = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 750);
  const winH = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1334);
  const landscape = winW / winH >= 1.15;
  const mode: LayoutMode = landscape ? 'landscape' : 'portrait';
  const [layoutW, layoutH] = landscape ? [LANDSCAPE_W, LANDSCAPE_H] : [PORTRAIT_W, PORTRAIT_H];

  const inset = safeInsets();
  const safeH = Math.max(1, winH - inset.top - inset.bottom);
  const scale = Math.min(Math.max(1, winW - inset.left - inset.right) / layoutW, safeH / layoutH);
  const visibleW = Math.round(winW / scale);
  const visibleH = Math.round(winH / scale);
  const key = `${visibleW}x${visibleH}`;
  if (key !== lastKey) {
    lastKey = key;
    view.setDesignResolutionSize(visibleW, visibleH, ResolutionPolicy.FIXED_WIDTH);
  }

  const next = {
    visibleW,
    visibleH,
    safeX: Math.round((inset.left - inset.right) / 2 / scale),
    safeY: Math.round((inset.bottom - inset.top) / 2 / scale),
    edge: landscape ? 0 : Math.min(260, Math.max(0, Math.round((safeH / scale - layoutH) / 2))),
  };
  const changed =
    current.mode !== mode ||
    (Object.keys(next) as (keyof typeof next)[]).some((name) => Math.abs(next[name] - current[name]) > 6);

  current = { mode, landscape, isFinePointer: detectFinePointer(), ...next, changed };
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
