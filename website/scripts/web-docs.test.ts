import { strict as assert } from 'node:assert'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// The guide to the web interface is read by people who look for its words on
// the screen. The screens belong to several people and their labels change, and
// nothing else would say that the guide still has the old one.

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const guide = readFileSync(join(root, 'docs/web.md'), 'utf8')

const web = join(root, 'app/web')
const words = readdirSync(web, { recursive: true, encoding: 'utf8' })
  .filter((path) => path.endsWith('strings.ts'))
  .map((path) => readFileSync(join(web, path), 'utf8'))
  .join('\n')
// The table of the glossary is the page of `polyglots glossary edit` in a frame,
// which has its words among its markup.
const editorDir = join(root, 'app/src/glossary/editor/page')
const editor = readdirSync(editorDir).filter((name) => name.endsWith('.ts')).map((name) => readFileSync(join(editorDir, name), 'utf8')).join('\n')
// The page writes a typographic apostrophe in some places, and the guide does not.
const plain = (text: string) => text.replaceAll('’', "'")

/** Not on a screen: emphasis, not a label. */
const EMPHASIS = [
  'After polyglots was started again', 'When the tab opened in another browser', 'You can close the window during a run.',
  // The button has the name of the program after it.
  'Install',
  'If a save is refused', 'If the glossary has changed since you opened it', 'The letters of the sidebar',
  // The languages of the statistics, which the page makes from their codes.
  'EN', 'HI', 'TR',
]

test('every label that the guide quotes is on a screen', () => {
  const labels = [...guide.matchAll(/\*\*([^*]+)\*\*/g)].map(([, text]) => text!.replace(/\s+/g, ' ').replace(/\.$/, ''))
  assert.ok(labels.length > 40, 'the guide quotes hardly any label, so this test reads it wrongly')
  const missing = labels
    .filter((label) => !EMPHASIS.some((one) => one.replace(/\.$/, '') === label))
    // "Settings › AI" is two labels.
    .flatMap((label) => label.split(' › '))
    .filter((label) => {
      const text = plain(label).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return !new RegExp(`['"\`]${text}['"\`]`).test(plain(words)) && !new RegExp(`['"\`>]${text}['"\`<]`).test(plain(editor))
    })
  assert.deepEqual(missing, [])
})

test('the guide says that it is for one person, and every picture in it exists and has a text', () => {
  assert.ok(guide.includes("## One person's computer"))
  const pictures = [...guide.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)]
  assert.ok(pictures.length > 0)
  for (const [, text, path] of pictures) {
    assert.ok(text!.length > 20, `${path} has no text`)
    assert.ok(existsSync(join(root, 'docs', path!)), `${path} is not there`)
  }
})
