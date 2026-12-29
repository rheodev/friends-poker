import { expect, test, vi } from 'vitest';
import { initialForm, renderLobby } from '../assets/scripts/views/lobby';

type KeyHandler = () => void | Promise<void>;
const keys = new Map<string, KeyHandler>();
const addComponent = vi.fn();
vi.mock('cc', () => ({ BlockInputEvents: 'BlockInputEvents' }));
vi.mock('../assets/scripts/net/session', () => ({
  CHOICES: {}, loadGame: () => 'zjh', loadOptions: () => ({ game: 'zjh' }),
  loadProfile: () => ({ nickname: 'Player', avatar: 0 }), roomInUrl: () => 'abcdef',
}));
vi.mock('../assets/scripts/widgets/layout', () => ({
  getViewport: () => ({ isMobile: true, landscape: true }), getOrientationPreference: () => 'landscape',
}));
vi.mock('../assets/scripts/widgets/pieces', () => ({ drawParlourBackdrop: vi.fn() }));
vi.mock('../assets/scripts/widgets/sound', () => ({ sfx: {} }));
vi.mock('../assets/scripts/widgets/ui', () => ({
  THEME: {}, backdrop: vi.fn(), label: () => ({}), panel: () => ({ isValid: true, addComponent }),
  section: (_root: unknown, name: string, _key: unknown, draw: (layer: object) => void) => {
    if (name === 'join' || name === 'room-keypad') draw({});
  },
  button: (_parent: unknown, key: { name: string; onClick: KeyHandler }) => keys.set(key.name, key.onClick),
}));

test('mobile landscape uses a touch-blocking keypad and ignores stale clipboard reads', async () => {
  const form = initialForm();
  expect(form.code).toBe('');
  const actions = {
    redraw: () => renderLobby({} as Parameters<typeof renderLobby>[0], form, actions),
    create: vi.fn(), join: vi.fn(), toggleOrientation: vi.fn(),
  };
  actions.redraw();
  keys.get('code')!();
  expect(addComponent).toHaveBeenCalledWith('BlockInputEvents');
  vi.stubGlobal('navigator', { clipboard: { readText: async () => 'https://example.org/?room=987654' } });
  try {
    const pending = keys.get('code-粘贴')!();
    for (const digit of '0123456') keys.get(`code-${digit}`)!();
    await pending;
    expect(form.code).toBe('012345');
    keys.get('code-删除')!();
    expect(form.code).toBe('01234');
    keys.get('code-清空')!();
    expect(form.code).toBe('');
    await keys.get('code-粘贴')!();
    expect(form.code).toBe('987654');
    keys.get('code-加入')!();
    expect(actions.join).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
