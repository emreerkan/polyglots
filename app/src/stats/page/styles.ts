import { WEB_PALETTE } from '../../ui/web-palette.js'

// How the views look, without the colours of the page around them: those are
// variables that whoever shows the views sets. The page of `polyglots stats`
// has its own (../document.ts), and in the web interface they are the tokens
// of that page, which have the same names.

// Series classes: k strokes a donut segment, f fills a swatch, from one list.
const SERIES = Array.from({ length: 8 }, (_, i) => `.k${i}{stroke:var(--s${i})}.f${i}{fill:var(--s${i})}`).join('')

export const RULES =
  `*{box-sizing:border-box}` +
  `body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 ui-sans-serif,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}` +
  `#root{max-width:66rem;margin:0 auto;padding:1.25rem 1rem 3rem}` +
  `a{color:var(--accent)}` +
  `button{font:inherit;color:inherit}` +
  `:focus-visible{outline:2px solid var(--accent);outline-offset:2px}` +
  `.top{display:flex;flex-wrap:wrap;gap:.75rem 1.5rem;align-items:center;justify-content:space-between}` +
  `.brand{display:flex;flex-direction:column}` +
  `.product{color:var(--accent);font-weight:600;font-size:.85rem;letter-spacing:.02em}` +
  `h1{font-size:1.45rem;margin:0;line-height:1.2}` +
  `.controls{display:flex;flex-wrap:wrap;gap:.5rem}` +
  `.seg{display:flex;border:1px solid var(--rule);border-radius:8px;overflow:hidden;background:var(--panel)}` +
  `.seg a,.seg button{padding:.3rem .7rem;font-size:.8rem;color:var(--muted);text-decoration:none;border:0;border-right:1px solid var(--rule);background:none;cursor:pointer}` +
  `.seg>:last-child{border-right:0}` +
  `.seg [aria-current="true"],.seg [aria-pressed="true"]{background:var(--bg);color:var(--fg);font-weight:600}` +
  `.tabs{display:flex;gap:.25rem;margin:1.1rem 0 .4rem;border-bottom:1px solid var(--rule);overflow-x:auto}` +
  `.tabs a{padding:.55rem .8rem;color:var(--muted);text-decoration:none;border-bottom:2px solid transparent;white-space:nowrap}` +
  `.tabs a[aria-current="page"]{color:var(--fg);border-bottom-color:var(--accent);font-weight:600}` +
  `.span{margin:.2rem 0 1rem;font-size:.85rem}` +
  `.muted{color:var(--muted)}.small{font-size:.8rem}` +
  `.running,.busy{border:1px solid var(--rule);border-left:3px solid var(--warn);background:var(--panel);padding:.5rem .8rem;border-radius:6px;font-size:.9rem}` +
  `.view{margin-bottom:2rem}` +
  `.view>h2{font-size:1.1rem;margin:1.5rem 0 .8rem}` +
  `html.js .view{display:none}html.js .view.active{display:block}` +
  // The section heading stays for screen readers once the tabs name the view.
  `html.js .view>h2{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}` +
  `html:not(.js) .js-only{display:none}` +
  `.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(10.5rem,1fr));gap:.75rem;margin-bottom:1rem}` +
  `.card{margin:0;background:var(--panel);border:1px solid var(--rule);border-radius:10px;padding:.9rem 1rem}` +
  `.card b{display:block;font-size:1.75rem;line-height:1.15;font-variant-numeric:tabular-nums}` +
  `.card figcaption{color:var(--fg);font-size:.85rem}` +
  `.card small{display:block;color:var(--muted);font-size:.78rem;margin-top:.15rem}` +
  `.panel{background:var(--panel);border:1px solid var(--rule);border-radius:10px;padding:1rem 1.1rem;margin-bottom:1rem;min-width:0}` +
  `.panel h3{font-size:.95rem;margin:0 0 .8rem}` +
  `.scroll{overflow-x:auto;max-width:100%}` +
  `.bars{width:100%;height:150px;display:block}.bar{fill:var(--accent)}` +
  `.ticks{display:flex;margin-top:.3rem}.ticks span{flex:1;text-align:center;font-size:.68rem;color:var(--muted);white-space:nowrap;overflow:visible}` +
  `.heat{display:block;width:100%;height:auto;min-width:36rem}.heat-legend{display:flex;align-items:center;gap:.25rem;margin:.4rem 0 0}` +
  [0, 1, 2, 3, 4].map((i) => `.h${i}{fill:var(--h${i})}`).join('') +
  `.donut-row{display:flex;flex-wrap:wrap;gap:1.5rem;align-items:flex-start}` +
  `.donut{width:170px;height:170px;flex:none;transform:rotate(-90deg)}` +
  `.donut .track{stroke:var(--rule)}.ring-rule{stroke:var(--accent)}.ring-ai{stroke:var(--warn)}` +
  `.slice{cursor:pointer}` +
  SERIES +
  `.legend{list-style:none;margin:0;padding:0;flex:1;min-width:15rem}` +
  `.legend li{display:flex;align-items:center;gap:.55rem;padding:.22rem .3rem;border-radius:5px}` +
  `.legend li[tabindex]:hover,.legend li[tabindex]:focus-visible{background:var(--bg)}` +
  `.legend li.group{margin-top:.6rem;padding-left:0;font-weight:600;font-size:.8rem;color:var(--muted)}` +
  `.legend li.group:first-child{margin-top:0}` +
  `.group-name{flex:1;border-left:3px solid var(--muted);padding-left:.45rem}` +
  `.group-name.rule{border-color:var(--accent)}.group-name.ai{border-color:var(--warn)}` +
  `.legend .name{flex:1}.legend b{font-variant-numeric:tabular-nums}` +
  `.legend small{color:var(--muted);min-width:3.5rem;text-align:right;font-variant-numeric:tabular-nums}` +
  `.hbars{display:grid;gap:.35rem}` +
  `.hbar{display:grid;grid-template-columns:7rem 1fr 3.5rem;align-items:center;gap:.6rem;font-size:.85rem}` +
  `.hbar svg{width:100%;height:10px}.hbar b{text-align:right;font-variant-numeric:tabular-nums}` +
  `table{width:100%;border-collapse:collapse;font-size:.88rem}` +
  `th{text-align:left;font-weight:600;font-size:.75rem;color:var(--muted);white-space:nowrap}` +
  `th button{background:none;border:0;padding:0;cursor:pointer;color:inherit;font-weight:inherit;text-transform:inherit}` +
  `th .dir{display:inline-block;width:1em;margin-left:.15rem}` +
  `th,td{padding:.45rem .5rem;border-bottom:1px solid var(--rule)}` +
  `.num{text-align:right;font-variant-numeric:tabular-nums}th.num button{text-align:right}` +
  `tbody tr:last-child td{border-bottom:0}` +
  `.rate-cell{display:inline-flex;align-items:center;gap:.4rem}` +
  `.rate{width:4.5rem;height:6px}.rate .track{fill:var(--rule)}` +
  `details{margin-top:.6rem}summary{cursor:pointer;color:var(--accent);padding:.3rem 0}` +
  `.projects:has(details[open]) .proj-top{display:none}` +
  `.filter{display:flex;gap:.5rem;align-items:center;margin:.5rem 0;font-size:.85rem;color:var(--muted)}` +
  `.filter input{font:inherit;color:var(--fg);background:var(--bg);border:1px solid var(--rule);border-radius:6px;padding:.3rem .5rem;min-width:0;flex:1;max-width:18rem}` +
  `.note{color:var(--muted);font-size:.85rem;margin:1rem 0 0}` +
  `.prose p{max-width:44rem}` +
  `.save-image button{border:1px solid var(--rule);background:var(--panel);border-radius:8px;padding:.45rem .9rem;cursor:pointer}` +
  `#tip{position:absolute;z-index:10;max-width:280px;background:var(--fg);color:var(--bg);border-radius:8px;padding:.55rem .7rem;font-size:.8rem;line-height:1.4;box-shadow:0 4px 16px rgb(0 0 0/.18);pointer-events:none}` +
  `#tip strong,#tip span{display:block}#tip span+span{opacity:.8;margin-top:.2rem}` +
  `footer{margin-top:2rem}` +
  `@media (max-width:40rem){.hbar{grid-template-columns:5.5rem 1fr 3rem}.donut{width:140px;height:140px}}`

const seriesOf = (colours: readonly string[]): string => colours.map((colour, i) => `--s${i}:${colour}`).join(';')

/**
 * The colours of a chart with several parts, for a page that has a theme but no
 * eight colours that can be told apart. The same as on the page of its own,
 * where test/ui/web-palette.test.ts holds them to be seen by everybody.
 */
export const SERIES_COLOURS =
  `:root{${seriesOf(WEB_PALETTE.light.series)}}` +
  `@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${seriesOf(WEB_PALETTE.dark.series)}}}` +
  `:root[data-theme="dark"]{${seriesOf(WEB_PALETTE.dark.series)}}`
