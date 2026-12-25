// Builds the web client and collects everything the server needs into release/friends-poker-deploy.
import { execFileSync } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const target = `${root}release/friends-poker-deploy`;

execFileSync(process.execPath, [`${root}scripts/build-client.mjs`], { stdio: 'inherit' });

rmSync(target, { recursive: true, force: true });
const entries = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.json',
  'packages/core/package.json',
  'packages/core/src',
  'server/package.json',
  'server/src',
  'client/build/web-mobile',
  'deploy/.env.example',
  'deploy/Caddyfile',
  'deploy/Dockerfile',
  'deploy/Dockerfile.dockerignore',
  'deploy/README.md',
  'deploy/backup.sh',
  'deploy/docker-compose.yml',
];
for (const entry of entries) {
  cpSync(`${root}${entry}`, `${target}/${entry}`, { recursive: true });
}
console.log(target);
