import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// The home page shows one of three interfaces at a time, and the parts of each
// are spread over it. One that is missing leaves a hole for that reader only,
// which nobody who looks at the page as it opens would see.

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const page = readFileSync(join(src, 'pages/index.astro'), 'utf8')
const chooser = readFileSync(join(src, 'components/InterfaceSwitch.astro'), 'utf8')

const WAYS = ['web', 'terminal', 'cli']

test('every interface can be chosen, and the web interface is chosen first', () => {
  assert.deepEqual([...chooser.matchAll(/\{ id: '(\w+)'/g)].map((m) => m[1]), WAYS)
  assert.match(chooser, /checked=\{i === 0\}/)
})

test('every interface has its picture, its first steps, its links and its tour', () => {
  for (const way of WAYS) {
    for (const part of ['<div class="hero-shot"', '<p class="start-it"', '<p class="more"', '<section class="wrap band"']) {
      assert.ok(page.includes(`${part} data-way="${way}"`), `${way}: no ${part}`)
    }
  }
})

test('every interface is shown when it is chosen', () => {
  for (const way of WAYS) assert.ok(chooser.includes(`#way-${way}:checked`), way)
})

// Links from elsewhere point at the headings, and a heading that is hidden
// cannot be scrolled to.
test('an address with the heading of a tour chooses its interface', () => {
  for (const way of WAYS) {
    const tour = page.slice(page.indexOf(`<section class="wrap band" data-way="${way}"`))
    const heading = /<h2 id="([\w-]+)"/.exec(tour)![1]!
    assert.match(chooser, new RegExp(`'?${heading}'?: '${way}'`), heading)
  }
})
