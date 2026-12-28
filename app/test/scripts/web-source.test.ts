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
// Without their comments, which may name what a rule forbids.
const css = (file: string) => withoutBlocks(read(file))
function withoutBlocks(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '')
}
/** A line of code has its comment after two slashes, which an address has too, after its protocol or, without one, after the quote. */
const codeOnly = (text: string) => withoutBlocks(text).replace(/(?<![:"'`])\/\/.*$/gm, '')

const isUi = (file: string) => file.startsWith('ui/')
// A document in a frame has no components around it, and brings its own
// styles, by the same rules.
const isEmbedded = (file: string) => file.startsWith('embed/')
// The two that existed before the page keep their code where it is, each its
// own. Nothing else is opened for them: CLAUDE.md says what they owe for it.
const CODE_OF_EMBEDDED: Record<string, string> = { 'embed/stats/': 'stats/page/', 'embed/glossary/': 'glossary/editor/page/' }

// What Intl.NumberFormat calls a style.
const STYLE = /\bstyle\s*(=|:(?!\s*['"](decimal|percent|currency|unit|long|short|narrow)['"]))/.source
// A colour by its number: a string that is nothing else, or the value of a
// line, a function or a declaration. "See #110" is an issue, and href="#add" a
// place in the page.
const HEX = /#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b/.source
const HEX_IN_CODE = new RegExp(
  `(?<!\\bhref\\s*[=:]\\s*\\{?\\s*)['"\`]${HEX}['"\`]|\\b(solid|dashed|dotted|double)\\s+${HEX}|[\\w-]\\(\\s*${HEX}|\\b(color|background|border|fill|stroke|shadow)[\\w-]*\\s*:[^;'"\`\\n]*${HEX}`,
  'i',
)

// Every name that CSS has for a colour, but not the two that are none:
// transparent and currentColor.
const COLOUR_NAMES = `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue
  chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki
  darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise
  darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod
  gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral
  lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey
  lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen
  mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive
  olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple
  rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow
  springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen`.split(/\s+/)
const COLOUR = new RegExp(`#[0-9a-f]{3,8}\\b|\\b(rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\\(|(?<![\\w-])(${COLOUR_NAMES.join('|')})(?![\\w-])`, 'i')

// The styles that are written in code: a value that the component is given, for
// which no class can exist. Nothing else, and a new line here is a decision.
const STYLES_THAT_ARE_DATA: Record<string, string[]> = {
  'ui/Embedded.tsx': ['style={{ blockSize: isFilling ? undefined : `${height ?? 0}px` }}'],
  'ui/ProgressBar.tsx': ['style={{ inlineSize: `${percentage}%` }}'],
}

const matches = (text: string, rule: RegExp) => [...text.matchAll(new RegExp(rule, `${rule.flags.replace('g', '')}g`))].map((m) => m[0].replace(/\s+/g, ' ').trim())

/** What a file of code has that it may not have, by the name of the rule. */
const CODE_RULES: Record<string, (text: string, file: string) => string[]> = {
  // Names, translations and replies come from files that other people wrote.
  'makes no HTML out of text': (text) =>
    matches(codeOnly(text), /dangerouslySetInnerHTML|\b(inner|outer)HTML\b|insertAdjacentHTML|document\.write|srcdoc|DOMParser|createContextualFragment|\b(set|parse)HTML\w*/i),
  'takes each icon from a file of its own': (text) => matches(codeOnly(text), /['"]lucide-react(?!\/icons\/[\w-]+['"])[^'"]*['"]/),
  'takes nothing of the app but the types of the API, the reducers, the names of the findings and what a report holds': (text, file) => {
    const own = Object.entries(CODE_OF_EMBEDDED).find(([folder]) => file.startsWith(folder))?.[1]
    return matches(codeOnly(text), new RegExp(`['"](\\.\\./)+src/(?!serve/api-types\\.js['"]|rules/names\\.js['"]|report/words\\.js['"]|progress/${own === undefined ? '' : `|${own}`})[^'"]*['"]`))
  },
  'has no emoji, which each system draws in its own way': (text) =>
    // Not the signs of text among them, © ® ™ and the arrows, unless a sign
    // after one asks for the picture.
    matches(text, /(?![©®™ℹ‼⁉\u2190-\u21ff](?!\ufe0f))\p{Extended_Pictographic}/u),
  'has its styles in files, which only the components bring': (text, file) =>
    isUi(file) || isEmbedded(file) ? [] : matches(codeOnly(text), new RegExp(`\\bclassName\\b|${STYLE}|['"][^'"]*\\.css['"]|<svg\\b|<style\\b`)),
  'writes no style in code but for a value that is data': (text, file) => {
    const allowed = (STYLES_THAT_ARE_DATA[file] ?? []).reduce((rest, one) => rest.replace(one, ''), codeOnly(text))
    return matches(allowed, new RegExp(`${STYLE}.*|\\.style\\b.*|\\bcssText\\b`))
  },
  'has no colour of its own': (text) => [
    ...matches(codeOnly(text), HEX_IN_CODE),
    ...matches(codeOnly(text), /['"`][^'"`\n]*\b(rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\([^'"`\n]*['"`]/i),
    // A drawing takes the colour of the words around it.
    ...matches(codeOnly(text), /\b(fill|stroke|stopColor|floodColor)=(?!["'](none|currentColor)["'])\S+/),
  ],
  'leads out of polyglots by ExternalLink': (text, file) => (isUi(file) ? [] : matches(codeOnly(text), /<a\b[^>]*?\bhref=\{?\s*["'`](https?:)?\/\/[^\s>]*/)),
}

/** Each declaration of a style sheet: "color: red". */
const declarations = (text: string) =>
  [...withoutBlocks(text).matchAll(/([\w-]+)\s*:\s*([^;{}]+)(?=[;}])/g)].map(([, name, value]) => ({ name: name!, value: value!.replace(/\s+/g, ' ').trim() }))
/** How many values stand side by side. What is in brackets is one. */
const valuesIn = (value: string) => {
  let flat = value
  while (/\([^()]*\)/.test(flat)) flat = flat.replace(/\([^()]*\)/g, '_')
  return flat.split('/')[0]!.trim().split(/\s+/).length
}

const STYLE_RULES: Record<string, (text: string, file: string) => string[]> = {
  'has its colours in the tokens only': (text, file) =>
    file === 'ui/tokens.css' ? [] : declarations(text).filter(({ value }) => COLOUR.test(value.replace(/'[^']*'|"[^"]*"/g, ''))).map(({ name, value }) => `${name}: ${value}`),
  // So the page can be turned round for a language that is written from the
  // right, without another look at each rule.
  'knows no left and no right, and no width and height': (text) =>
    declarations(text)
      .filter(
        ({ name, value }) =>
          !name.startsWith('--') &&
          (/(^|-)(left|right|top|bottom|width|height)(-|$)/.test(name.replace(/^border-width$|^outline-width$|^stroke-width$|^line-height$/, '')) ||
            /(?<![\w-])(left|right)(?![\w-])/.test(value) ||
            // From the top, clockwise: the second is the right and the fourth the left.
            (/^(margin|padding|inset|border-(width|style|color|radius)|scroll-(margin|padding))$/.test(name) && valuesIn(value) === 4)),
      )
      .map(({ name, value }) => `${name}: ${value}`),
}

const broken = (rules: Record<string, (text: string, file: string) => string[]>, name: string, list: string[]) =>
  list.flatMap((file) => rules[name]!(read(file), file).map((found) => `${file}: ${found}`))

it('finds the page', () => {
  expect(code).toContain('main.tsx')
  expect(styles).toContain('ui/tokens.css')
})

describe('the code of the page', () => {
  it.each(Object.keys(CODE_RULES))('%s', (name) => {
    expect(broken(CODE_RULES, name, code)).toEqual([])
  })
})

// The rules themselves. A reviewer planted most of these in the page, and the
// test of that time stayed green.
describe('the rules for code find', () => {
  const SCREEN = 'screens/home/index.tsx'
  const PART = 'ui/Tag.tsx'
  it.each([
    [SCREEN, `import '../../ui/tokens.css'`],
    ['embed/stats/main.ts', `node.innerHTML = text`],
    ['embed/stats/main.ts', `node.style.color = tone`],
    [SCREEN, `import "../../ui/tokens.css"`],
    [SCREEN, `<div className="x">`],
    [SCREEN, `<div style={{ color: 'red' }}>`],
    [SCREEN, `<div {...{ style: look }}>`],
    [SCREEN, `<svg viewBox="0 0 1 1">`],
    [PART, `<div style={{ marginLeft: 4 }}>`],
    [PART, `<div style={{ color: 'red' }}>`],
    [PART, `<div style={look}>`],
    [PART, `<div style={{ inlineSize: \`\${percentage}%\` }}>`],
    ['ui/ProgressBar.tsx', `<div style={{ inlineSize: '12px' }}>`],
    [PART, `node.style.width = '4px'`],
    [PART, `<svg fill="#ff0000">`],
    [PART, `<path stroke="red" />`],
    [PART, `const tone = 'rgb(1 2 3)'`],
    [PART, `import { House } from "lucide-react"`],
    [SCREEN, `import House from 'lucide-react/dist/house'`],
    [SCREEN, `import { join } from "../../../src/paths.js"`],
    [SCREEN, `await import('../../../src/paths.js')`],
    [SCREEN, `<iframe srcDoc={reply} />`],
    [SCREEN, `new DOMParser()`],
    [SCREEN, `node.insertAdjacentHTML('beforeend', text)`],
    [SCREEN, `node.outerHTML = text`],
    [SCREEN, `document.write(text)`],
    [SCREEN, `range.createContextualFragment(text)`],
    [SCREEN, `node.setHTMLUnsafe(text)`],
    [SCREEN, `<a href="https://wordpress.org">`],
    [SCREEN, `<a\n  className={x}\n  href={'https://wordpress.org'}>`],
    [SCREEN, `<p>${String.fromCodePoint(0x1f600)}</p>`],
    // A sign of text that is told to be a picture.
    [SCREEN, `<p>\u2122\ufe0f</p>`],
    [SCREEN, `<a href="//wordpress.org/support/">`],
    [PART, `const tone = '#add'`],
    [PART, `const line = '1px solid #1c1b19'`],
    [PART, `const ground = 'linear-gradient(#fff, var(--bg))'`],
    [PART, `const look = 'color: #fff'`],
    [PART, `const look = { style: 'color: red' }`],
    // The one code that a document in a frame may take is its own.
    ['embed/stats/main.ts', `import { esc } from '../../../src/glossary/editor/page/render.js'`],
    ['embed/stats/main.ts', `import { runStats } from '../../../src/stats/query.js'`],
    ['embed/sample/main.ts', `import { mount } from '../../../src/stats/page/client.js'`],
    [SCREEN, `import { mount } from '../../../src/stats/page/client.js'`],
  ])('in %s: %s', (file, line) => {
    expect(Object.values(CODE_RULES).flatMap((rule) => rule(line, file))).not.toEqual([])
  })

  it.each([
    ['ui/ProgressBar.tsx', '<div style={{ inlineSize: `${percentage}%` }} />'],
    [PART, `<path fill="none" stroke="currentColor" />`],
    [SCREEN, `// "from 'lucide-react'" is what #110 calls a style= of its own`],
    [SCREEN, `<a href="/settings">`],
    [SCREEN, `import type { RunInfo } from "../../../src/serve/api-types.js"`],
    [SCREEN, `import House from "lucide-react/icons/house"`],
    // What Home, Statistics, Settings and About write.
    ...[SCREEN, PART].flatMap((file) => [
      [file, `new Intl.NumberFormat('en', { style: 'percent' })`],
      [file, `const words = '\u00a9 2026, WordPress\u2122, English \u2194 Turkish'`],
      [file, `const words = 'See #110'`],
      [file, `const words = "Issue #1234"`],
    ]),
    [SCREEN, `<a href="#add">`],
    ['embed/stats/main.ts', `import { mount } from '../../../src/stats/page/client.js'`],
    ['embed/glossary/main.ts', `import { mountEditor } from "../../../src/glossary/editor/page/editor.js"`],
  ])('nothing in %s: %s', (file, line) => {
    expect(Object.values(CODE_RULES).flatMap((rule) => rule(line, file))).toEqual([])
  })
})

describe('the styles', () => {
  it('are all in the design system, or of a document in a frame', () => {
    expect(styles.filter((f) => !isUi(f) && !isEmbedded(f))).toEqual([])
  })

  it.each(Object.keys(STYLE_RULES))('of each file: %s', (name) => {
    expect(broken(STYLE_RULES, name, styles)).toEqual([])
  })

  it.each([
    'color: red', 'background: WHITE', 'border: 1px solid black', 'color: gray', 'color: #fff', 'background: linear-gradient(red, #00f)',
    'background: linear-gradient(to inline-end, rebeccapurple, var(--bg))', 'color: hwb(1 2% 3%)', 'color: color(display-p3 1 0 0)',
    'float: left', 'text-align: right', 'margin-left: 1rem', 'left: 0', 'border-top-left-radius: 4px', 'width: 4rem', 'max-height: 4rem',
    'margin: 0 1rem 0 0', 'padding: 1px 2px 3px calc(1px + 2px)', 'inset: 0 auto auto 0', 'border-radius: 4px 0 0 4px', 'scroll-margin: 0 0 0 1rem',
  ])('may not have %s', (line) => {
    // The last one of a rule needs no semicolon.
    for (const text of [`.x { ${line}; }`, `.x { ${line} }`]) expect(Object.values(STYLE_RULES).flatMap((rule) => rule(text, 'ui/X.css'))).not.toEqual([])
  })

  it.each([
    '.ui-red:hover { color: var(--red); }', '.x { border-color: transparent; color: currentColor; }', '.x { margin: 0 1rem; padding: 1px 2px 3px; }',
    '.x { border: 1px solid color-mix(in srgb, var(--tone) 35%, transparent); }', '@media (max-width: 40rem) { .x { inline-size: 1rem; } }',
    ".x { font-family: 'Black Red', serif; border-width: 1px; line-height: 1.5; }",
  ])('may have %s', (text) => {
    expect(Object.values(STYLE_RULES).flatMap((rule) => rule(text, 'ui/X.css'))).toEqual([])
  })

  /** The rules of a sheet, and those that count where less motion is asked for. */
  const rulesOf = (file: string) => {
    const text = css(file)
    const reduced: string[] = []
    // A block of a media query, with the rules in it.
    const rest = text.replace(/@media \(prefers-reduced-motion: reduce\) \{((?:[^{}]*\{[^{}]*\})*)\s*\}/g, (_, inside: string) => (reduced.push(inside), ''))
    const read = (part: string) => [...part.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) => selectors!.split(',').map((one) => ({ selector: one.trim(), body: body! })))
    return { always: read(rest), reduced: read(reduced.join('\n')) }
  }

  it.each([['ui/Button.css', 'ui-pulse'], ['ui/ProgressBar.css', 'ui-sheen'], ['ui/ProgressBar.css', 'ui-pass']])('switch off what moves where less motion is asked for: %s, %s', (file, name) => {
    const { always, reduced } = rulesOf(file)
    const moving = always.filter(({ body }) => new RegExp(`animation:[^;]*\\b${name}\\b`).test(body)).map(({ selector }) => selector)
    expect(moving).not.toEqual([])
    expect(moving.filter((selector) => !reduced.some((rule) => rule.selector === selector && /\b(animation|content): none/.test(rule.body)))).toEqual([])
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
