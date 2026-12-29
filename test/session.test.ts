import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => new Map<string, string>());
vi.mock('cc', () => ({
  sys: { localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  } },
}));

const fetchMock = vi.fn();
const guest = { nickname: '玩家', avatar: 2, playerId: 'old' };
const denied = () => Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });

beforeEach(() => {
  storage.set('fgf.profile', JSON.stringify(guest));
  storage.set('fgf.token', 'expired');
  vi.stubGlobal('location', new URL('http://localhost:8123'));
  vi.stubGlobal('fetch', fetchMock.mockReset());
});
afterEach(() => {
  storage.clear();
  vi.unstubAllGlobals();
});

it.each(['create', 'join'])('recovers a stale guest on the first %s attempt', async (action) => {
  const { enterRoom, loadOptions, loadProfile } = await import('../client/assets/scripts/net/session');
  const create = action === 'create';
  fetchMock.mockResolvedValueOnce(denied())
    .mockResolvedValueOnce(Response.json({ playerId: 'new', token: 'fresh' }))
    .mockResolvedValueOnce(Response.json(create ? { roomId: 'room', code: '123456' } : { roomId: 'room', game: 'nn' }));
  const result = await enterRoom(guest.nickname, guest.avatar, create ? loadOptions('nn') : '123456');
  expect(result).toEqual({ roomId: 'room', code: '123456', game: 'nn', profile: { ...guest, playerId: 'new' } });
  expect(loadProfile()).toEqual(result.profile);
  const [first, login, retry] = fetchMock.mock.calls;
  expect(login[0]).toBe('http://localhost:2567/api/guest');
  expect(retry[0]).toBe(first[0]);
  expect(retry[1].body).toBe(first[1].body);
  expect(retry[1].headers.Authorization).toBe('Bearer fresh');
});

it('stops after one failed refresh', async () => {
  const { enterRoom } = await import('../client/assets/scripts/net/session');
  fetchMock.mockResolvedValueOnce(denied())
    .mockResolvedValueOnce(Response.json({ playerId: 'new', token: 'fresh' }))
    .mockResolvedValueOnce(denied());
  await expect(enterRoom(guest.nickname, guest.avatar, '123456')).rejects.toThrow('UNAUTHORIZED');
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it('keeps the current guest on a room limit error', async () => {
  const { enterRoom, loadOptions, loadProfile } = await import('../client/assets/scripts/net/session');
  fetchMock.mockResolvedValueOnce(Response.json({ error: 'RATE_LIMITED' }, { status: 429 }));
  await expect(enterRoom(guest.nickname, guest.avatar, loadOptions('zjh'))).rejects.toThrow('RATE_LIMITED');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(loadProfile()).toEqual(guest);
});

it('does not clear a newer login when an earlier request is rejected', async () => {
  const { enterRoom, loadProfile } = await import('../client/assets/scripts/net/session');
  const newer = { ...guest, playerId: 'newer' };
  fetchMock.mockImplementationOnce(async () => {
    storage.set('fgf.profile', JSON.stringify(newer));
    storage.set('fgf.token', 'newer');
    return denied();
  });
  await expect(enterRoom(guest.nickname, guest.avatar, '123456')).rejects.toThrow('UNAUTHORIZED');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(loadProfile()).toEqual(newer);
});
