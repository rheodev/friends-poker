import { macro, ResolutionPolicy, sys, view } from 'cc';

export type LayoutMode = 'landscape' | 'portrait';
export type OrientationPreference = LayoutMode;

export interface ViewportInfo {
  mode: LayoutMode;
  landscape: boolean;
  isMobile: boolean;
  rotated: boolean;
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
const ORIENTATION_KEY = 'fgf.orientation';

let lastKey = '';
let appliedOrientation: number | null = null;
let orientationPref: OrientationPreference = loadOrientationPreference();
let current: ViewportInfo = {
  mode: 'portrait',
  landscape: false,
  isMobile: false,
  rotated: false,
  isFinePointer: false,
  visibleW: PORTRAIT_W,
  visibleH: PORTRAIT_H,
  safeX: 0,
  safeY: 0,
  edge: 0,
  changed: false,
};

function loadOrientationPreference(): OrientationPreference {
  try {
    return sys.localStorage?.getItem(ORIENTATION_KEY) === 'portrait' ? 'portrait' : 'landscape';
  } catch {
    return 'landscape';
  }
}

export function getOrientationPreference(): OrientationPreference {
  return orientationPref;
}

export function setOrientationPreference(pref: OrientationPreference): ViewportInfo {
  orientationPref = pref;
  try {
    sys.localStorage?.setItem(ORIENTATION_KEY, pref);
  } catch {
    // Ignore storage errors in restricted WebViews.
  }
  return syncViewport();
}

export function toggleOrientationPreference(): ViewportInfo {
  return setOrientationPreference(orientationPref === 'landscape' ? 'portrait' : 'landscape');
}

function detectFinePointer(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: fine)').matches);
  } catch {
    return false;
  }
}

/** Notch and home-indicator insets in CSS pixels, exposed by style.css. */
function safeInsets(rotated: boolean) {
  const css = getComputedStyle(document.documentElement);
  const read = (side: string) => parseFloat(css.getPropertyValue(`--safe-${side}`)) || 0;
  const versionSpace = parseFloat(css.getPropertyValue('--build-version-space')) || 0;
  const top = read('top');
  const right = read('right');
  const bottom = read('bottom');
  const left = read('left');
  // When Cocos rotates #GameDiv 90deg clockwise, physical top/right/bottom/left map to left/top/right/bottom.
  return rotated
    ? { top: right, right: bottom, bottom: left + versionSpace, left: top }
    : { top, right, bottom: bottom + versionSpace, left };
}

/**
 * Fits the 1280x720 (landscape) or 750x1334 (portrait) layout inside the safe area.
 * Mobile devices default to landscape and rotate the game frame via Cocos when held vertically.
 */
export function syncViewport(): ViewportInfo {
  const isMobile = Boolean(sys.isMobile);
  const desired = isMobile
    ? orientationPref === 'landscape'
      ? macro.ORIENTATION_LANDSCAPE
      : macro.ORIENTATION_PORTRAIT
    : macro.ORIENTATION_AUTO;
  const orientationChanged = desired !== appliedOrientation;
  if (orientationChanged) {
    appliedOrientation = desired;
    view.setOrientation(desired);
  }

  const rawW = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 750);
  const rawH = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1334);
  const physicalLandscape = rawW > rawH;
  const rotated = isMobile && (orientationPref === 'landscape' ? !physicalLandscape : physicalLandscape);

  if (typeof document !== 'undefined' && document.documentElement) {
    if (rotated) document.documentElement.dataset.rotated = '1';
    else delete document.documentElement.dataset.rotated;
  }

  const winW = rotated ? rawH : rawW;
  const winH = rotated ? rawW : rawH;
  const landscape = isMobile ? orientationPref === 'landscape' : winW / winH >= 1.15;
  const mode: LayoutMode = landscape ? 'landscape' : 'portrait';
  const [layoutW, layoutH] = landscape ? [LANDSCAPE_W, LANDSCAPE_H] : [PORTRAIT_W, PORTRAIT_H];

  const inset = safeInsets(rotated);
  const safeH = Math.max(1, winH - inset.top - inset.bottom);
  const scale = Math.min(Math.max(1, winW - inset.left - inset.right) / layoutW, safeH / layoutH);
  const visibleW = Math.round(winW / scale);
  const visibleH = Math.round(winH / scale);
  const key = `${mode}:${rotated ? 1 : 0}:${visibleW}x${visibleH}`;
  if (orientationChanged || key !== lastKey) {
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
    current.rotated !== rotated ||
    current.isMobile !== isMobile ||
    (Object.keys(next) as (keyof typeof next)[]).some((name) => Math.abs(next[name] - current[name]) > 6);

  current = { mode, landscape, isMobile, rotated, isFinePointer: detectFinePointer(), ...next, changed };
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
