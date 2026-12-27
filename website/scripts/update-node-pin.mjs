#!/usr/bin/env node
// Moves the Node.js that public/install.sh and public/install.ps1 download to
// the newest release of its major version, with the SHA-256 of each archive
// from nodejs.org's SHASUMS256.txt.
//
//   npm run update-node-pin          the newest of the same major
//   npm run update-node-pin -- 26    move to another one
//
// The scripts carry the hashes, rather than reading SHASUMS256.txt when they
// run: that file comes from the same place as the archive, so a server that
// swapped one would swap both. Run on purpose, and the diff committed, like
// the app's update-wp-cli.
import { readFileSync, writeFileSync } from 'node:fs';

const DIST = 'https://nodejs.org/dist';
const HEADERS = { 'User-Agent': 'polyglots update-node-pin (+https://github.com/emreerkan/polyglots)' };
const file = (name) => new URL(`../public/${name}`, import.meta.url);

/** Replaces the one match of `pattern`, or fails: a script that no longer has the line must not be left half moved. */
export function replaceOne(text, pattern, value) {
  const found = [...text.matchAll(new RegExp(pattern, 'g'))];
  if (found.length !== 1) throw new Error(`${pattern} matches ${found.length} times`);
  return text.replace(pattern, (_all, before) => before + value);
}

/** Both scripts at `version`, given its SHASUMS256.txt. */
export function repin({ sh, ps1 }, version, sums) {
  const hash = (name) => {
    const line = sums.split('\n').find((l) => l.endsWith(`  ${name}`));
    if (!/^[0-9a-f]{64} /.test(line ?? '')) throw new Error(`SHASUMS256.txt has no ${name}`);
    return line.slice(0, 64);
  };
  for (const target of ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'linux-x64-musl']) {
    sh = replaceOne(sh, new RegExp(`(    ${target}\\) echo )[0-9a-f]{64}`), hash(`node-v${version}-${target}.tar.gz`));
  }
  for (const target of ['win-arm64', 'win-x64']) {
    ps1 = replaceOne(ps1, new RegExp(`('${target}' *= ')[0-9a-f]{64}`), hash(`node-v${version}-${target}.zip`));
  }
  return { sh: replaceOne(sh, /(\nNODE_VERSION=)[0-9.]+/, version), ps1: replaceOne(ps1, /(\$NodeVersion = ')[0-9.]+/, version) };
}

async function get(url) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`GET ${url} answered ${res.status}`);
  return res;
}

if (import.meta.main) {
  const scripts = { sh: readFileSync(file('install.sh'), 'utf8'), ps1: readFileSync(file('install.ps1'), 'utf8') };
  const major = process.argv[2] ?? /\nNODE_VERSION=(\d+)/.exec(scripts.sh)[1];
  const releases = await (await get(`${DIST}/index.json`)).json();
  const newest = releases.find((r) => r.version.startsWith(`v${major}.`));
  if (!newest) throw new Error(`nodejs.org has no Node.js ${major}`);
  const version = newest.version.slice(1);
  const next = repin(scripts, version, await (await get(`${DIST}/v${version}/SHASUMS256.txt`)).text());
  writeFileSync(file('install.sh'), next.sh);
  writeFileSync(file('install.ps1'), next.ps1);
  console.log(next.sh === scripts.sh && next.ps1 === scripts.ps1 ? `Node.js ${version}: unchanged` : `Node.js ${version}: written. Try both installers before you commit.`);
}
