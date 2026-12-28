import { createHash } from 'node:crypto'
import { WEB_PALETTE, type WebSurface } from '../ui/web-palette.js'
import { CLIENT_JS } from './client-bundle.js'
import { BUILT_IN_LANGUAGES, ENGLISH, phrase, type StatsLanguage } from './i18n.js'
import { esc } from './page/html.js'
import type { BootData, Range, StatsPayload } from './page/model.js'
import { RULES } from './page/styles.js'
import { renderRoot } from './page/views.js'

// The page around the views: head, style, the inline client and the data it
// starts from. Shared by the server and the standalone copy, which differ only
// in mode and in how many ranges they carry.
//
// Nothing loads from outside. The style and the script are inline and pinned
// by hash in a content security policy, sent as a header by the server and
// repeated in a meta tag so the mailed copy has the same fence: an attachment
// that someone edits cannot be turned into a page that phones home.

const HEAT: Record<'light' | 'dark', string[]> = {
  light: ['#ebeff3', '#b6d7ea', '#6fb0d6', '#2c7fb8', '#0b4f80'],
  dark: ['#21262d', '#0e4a6e', '#1769a0', '#3b92d1', '#79c0ff'],
}

function vars(t: WebSurface, heat: string[]): string {
  const series = t.series.map((c, i) => `--s${i}:${c}`).join(';')
  return (
    `--bg:${t.bg};--fg:${t.fg};--panel:${t.panel};--rule:${t.rule};--muted:${t.muted};` +
    `--accent:${t.tokens.accent};--warn:${t.tokens.warn};--error:${t.tokens.error};--success:${t.tokens.success};` +
    `${series};${heat.map((c, i) => `--h${i}:${c}`).join(';')}`
  )
}

const LIGHT = vars(WEB_PALETTE.light, HEAT.light)
const DARK = vars(WEB_PALETTE.dark, HEAT.dark)

export const STYLE =
  `:root{${LIGHT};color-scheme:light}` +
  `@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${DARK};color-scheme:dark}}` +
  `:root[data-theme="dark"]{${DARK};color-scheme:dark}` +
  RULES

export interface DocumentOptions {
  mode: 'server' | 'static'
  range: Range
  // The server's copy carries the range it painted; the standalone copy
  // carries all four, so its range buttons work with no server behind them.
  payloads: Partial<Record<Range, StatsPayload>>
  lang: StatsLanguage
  languages?: readonly StatsLanguage[]
}

export interface RenderedDocument {
  html: string
  // The policy the server also sends as a header.
  csp: string
}

const hash = (text: string) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`

// A script element ends at the first "</script" whatever the JavaScript
// around it means, so the inlined bundle and the JSON both have "<" escaped.
// In the bundle "<\/" is the same string to the parser; in the JSON "<"
// is the same character.
const inlineScript = (code: string) => code.replace(/<\/(script)/gi, '<\\/$1')
const inlineJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c')

export function renderDocument(opts: DocumentOptions): RenderedDocument {
  const languages = opts.languages ?? [ENGLISH, ...BUILT_IN_LANGUAGES]
  const payload = opts.payloads[opts.range]
  if (!payload) throw new Error(`renderDocument: no payload for range ${opts.range}`)
  const script = inlineScript(CLIENT_JS)
  const data: BootData = { mode: opts.mode, range: opts.range, lang: opts.lang.tag, payloads: opts.payloads }
  const csp = [
    "default-src 'none'",
    `script-src ${hash(script)}`,
    `style-src ${hash(STYLE)}`,
    // The share card goes SVG to <img> to canvas through a data: address.
    'img-src data:',
    ...(opts.mode === 'server' ? ["connect-src 'self'"] : []),
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
  const html =
    `<!doctype html>\n<html lang="${esc(opts.lang.tag)}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta http-equiv="Content-Security-Policy" content="${csp}">` +
    `<meta name="referrer" content="no-referrer">` +
    `<title>polyglots · ${esc(phrase('title', opts.lang))}</title>` +
    `<style>${STYLE}</style></head><body>` +
    `<div id="root">${renderRoot({ payload, lang: opts.lang, languages })}</div>` +
    `<div id="tip" role="tooltip" hidden></div>` +
    `<script type="application/json" id="stats-data">${inlineJson(data)}</script>` +
    `<script>${script}</script></body></html>`
  return { html, csp }
}
