import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { startServer } from './app';

const port = Number(process.env.PORT ?? 8124);
const rawUrl = process.argv.slice(2).find((arg) => arg !== '--') ?? process.env.NGROK_URL;
const publicOrigin = rawUrl
  ? new URL(rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`).origin
  : `https://${randomBytes(4).toString('hex')}.ngrok-free.dev`;

const { server } = await startServer({
  port,
  databasePath: process.env.DATABASE_PATH ?? 'game.db',
  publicOrigin,
  staticDir: '../client/build/web-mobile',
});

console.log(`本地预览：http://localhost:${port}`);
console.log(`启动穿透：ngrok http ${port} --url ${publicOrigin}`);
console.log('按 Ctrl+C 停止服务和 ngrok');

const ngrok = spawn('ngrok', ['http', String(port), '--url', publicOrigin], {
  stdio: 'inherit',
});

let stopping = false;
const shutdown = async (code = 0) => {
  if (stopping) return;
  stopping = true;
  if (ngrok.exitCode === null && !ngrok.killed) ngrok.kill('SIGTERM');
  await server.gracefullyShutdown(false).catch(() => {});
  process.exit(code);
};

ngrok.on('error', (error) => {
  console.error('启动 ngrok 失败，请确认已安装 ngrok 并完成登录配置：', error.message);
  void shutdown(1);
});

ngrok.on('exit', (code) => {
  if (!stopping) void shutdown(code ?? 0);
});

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));
