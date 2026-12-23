import { sys } from 'cc';
import { isGameType, type GameType } from '../shared/protocol';

/** `8123` is the local static server used during development. */
export const SERVER =
  location.port === '8123' ? `${location.protocol}//${location.hostname}:2567` : location.origin;

const TOKEN_KEY = 'fgf.token';
const PROFILE_KEY = 'fgf.profile';
const GAME_KEY = 'fgf.game';

export function loadGame(): GameType {
  const saved = sys.localStorage.getItem(GAME_KEY);
  return isGameType(saved) ? saved : 'zjh';
}

export function saveGame(game: GameType) {
  sys.localStorage.setItem(GAME_KEY, game);
}

export interface Profile {
  nickname: string;
  avatar: number;
  playerId: string;
}

export class ApiError extends Error {}

export function loadProfile(): Profile | null {
  const saved = sys.localStorage.getItem(PROFILE_KEY);
  return saved && sys.localStorage.getItem(TOKEN_KEY) ? JSON.parse(saved) : null;
}

export const token = () => sys.localStorage.getItem(TOKEN_KEY) ?? '';

export function forgetLogin() {
  sys.localStorage.removeItem(TOKEN_KEY);
  sys.localStorage.removeItem(PROFILE_KEY);
}

const REQUEST_TIMEOUT = 8000;

/** `retries` only covers lost connections; an answer from the server is final. */
async function request(path: string, body?: object, retries = body ? 0 : 2): Promise<any> {
  for (;;) {
    try {
      return await requestOnce(path, body);
    } catch (error) {
      if (error instanceof ApiError || retries-- <= 0) throw error;
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
  }
}

async function requestOnce(path: string, body?: object): Promise<any> {
  const headers: Record<string, string> = {};
  if (token()) headers.Authorization = `Bearer ${token()}`;
  if (body) headers['Content-Type'] = 'application/json';
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT);
  try {
    const response = await fetch(SERVER + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body && JSON.stringify(body),
      signal: abort.signal,
    });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 401) forgetLogin();
      throw new ApiError(data.error);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/** The server has no profile update, so a changed name or avatar is a new guest. */
export async function login(nickname: string, avatar: number): Promise<Profile> {
  const current = loadProfile();
  if (current && current.nickname === nickname && current.avatar === avatar) return current;
  const guest = await request('/api/guest', { nickname, avatar });
  const profile = { nickname, avatar, playerId: guest.playerId };
  sys.localStorage.setItem(TOKEN_KEY, guest.token);
  sys.localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  return profile;
}

export interface RoomConfig {
  game: GameType;
  totalHands: 5 | 10 | 20;
  baseStake: 1 | 2 | 5;
  turnSeconds: 10 | 20 | 30;
  rule235: boolean;
}

/** Kept until a creation is confirmed, so trying again after a lost answer finds the same room. */
let unconfirmed: { config: string; requestId: string } | null = null;

export async function createRoom({ game, totalHands, baseStake, turnSeconds, rule235 }: RoomConfig) {
  const body = { game, totalHands, baseStake, turnSeconds, rule235: game === 'zjh' && rule235 };
  const config = JSON.stringify(body);
  if (unconfirmed?.config !== config) {
    // crypto.randomUUID is missing on plain-HTTP LAN addresses.
    const requestId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    unconfirmed = { config, requestId };
  }
  const room: { code: string; roomId: string } = await request(
    '/api/rooms',
    { ...body, requestId: unconfirmed.requestId },
    1,
  );
  unconfirmed = null;
  return room;
}

export const findRoom = async (code: string): Promise<{ roomId: string; game: GameType }> => {
  const res = await request(`/api/rooms/${encodeURIComponent(code)}`);
  return { roomId: res.roomId, game: isGameType(res.game) ? res.game : 'zjh' };
};

export const roomInUrl = () => new URLSearchParams(location.search).get('room') ?? '';

/** Keeping the room number in the address makes a refresh return to the table. */
export function setRoomInUrl(code: string) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  history.replaceState(null, '', url.toString());
}
