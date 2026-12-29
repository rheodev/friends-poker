import { expect, test, vi } from 'vitest';
import { App } from '../assets/scripts/views/App';
import { TableView } from '../assets/scripts/views/table';

const viewport = { landscape: true, rotateLayers: false, safeX: 17, safeY: -9 };
vi.mock('../assets/scripts/widgets/layout', () => ({ getViewport: () => viewport }));
vi.mock('../assets/scripts/net/link', () => ({}));
vi.mock('../assets/scripts/net/session', () => ({}));
vi.mock('../assets/scripts/widgets/quality', () => ({}));
vi.mock('../assets/scripts/widgets/sound', () => ({}));
vi.mock('../assets/scripts/widgets/pieces', () => ({ card: vi.fn() }));
vi.mock('../assets/scripts/views/ddz', () => ({}));
vi.mock('../assets/scripts/views/pdk', () => ({}));
vi.mock('../assets/scripts/views/holdem', () => ({}));
vi.mock('../assets/scripts/views/final', () => ({}));
vi.mock('../assets/scripts/views/lobby', () => ({}));
vi.mock('cc', () => ({
  _decorator: { ccclass: () => (cls: unknown) => cls }, Component: class {},
  Node: { EventType: { TOUCH_START: 'start', TOUCH_MOVE: 'move', TOUCH_END: 'end', TOUCH_CANCEL: 'cancel' } },
  UITransform: class {}, Graphics: class {},
  Vec3: class { constructor(public x: number, public y: number) {} },
  tween: () => ({ to() { return this; }, call() { return this; }, start() { return this; }, stop() {} }),
}));

const node = vi.fn();
vi.mock('../assets/scripts/widgets/ui', () => ({
  node: () => node(), onTap: vi.fn(), badge: vi.fn(), reducedMotion: () => true,
  color: vi.fn(), THEME: {},
}));

function placeLayers(rotated: boolean) {
  viewport.rotateLayers = rotated;
  const screen = { angle: 0, setPosition: vi.fn() };
  const banner = { angle: 0, setPosition: vi.fn() };
  const app = Object.assign(Object.create(App.prototype), { screen, banner });
  app.placeLayers();
  return { app, screen, banner };
}

test('rotates both layers with the safe area and restores them when the browser turns', () => {
  const { app, screen, banner } = placeLayers(true);
  for (const layer of [screen, banner]) {
    expect(layer.angle).toBe(-90);
    expect(layer.setPosition).toHaveBeenCalledWith(-9, -17);
  }
  viewport.rotateLayers = false;
  app.placeLayers();
  for (const layer of [screen, banner]) {
    expect(layer.angle).toBe(0);
    expect(layer.setPosition).toHaveBeenLastCalledWith(17, -9);
  }
});

test.each([false, true])('only an upward card swipe reveals the hand (rotated: %s)', (rotated) => {
  const { screen } = placeLayers(rotated);
  const handlers: Record<string, (event: unknown) => void> = {};
  const hit = {
    activeInHierarchy: true,
    on: (name: string, fn: (event: unknown) => void) => { handlers[name] = fn; },
    getComponent: vi.fn(() => ({
      // Invert the layer rotation as Cocos does for a world-to-local conversion.
      convertToNodeSpaceAR: ({ x, y }: { x: number; y: number }) => screen.angle === -90 ? { x: -y, y: x } : { x, y },
    })),
  };
  const paper = { clear() {}, moveTo() {}, lineTo() {}, close() {}, fill() {}, stroke() {} };
  node.mockReturnValueOnce({}).mockReturnValueOnce(hit).mockReturnValueOnce({ addComponent: () => paper, setPosition() {} });
  const submit = vi.fn();
  const table = Object.assign(Object.create(TableView.prototype), {
    hand: { destroyAllChildren() {} }, state: { phase: 'BETTING', handNo: 1 }, me: () => ({ status: 'active' }), submit,
  });
  table.renderHand();
  const touch = (x: number, y: number) => ({ getID: () => 1, getUILocation: () => ({ x, y }) });
  const swipe = (x: number, y: number) => {
    handlers.start(touch(20, 30));
    handlers.move(touch(20 + x, 30 + y));
    handlers.end(touch(20 + x, 30 + y));
  };
  swipe(rotated ? 0 : 60, rotated ? -60 : 0);
  swipe(rotated ? -60 : 0, rotated ? 0 : -60);
  expect(submit).not.toHaveBeenCalled();
  swipe(rotated ? 60 : 0, rotated ? 0 : 60);
  expect(submit).toHaveBeenCalledExactlyOnceWith('look');
  expect(hit.getComponent).toHaveBeenCalledOnce();
});
