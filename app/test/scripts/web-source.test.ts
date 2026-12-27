import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The rules of web/ui/README.md that a reader of a diff would miss. Several
// people write screens at once, from the same components.

const WEB = join(dirname(fileURLToPath(import.meta.url)), '../../web')
const files = readdirSync(WEB, { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/'))
const read = (file: string) => readFileSync(join(WEB, file), 'utf8')
const code = files.filter((f) => /(?<!\.d)\.tsx?$/.test(f))
const styles = files.filter((f) => f.endsWith('.css'))
// Without its comments, which may name what the rule forbids.
const css = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\//g, '')
/** The lines that break a rule, each with its file. */
const breaking = (list: string[], rule: RegExp, text = read) =>
  list.flatMap((file) => text(file).split('\n').filter((line) => rule.test(line)).map((line) => `${file}: ${line.trim()}`))

it('finds the page', () => {
  expect(code).toContain('main.tsx')
  expect(styles).toContain('ui/tokens.css')
})

describe('the code of the page', () => {
  // Names, translations and replies come from files that other people wrote.
  it('never makes HTML out of text', () => {
    expect(breaking(code, /dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|document\.write/)).toEqual([])
  })

  it('takes each icon from a file of its own', () => {
    expect(breaking(code, /from 'lucide-react'|from 'lucide-react\/(?!icons\/)/)).toEqual([])
  })

  it('takes nothing of the app but the types of the API and the reducers', () => {
    expect(breaking(code, /from '(\.\.\/)+src\/(?!serve\/api-types\.js'|progress\/)/)).toEqual([])
  })

  it('has no emoji, which each system draws in its own way', () => {
    expect(breaking(code, /\p{Extended_Pictographic}/u)).toEqual([])
  })

  it('has its styles in files, which the components bring', () => {
    expect(breaking(code.filter((f) => !f.startsWith('ui/')), /className|style=|\.css'/)).toEqual([])
  })
})

describe('the styles', () => {
  it('are all in the design system', () => {
    expect(styles.filter((f) => !f.startsWith('ui/'))).toEqual([])
  })

  it('have their colours in the tokens only', () => {
    expect(breaking(styles.filter((f) => f !== 'ui/tokens.css'), /#[0-9a-f]{3,8}\b|\b(rgb|hsl|oklch)a?\(|:\s*(white|black)\b/i, css)).toEqual([])
  })

  // So the page can be turned round for a language that is written from the
  // right, without another look at each rule.
  it('know no left and no right, and no width and height', () => {
    expect(breaking(styles, /(^|[\s;{-])(left|right|top|bottom)\s*:|(margin|padding|border|inset)-(left|right|top|bottom)|text-align:\s*(left|right)|(^|[\s;{]|max-|min-)(width|height)\s*:/, css)).toEqual([])
  })

  it('use no token that does not exist', () => {
    const known = new Set([...read('ui/tokens.css').matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]))
    // Not tokens: the tone of a part (tone.ts), the indent each kind of choice
    // sets for field.css, and one that React Aria sets on a popover.
    for (const name of ['--tone', '--choice-indent', '--trigger-width']) known.add(name)
    // Set by a rule of the same file, for the rules below it.
    const used = styles.flatMap((file) => {
      const local = new Set([...css(file).matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]))
      return [...css(file).matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!).filter((name) => !local.has(name))
    })
    expect(used.filter((name) => !known.has(name))).toEqual([])
  })
})

describe('the colours', () => {
  const text = css('ui/tokens.css').replace(/\s+/g, ' ')
  /** What a rule sets, by name. */
  const block = (start: string) => {
    const at = text.indexOf(start)
    if (at < 0) throw new Error(`no ${start}`)
    const from = at + start.length
    return Object.fromEntries([...text.slice(from, text.indexOf('}', from)).matchAll(/([\w-]+): ([^;]+);/g)].map((m) => [m[1]!, m[2]!]))
  }
  const light = block(':root {')
  const chosen = block(":root[data-theme='dark'] {")
  const bySystem = block("@media (prefers-color-scheme: dark) { :root:not([data-theme='light'], [data-theme='dark']) {")
  const isColour = (value: string) => /#[0-9a-f]{3,8}\b/i.test(value)
  const palettes = [light, chosen]

  // CSS has no way to say one rule for "chosen" and for "as the system says",
  // so the dark values are written twice.
  it('are the same in the dark that is chosen and in the system’s', () => {
    expect(bySystem).toEqual(chosen)
  })

  it('all have a dark value', () => {
    expect(Object.keys(chosen).sort()).toEqual(['color-scheme', ...Object.keys(light).filter((name) => isColour(light[name]!))].sort())
  })

  const parts = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const luminance = (rgb: number[]) =>
    rgb.map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0)
  const contrast = (a: number[], b: number[]) => {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
    return (light + 0.05) / (dark + 0.05)
  }
  const mix = (over: number[], under: number[], share: number) => over.map((c, i) => c * share + under[i]! * (1 - share))
  const get = (name: string, theme: number) => {
    const value = palettes[theme]![name]
    if (value === undefined) throw new Error(`no token ${name}`)
    return parts(value)
  }

  it.each([['light', 0], ['dark', 1]] as const)('can be read in %s: 4.5 to 1 for text', (_, theme) => {
    const low: string[] = []
    const check = (text: string, ground: string, least = 4.5) => {
      const ratio = contrast(get(text, theme), get(ground, theme))
      if (ratio < least) low.push(`${text} on ${ground}: ${ratio.toFixed(2)}`)
    }
    for (const ground of ['--bg', '--panel', '--ground']) for (const text of ['--fg', '--muted', '--accent']) check(text, ground)
    check('--on-accent', '--accent')
    check('--on-danger', '--danger')
    check('--accent', '--accent-soft')
    // The edge of a field is all that says where it is.
    for (const ground of ['--bg', '--panel']) check('--field-rule', ground, 3)
    // A tag's words, on the same colour thinned over what it stands on.
    const share = (name: string) => Number(new RegExp(`${name}:\\s*(\\d+)%`).exec(css('ui/tokens.css'))![1]) / 100
    for (const tone of ['--success', '--accent', '--warn', '--danger', '--muted']) {
      for (const ground of ['--bg', '--panel']) {
        const words = mix(get(tone, theme), get('--fg', theme), share('--tone-in-words'))
        const ratio = contrast(words, mix(get(tone, theme), get(ground, theme), share('--tint')))
        if (ratio < 4.5) low.push(`${tone} as a tag on ${ground}: ${ratio.toFixed(2)}`)
      }
    }
    expect(low).toEqual([])
  })
})
