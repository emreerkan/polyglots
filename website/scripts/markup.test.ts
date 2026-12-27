import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

// Ad blockers hide elements by their markup, on every site. AdGuard's social
// list, one of uBlock Origin's, has ##button[data-share-toggle], and a GTE who
// had it could not see the button that sends a rules file: the page looked
// complete, and nothing said that anything was missing. The words on a button
// are not matched, only its class, id and data attributes.
const src = join(import.meta.dirname, '..', 'src');

test('no class, id or data attribute is named for sharing, which ad blockers hide', () => {
  const found = globSync('**/*.astro', { cwd: src }).flatMap((file) =>
    [...readFileSync(join(src, file), 'utf8').matchAll(/\b(?:class|id)="[^"]*\bshare[^"]*"|\bdata-[a-z-]*share[a-z-]*/g)].map((m) => `${file}: ${m[0]}`),
  );
  assert.deepEqual(found, []);
});
