import { matchMaker, Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import express from 'express';
import { openDatabase } from './db/index';
import { registerRoutes, type Limits } from './http';
import { createGameRoom } from './room/game-room';
import { DEFAULT_TIMINGS, type Timings } from './room/table';

export interface AppOptions {
  port: number;
  databasePath: string;
  publicOrigin?: string;
  staticDir?: string;
  timings?: Partial<Timings>;
  limits?: Partial<Limits>;
  maxMessagesPerSecond?: number;
  patchRate?: number;
}

export async function startServer(options: AppOptions) {
  const db = openDatabase(options.databasePath);
  const limits = { guests: 20, lookups: 30, rooms: 10, activeRooms: 5, ...options.limits };
  const server = new Server({
    transport: new WebSocketTransport({ maxPayload: 4096 }),
    greet: false,
    express: (app) => {
      registerRoutes(app, { db, limits });
      if (options.staticDir) app.use(express.static(options.staticDir));
    },
  });
  // Colyseus answers every preflight and stamps CORS headers on every response before
  // Express runs, echoing the request origin by default.
  const { publicOrigin } = options;
  if (publicOrigin) {
    matchMaker.controller.getCorsHeaders = () => ({ 'Access-Control-Allow-Origin': publicOrigin });
  }
  // Rooms are created only through POST /api/rooms.
  matchMaker.controller.exposedMethods = ['joinById', 'reconnect'];
  server.define(
    'game',
    createGameRoom({
      db,
      timings: { ...DEFAULT_TIMINGS, ...options.timings },
      publicOrigin: options.publicOrigin,
      maxMessagesPerSecond: options.maxMessagesPerSecond ?? 20,
    }),
  );
  server.onShutdown(() => void db.raw.close());
  await server.listen(options.port);
  return { server, db };
}
