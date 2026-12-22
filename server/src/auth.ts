import { createHash, randomBytes } from 'node:crypto';
import type { Db, PlayerRecord } from './db/index';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export function createGuest(db: Db, nickname: string, avatar: number) {
  const token = randomBytes(32).toString('base64url');
  const playerId = db.createPlayer(nickname, avatar, hashToken(token));
  return { playerId, token };
}

export function authenticate(db: Db, token: string | undefined): PlayerRecord | undefined {
  return token ? db.findPlayerByTokenHash(hashToken(token)) : undefined;
}
