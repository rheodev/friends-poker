import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import './sync-shared.mjs';

const creator =
  process.env.COCOS_CREATOR ?? '/Applications/CocosCreator.app/Contents/MacOS/CocosCreator';
const project = fileURLToPath(new URL('../client', import.meta.url));
const options =
  'platform=web-mobile;debug=false;name=炸金花;startScene=08c29471-95d9-4721-a737-a3dd9f38d94e';
const { status, stdout, error } = spawnSync(
  creator,
  ['--project', project, '--build', options],
  { encoding: 'utf8', maxBuffer: 1 << 26 },
);
// The Cocos command line reports a successful build with exit code 36.
if (status !== 36) {
  console.error(error ?? stdout.split('\n').slice(-40).join('\n'));
  process.exit(1);
}
console.log(`built ${project}/build/web-mobile`);
