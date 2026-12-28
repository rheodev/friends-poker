import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type * as LayoutModule from '../assets/scripts/widgets/layout';

const storage = new Map<string, string>();
const setOrientation = vi.fn();
const setDesignResolutionSize = vi.fn();
const sysMock = {
  isMobile: false,
  localStorage: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => {
      storage.set(k, v);
    },
  },
};

vi.mock('cc', () => ({
  macro: {
    ORIENTATION_AUTO: 0,
    ORIENTATION_PORTRAIT: 1,
    ORIENTATION_LANDSCAPE: 2,
  },
  ResolutionPolicy: { FIXED_WIDTH: 2 },
  sys: sysMock,
  view: {
    setOrientation,
    setDesignResolutionSize,
  },
}));

const insets: Record<string, string> = {};
const dataset: Record<string, string> = {};

function setEnv(width: number, height: number, finePointer: boolean, css: Record<string, string> = {}) {
  for (const k of Object.keys(insets)) delete insets[k];
  Object.assign(insets, { '--build-version-space': '14px', ...css });
  vi.stubGlobal('window', {
    innerWidth: width,
    innerHeight: height,
    matchMedia: () => ({ matches: finePointer }),
  });
  vi.stubGlobal('document', {
    documentElement: { clientWidth: width, clientHeight: height, dataset },
    body: { style: { cursor: 'default' } },
  });
  vi.stubGlobal('getComputedStyle', () => ({
    getPropertyValue: (name: string) => insets[name] ?? '0px',
  }));
}

beforeEach(() => {
  storage.clear();
  for (const k of Object.keys(dataset)) delete dataset[k];
  setOrientation.mockClear();
  setDesignResolutionSize.mockClear();
  sysMock.isMobile = false;
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function loadLayout() {
  return vi.importActual<typeof LayoutModule>('../assets/scripts/widgets/layout');
}

describe('mobile landscape viewport adaptation', () => {
  test('defaults to rotated landscape on portrait mobile and maps safe insets', async () => {
    sysMock.isMobile = true;
    setEnv(390, 844, false, { '--safe-top': '47px', '--safe-bottom': '34px' });
    const layout = await loadLayout();

    const vp = layout.syncViewport();
    expect(layout.getOrientationPreference()).toBe('landscape');
    expect(vp.isMobile).toBe(true);
    expect(vp.landscape).toBe(true);
    expect(vp.rotated).toBe(true);
    expect(vp.isFinePointer).toBe(false);
    expect(vp.edge).toBe(0);
    // Notch on physical top (47px) becomes rotated left; home bar (34px) becomes rotated right.
    expect(vp.safeX).toBeGreaterThan(0);
    expect(dataset.rotated).toBe('1');
    expect(setOrientation).toHaveBeenCalledWith(2);
    expect(setDesignResolutionSize).toHaveBeenCalledWith(vp.visibleW, vp.visibleH, 2);
  });

  test('drops CSS rotation when mobile device is physically landscape', async () => {
    sysMock.isMobile = true;
    setEnv(844, 390, false, { '--safe-left': '47px', '--safe-right': '47px', '--safe-bottom': '21px' });
    const layout = await loadLayout();

    const vp = layout.syncViewport();
    expect(vp.landscape).toBe(true);
    expect(vp.rotated).toBe(false);
    expect(dataset.rotated).toBeUndefined();
    expect(vp.safeX).toBe(0);
    expect(vp.safeY).toBeGreaterThan(0);
  });

  test('toggles mobile between landscape and portrait and remembers preference', async () => {
    sysMock.isMobile = true;
    setEnv(390, 844, false);
    const layout = await loadLayout();

    const land = layout.syncViewport();
    expect(land.mode).toBe('landscape');
    expect(land.rotated).toBe(true);

    const port = layout.toggleOrientationPreference();
    expect(storage.get('fgf.orientation')).toBe('portrait');
    expect(port.mode).toBe('portrait');
    expect(port.landscape).toBe(false);
    expect(port.rotated).toBe(false);
    expect(port.changed).toBe(true);
    expect(dataset.rotated).toBeUndefined();
    expect(setOrientation).toHaveBeenLastCalledWith(1);

    const back = layout.toggleOrientationPreference();
    expect(storage.get('fgf.orientation')).toBe('landscape');
    expect(back.mode).toBe('landscape');
    expect(back.rotated).toBe(true);
    expect(back.changed).toBe(true);
    expect(setOrientation).toHaveBeenLastCalledWith(2);
  });

  test('restores saved portrait preference on mobile reload', async () => {
    sysMock.isMobile = true;
    storage.set('fgf.orientation', 'portrait');
    setEnv(390, 844, false);
    const layout = await loadLayout();

    const vp = layout.syncViewport();
    expect(layout.getOrientationPreference()).toBe('portrait');
    expect(vp.mode).toBe('portrait');
    expect(vp.rotated).toBe(false);
    expect(setOrientation).toHaveBeenCalledWith(1);
  });

  test('keeps desktop auto orientation and aspect-based layout unchanged', async () => {
    sysMock.isMobile = false;
    setEnv(1440, 900, true);
    const layout = await loadLayout();

    const vp = layout.syncViewport();
    expect(vp.isMobile).toBe(false);
    expect(vp.landscape).toBe(true);
    expect(vp.rotated).toBe(false);
    expect(vp.isFinePointer).toBe(true);
    expect(setOrientation).toHaveBeenCalledWith(0);

    setEnv(600, 900, true);
    const narrow = layout.syncViewport();
    expect(narrow.landscape).toBe(false);
    expect(narrow.rotated).toBe(false);
  });
});
