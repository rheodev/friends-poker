import { startServer } from './app';

const port = Number(process.env.PORT ?? 2567);
await startServer({
  port,
  databasePath: process.env.DATABASE_PATH ?? 'game.db',
  publicOrigin: process.env.PUBLIC_ORIGIN,
});
console.log(`listening on ${port}`);
