import { networkInterfaces } from 'node:os';
import express from 'express';
import { startServer } from './app';

// The web client maps preview port 8123 to the game server on 2567.
await startServer({
  port: 2567,
  databasePath: process.env.DATABASE_PATH ?? 'game.db',
  publicOrigin: process.env.PUBLIC_ORIGIN,
});
const app = express();
app.use(express.static('../client/build/web-mobile'));
app.listen(8123, '0.0.0.0', (error) => {
  if (error) throw error;
  console.log('电脑预览：http://localhost:8123');
  for (const address of Object.values(networkInterfaces()).flat()) {
    if (address?.family === 'IPv4' && !address.internal) {
      console.log(`局域网预览：http://${address.address}:8123`);
    }
  }
  console.log('按 Ctrl+C 停止预览');
});
