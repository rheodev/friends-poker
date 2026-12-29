import { sys } from 'cc';
import {
  DEFAULT_RULES,
  GAME_RULES,
  gameRules,
  isGameType,
  type GameType,
  type RoomRules,
} from '../shared/protocol';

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

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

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
  const sentToken = token();
  if (sentToken) headers.Authorization = `Bearer ${sentToken}`;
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
      if (response.status === 401 && sentToken === token()) forgetLogin();
      throw new ApiError(data.error, response.status);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/** The server has no profile update, so a changed name or avatar is a new guest. */
async function login(nickname: string, avatar: number): Promise<Profile> {
  const guest = await request('/api/guest', { nickname, avatar });
  const profile = { nickname, avatar, playerId: guest.playerId };
  sys.localStorage.setItem(TOKEN_KEY, guest.token);
  sys.localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  return profile;
}

export const CHOICES = {
  totalHands: [5, 10, 20, 30],
  baseStake: [1, 2, 5, 10],
  turnSeconds: [10, 20, 30],
  rule235: [false, true],
  maxLevel: [8, 16, 32],
  maxRound: [10, 20, 30],
  bigBlind: [2, 4, 10],
  buyInBB: [50, 100, 200],
  runTwice: [false, true],
  ddzMode: ['score', 'rob'],
  ddzDouble: [false, true],
  ddzShow: [false, true],
  ddzCap: [64, 256, 0],
  nnMode: ['classic', 'crazy'],
  nnBanker: ['rob', 'fixed'],
  nnFirst: ['random', 'host'],
} as const;

export interface RoomConfig extends RoomRules {
  game: GameType;
  totalHands: 5 | 10 | 20 | 30;
  baseStake: 1 | 2 | 5 | 10;
  turnSeconds: 10 | 20 | 30;
  rule235: boolean;
}

const optionsKey = (game: GameType) => `fgf.options.${game}`;
const optionNames = (game: GameType) => [
  'totalHands',
  'baseStake',
  'turnSeconds',
  ...(game === 'zjh' ? ['rule235'] : []),
  ...GAME_RULES[game],
] as (keyof typeof CHOICES)[];

/** The last choices made for one game; anything no longer offered falls back to the default. */
export function loadOptions(game: GameType): RoomConfig {
  const config: RoomConfig = {
    ...DEFAULT_RULES,
    game,
    totalHands: 10,
    baseStake: 1,
    turnSeconds: 20,
    rule235: false,
  };
  let saved: any = null;
  try {
    saved = JSON.parse(sys.localStorage.getItem(optionsKey(game)) || 'null');
  } catch {
    // A damaged entry is the same as none.
  }
  for (const name of optionNames(game)) {
    if ((CHOICES[name] as readonly unknown[]).indexOf(saved?.[name]) >= 0) {
      (config as any)[name] = saved[name];
    }
  }
  return config;
}

export function saveOptions(config: RoomConfig) {
  const chosen: Record<string, unknown> = {};
  for (const name of optionNames(config.game)) chosen[name] = config[name];
  sys.localStorage.setItem(optionsKey(config.game), JSON.stringify(chosen));
}

/** Kept until a creation is confirmed, so trying again after a lost answer finds the same room. */
let unconfirmed: { config: string; requestId: string } | null = null;

async function createRoom(options: RoomConfig) {
  const { game, totalHands, baseStake, turnSeconds, rule235 } = options;
  const body = {
    game,
    totalHands,
    baseStake,
    turnSeconds,
    rule235: game === 'zjh' && rule235,
    ...gameRules(game, options),
  };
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

const findRoom = async (code: string): Promise<{ roomId: string; game: GameType }> => {
  const res = await request(`/api/rooms/${encodeURIComponent(code)}`);
  return { roomId: res.roomId, game: isGameType(res.game) ? res.game : 'zjh' };
};

export async function enterRoom(nickname: string, avatar: number, room: RoomConfig | string) {
  const enter = async (profile: Profile) => typeof room === 'string'
    ? { profile, code: room, ...await findRoom(room) }
    : { profile, game: room.game, ...await createRoom(room) };

  const cached = loadProfile();
  if (cached && cached.nickname === nickname && cached.avatar === avatar) {
    try {
      return await enter(cached);
    } catch (error) {
      // requirePlayer rejects before creating a room. Only refresh a rejected cached guest.
      if (!(error instanceof ApiError) || error.status !== 401 || error.message !== 'UNAUTHORIZED' || token()) {
        throw error;
      }
    }
  }
  return enter(await login(nickname, avatar));
}

export const roomInUrl = () => new URLSearchParams(location.search).get('room') ?? '';

/** Keeping the room number in the address makes a refresh return to the table. */
export function setRoomInUrl(code: string) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  history.replaceState(null, '', url.toString());
}
