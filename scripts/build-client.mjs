import { execFileSync, spawnSync } from 'node:child_process';
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import './sync-shared.mjs';

const creator =
  process.env.COCOS_CREATOR ?? '/Applications/CocosCreator.app/Contents/MacOS/CocosCreator';
const project = fileURLToPath(new URL('../client', import.meta.url));
const options =
  'platform=web-mobile;debug=false;name=好友牌局;md5Cache=true;startScene=08c29471-95d9-4721-a737-a3dd9f38d94e';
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

// These files import each other one level at a time; preloading fetches them side by side.
const out = `${project}/build/web-mobile`;
const find = (pattern) => {
  const files = globSync(pattern, { cwd: out });
  if (files.length !== 1) throw new Error(`expected one ${pattern}, found ${files.length}`);
  return files[0];
};
const preload = (as, ...patterns) =>
  patterns.map((pattern) => `<link rel="preload" as=${as} href="${find(pattern)}">`);
const links = [
  ...preload(
    '"script"',
    'index.*.js',
    'application.*.js',
    'cocos-js/cc.*.js',
    'src/chunks/bundle.*.js',
  ),
  // The engine requests these in CORS mode; a preload in another mode would download twice.
  ...preload(
    '"script" crossorigin',
    'src/assets/scripts/lib/colyseus.*.js',
    'assets/internal/index.*.js',
    'assets/main/index.*.js',
  ),
  ...preload('"fetch" crossorigin', 'src/settings.*.json'),
];
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const [day, month, year] = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Shanghai', year: '2-digit', month: '2-digit', day: '2-digit',
}).format(new Date()).split('/');
const commit = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], {
  cwd: project, encoding: 'utf8',
}).trim();
const page = `${out}/index.html`;
writeFileSync(
  page,
  readFileSync(page, 'utf8')
    .replace('</head>', `  ${links.join('\n  ')}\n</head>`)
    .replace('</body>', () => `  <small id="build-version">v${version} · ${year}${month}${day} · ${commit}</small>\n</body>`),
);
console.log(`built ${project}/build/web-mobile`);
