// Copies packages/core into the Cocos project, which cannot resolve workspace packages.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = `${root}packages/core/src`;
const target = `${root}client/assets/scripts/shared`;

mkdirSync(target, { recursive: true });
const files = readdirSync(source).filter((name) => name.endsWith('.ts'));
// .meta files are kept so that Cocos asset ids stay stable.
for (const name of readdirSync(target)) {
  if (name.endsWith('.ts') && !files.includes(name)) {
    rmSync(`${target}/${name}`);
    rmSync(`${target}/${name}.meta`, { force: true });
  }
}
for (const name of files) {
  writeFileSync(
    `${target}/${name}`,
    `// Generated from packages/core by scripts/sync-shared.mjs. Do not edit.\n${readFileSync(`${source}/${name}`, 'utf8')}`,
  );
}
cpSync(
  `${root}server/node_modules/@colyseus/sdk/dist/colyseus.js`,
  `${root}client/assets/scripts/lib/colyseus.js`,
);
