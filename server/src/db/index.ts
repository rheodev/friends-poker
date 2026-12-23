import Database from 'better-sqlite3';
import { randomInt, randomUUID } from 'node:crypto';
import { isGameType, type Card, type GameType } from '@fgf/core';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS player (
  id          TEXT PRIMARY KEY,
  nickname    TEXT NOT NULL,
  avatar      INTEGER NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,
  created_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS room (
  id          TEXT PRIMARY KEY,
  code        TEXT NOT NULL,
  host_id     TEXT NOT NULL REFERENCES player(id),
  config      TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  ended_at    INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS room_active_code ON room(code) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS hand (
  id           INTEGER PRIMARY KEY,
  room_id      TEXT NOT NULL REFERENCES room(id),
  hand_no      INTEGER NOT NULL,
  dealer_seat  INTEGER NOT NULL,
  pot          INTEGER NOT NULL,
  cards        TEXT NOT NULL,
  actions      TEXT NOT NULL,
  ended_at     INTEGER NOT NULL,
  UNIQUE (room_id, hand_no)
);
CREATE TABLE IF NOT EXISTS hand_score (
  hand_id    INTEGER NOT NULL REFERENCES hand(id),
  player_id  TEXT NOT NULL REFERENCES player(id),
  seat       INTEGER NOT NULL,
  delta      INTEGER NOT NULL,
  PRIMARY KEY (hand_id, player_id)
);
`;

export interface PlayerRecord {
  id: string;
  nickname: string;
  avatar: number;
}

export interface HandRecord {
  handNo: number;
  dealerSeat: number;
  pot: number;
  cards: { seat: number; cards: Card[] }[];
  actions: unknown[];
  scores: { playerId: string; seat: number; delta: number }[];
}

export function openDatabase(path: string) {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  // Hands in progress do not survive a restart, so neither do their rooms.
  db.prepare('UPDATE room SET ended_at = ? WHERE ended_at IS NULL').run(Date.now());

  const insertHand = db.prepare(
    `INSERT INTO hand (room_id, hand_no, dealer_seat, pot, cards, actions, ended_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertScore = db.prepare(
    'INSERT INTO hand_score (hand_id, player_id, seat, delta) VALUES (?, ?, ?, ?)',
  );

  const saveHand = db.transaction((roomId: string, hand: HandRecord) => {
    if (hand.scores.reduce((sum, s) => sum + s.delta, 0) !== 0) {
      throw new Error(`room ${roomId} hand ${hand.handNo}: score deltas do not sum to zero`);
    }
    const { lastInsertRowid } = insertHand.run(
      roomId,
      hand.handNo,
      hand.dealerSeat,
      hand.pot,
      JSON.stringify(hand.cards),
      JSON.stringify(hand.actions),
      Date.now(),
    );
    for (const s of hand.scores) insertScore.run(lastInsertRowid, s.playerId, s.seat, s.delta);
  });

  return {
    raw: db,
    saveHand,
    createPlayer(nickname: string, avatar: number, tokenHash: string): string {
      const id = randomUUID();
      db.prepare('INSERT INTO player VALUES (?, ?, ?, ?, ?)').run(
        id,
        nickname,
        avatar,
        tokenHash,
        Date.now(),
      );
      return id;
    },
    findPlayerByTokenHash(tokenHash: string): PlayerRecord | undefined {
      return db
        .prepare('SELECT id, nickname, avatar FROM player WHERE token_hash = ?')
        .get(tokenHash) as PlayerRecord | undefined;
    },
    /** Returns a room number unused by any active room. */
    createRoom(id: string, hostId: string, config: object): string {
      const insert = db.prepare(
        'INSERT INTO room (id, code, host_id, config, created_at) VALUES (?, ?, ?, ?, ?)',
      );
      for (let attempt = 0; ; attempt++) {
        const code = String(randomInt(1_000_000)).padStart(6, '0');
        try {
          insert.run(id, code, hostId, JSON.stringify(config), Date.now());
          return code;
        } catch (error) {
          const duplicate = (error as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE';
          if (!duplicate || attempt >= 20) throw error;
        }
      }
    },
    findActiveRoom(code: string): { roomId: string; game: GameType } | undefined {
      const row = db
        .prepare('SELECT id, config FROM room WHERE code = ? AND ended_at IS NULL')
        .get(code) as { id: string; config: string } | undefined;
      if (!row) return undefined;
      const parsed = JSON.parse(row.config) as { game?: unknown };
      return { roomId: row.id, game: isGameType(parsed.game) ? parsed.game : 'zjh' };
    },
    countActiveRooms(hostId: string): number {
      const row = db
        .prepare('SELECT count(*) AS n FROM room WHERE host_id = ? AND ended_at IS NULL')
        .get(hostId) as { n: number };
      return row.n;
    },
    endRoom(id: string) {
      db.prepare('UPDATE room SET ended_at = ? WHERE id = ? AND ended_at IS NULL').run(
        Date.now(),
        id,
      );
    },
  };
}

export type Db = ReturnType<typeof openDatabase>;
