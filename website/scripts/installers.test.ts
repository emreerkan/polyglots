import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { updateCommand } from '../../app/src/update/index.js';
// @ts-expect-error a plain script, with no types of its own
import { repin } from './update-node-pin.mjs';

// The installers run for real in CI (.github/installer-check.*). These are the
// promises a run does not show: that the two scripts agree, and that the pages
// and the app give the line that fetches them.
const root = join(import.meta.dirname, '..', '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const sh = read('website/public/install.sh');
const ps1 = read('website/public/install.ps1');

const SH = 'curl -fsSL https://ada.tools/polyglots/install.sh | sh';
const PS1 = 'powershell -ExecutionPolicy ByPass -c "irm https://ada.tools/polyglots/install.ps1 | iex"';

test('both installers download the same Node.js, one that polyglots accepts', () => {
  const version = /\nNODE_VERSION=([\d.]+)\n/.exec(sh)?.[1];
  assert.equal(/\$NodeVersion = '([\d.]+)'/.exec(ps1)?.[1], version);
  const { engines } = JSON.parse(read('app/package.json')) as { engines: { node: string } };
  assert.ok(Number(version?.split('.')[0]) >= Number(/\d+/.exec(engines.node)?.[0]), `Node.js ${version} is older than ${engines.node}`);
});

test('both installers mark their files with the same words', () => {
  const mark = /\nMARK='([^']+)'/.exec(sh)?.[1];
  assert.ok(mark);
  assert.equal(/\$Mark = '([^']+)'/.exec(ps1)?.[1], mark);
});

// Both are live before the release that has the web interface, and go on
// installing the version before it until then.
test('both installers open the web interface from the same version on, in the same way', () => {
  assert.match(sh, /"\$major" -gt 1 \] \|\| \{ \[ "\$major" -eq 1 \] && \[ "\$minor" -ge 16 \]/);
  assert.match(ps1, /\[int\]\$Matches\[1\] -gt 1\) -or \(\[int\]\$Matches\[1\] -eq 1 -and \[int\]\$Matches\[2\] -ge 16\)/);
  for (const script of [sh, ps1]) assert.ok(script.includes('serve --open --background'));
});

// What only a Windows would show, and there no message would name the reason:
// `*>` writes an error of 5.1 with four lines around it, a negative exit code
// is no `errorlevel 1`, and cmd takes a path with an & apart.
test('install.ps1 says why in the words of polyglots, and knows a crash', () => {
  const code = ps1.replace(/^\s*#.*$/gm, '');
  assert.doesNotMatch(code, /\*>/);
  assert.doesNotMatch(code, /if not errorlevel/);
  assert.doesNotMatch(code, /start "polyglots" "/);
});

// Windows PowerShell 5.1 reads a script without a byte order mark in the old
// code page, and iex on a downloaded one sees whatever charset was sent.
test('install.ps1 is ASCII', () => {
  assert.doesNotMatch(ps1, /[^\x00-\x7f]/);
});

test('a download of install.sh that is cut short runs nothing', () => {
  const last = sh.trimEnd().split('\n').at(-1);
  assert.equal(last, 'main "$@"');
  assert.equal(sh.split('\n').filter((l) => l.startsWith('main ')).length, 1);
});

// The downloads take a minute, and somebody can open polyglots meanwhile.
test('both installers look again for a running polyglots right before they replace it', () => {
  assert.match(sh, /\n  install_app\n(?:  #.*\n)*  stop_web\n  if running; then die "\$refused"; fi\n(?:  #.*\n)*  if [^\n]*swap node; fi\n  swap app\n/);
  assert.match(ps1, /\$version = Install-App \$node\n(?:\s*#.*\n)*\s*Assert-Closed\n\s*if [^\n]*Switch-Folder 'node' \}\n\s*Switch-Folder 'app'\n/);
});

test('install.sh finds a running polyglots in a home folder with any name', { skip: process.platform === 'win32' }, () => {
  const running = /\nrunning\(\) \{\n[^]*?\n\}\n/.exec(sh)?.[0];
  assert.ok(running);
  for (const home of ['/Users/zeynep', '/home/a$b', '/home/x (old) [1]+*?{2}|^', '/home/back\\slash.d']) {
    const pattern = execFileSync('sh', ['-c', `has() { :; }; pgrep() { printf %s "$2" >&3; }; ${running}\nrunning 3>&1`], { env: { PATH: process.env['PATH'], ROOT: home }, encoding: 'utf8' });
    assert.match(`node ${home}/app/lib/node_modules/polyglots/dist/cli.js serve`, new RegExp(pattern), home);
  }
});

test('the pages give the lines the scripts themselves name', () => {
  assert.ok(sh.includes(SH));
  assert.ok(ps1.includes(PS1));
  for (const path of ['docs/install.md', 'docs/getting-started.md', 'README.md', 'website/src/components/Install.astro', 'app/src/update/index.ts']) {
    const text = read(path);
    assert.ok(text.includes(SH), `${path} does not have ${SH}`);
    assert.ok(text.includes(PS1), `${path} does not have ${PS1}`);
  }
  assert.equal(updateCommand('/nowhere/node_modules/polyglots'), 'npm install -g polyglots');
});

test('the page an installer sends people to has the section it names', () => {
  for (const script of [sh, ps1]) assert.ok(script.includes('https://ada.tools/polyglots/docs/install/#with-npm'));
  assert.match(read('docs/install.md'), /^## With npm$/m);
});

test('moving the Node.js version changes every hash, and refuses a missing one', () => {
  const names = [
    ...['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'linux-x64-musl'].map((t) => `node-v99.1.2-${t}.tar.gz`),
    ...['win-arm64', 'win-x64'].map((t) => `node-v99.1.2-${t}.zip`),
  ];
  const sums = names.map((name, i) => `${String(i).repeat(64)}  ${name}`).join('\n');
  const next = repin({ sh, ps1 }, '99.1.2', sums) as { sh: string; ps1: string };
  names.forEach((_name, i) => assert.ok((next.sh + next.ps1).includes(String(i).repeat(64)), `hash ${i} is not in either`));
  assert.ok(next.sh.includes('\nNODE_VERSION=99.1.2\n') && next.ps1.includes("$NodeVersion = '99.1.2'"));
  assert.throws(() => repin({ sh, ps1 }, '99.1.2', sums.replace('linux-x64-musl', 'x')), /linux-x64-musl/);
});
