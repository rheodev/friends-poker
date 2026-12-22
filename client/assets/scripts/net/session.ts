import { sys } from 'cc';
import type { GameType } from '../shared/protocol';

/** `8123` is the local static server used during development. */
export const SERVER =
  location.port === '8123' ? `${location.protocol}//${location.hostname}:2567` : location.origin;

const TOKEN_KEY = 'fgf.token';
const PROFILE_KEY = 'fgf.profile';
const GAME_KEY = 'fgf.game';

export function loadGame(): GameType {
  return sys.localStorage.getItem(GAME_KEY) === 'holdem' ? 'holdem' : 'zjh';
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

async function request(path: string, body?: object): Promise<any> {
  const headers: Record<string, string> = {};
  if (token()) headers.Authorization = `Bearer ${token()}`;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(SERVER + path, {
    method: body ? 'POST' : 'GET',
    headers,
    body: body && JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401) forgetLogin();
    throw new ApiError(data.error);
  }
  return data;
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

export const createRoom = ({ game, totalHands, baseStake, turnSeconds, rule235 }: RoomConfig) =>
  request('/api/rooms', { game, totalHands, baseStake, turnSeconds, rule235: game === 'zjh' && rule235 }) as Promise<{
    code: string;
    roomId: string;
  }>;

export const findRoom = async (code: string): Promise<{ roomId: string; game: GameType }> => {
  const res = await request(`/api/rooms/${encodeURIComponent(code)}`);
  return { roomId: res.roomId, game: res.game === 'holdem' ? 'holdem' : 'zjh' };
};

export const roomInUrl = () => new URLSearchParams(location.search).get('room') ?? '';

/** Keeping the room number in the address makes a refresh return to the table. */
export function setRoomInUrl(code: string) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  history.replaceState(null, '', url.toString());
}
