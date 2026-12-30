/**
 * The editor's stylesheet, the WordPress admin palette of the approved
 * mockup. Light only on the local page: the people using it spend their day
 * in wp-admin and GlotPress, and a grid that looks like those reads as one.
 * The colours are custom properties on .ge, so the website can map them onto
 * its own theme without overriding a single rule.
 */
export const EDITOR_CSS = `
.ge {
  --ge-bg: #f0f0f1; --ge-surface: #fff; --ge-bar: #f6f7f7; --ge-panel: #fcfcfc;
  --ge-text: #1d2327; --ge-muted: #50575e; --ge-faint: #787c82;
  --ge-line: #dcdcde; --ge-line-soft: #f0f0f1; --ge-border: #c3c4c7;
  --ge-accent: #2271b1; --ge-accent-soft: #f0f6fc; --ge-ring: #c5d9ed;
  --ge-changed: #dba617; --ge-added: #00a32a; --ge-local: #72aee6;
  --ge-warn: #b32d2e; --ge-warn-soft: #fcf0f1; --ge-changed-soft: #fcf9e8;
  color-scheme: light;
  color: var(--ge-text); background: var(--ge-bg);
  font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
  display: flex; flex-direction: column; gap: 8px;
  padding: 16px; box-sizing: border-box;
  border-radius: var(--ge-radius, 8px);
}
.ge *, .ge *::before, .ge *::after { box-sizing: border-box; }
.ge-head { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
.ge-title { font-size: 20px; margin: 0; }
.ge-file { color: var(--ge-muted); font-size: 13px; overflow-wrap: anywhere; }
.ge-loading { color: var(--ge-muted); }
.ge-bar {
  display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 8px;
  background: var(--ge-bar); border: 1px solid var(--ge-border); border-radius: 6px;
  position: sticky; top: 0; z-index: 2;
}
.ge-filters, .ge-tools { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.ge-filters { flex: 1 1 420px; min-width: 0; }
.ge-tools { gap: 6px 14px; }
.ge-tool[hidden] { display: none; }
.ge-btn svg { display: block; flex: none; }
.ge-btn.ge-tool { padding: 6px; }
.ge-btn.ge-primary { display: inline-flex; align-items: center; gap: 6px; }
.ge-tip {
  position: fixed; z-index: 20; max-width: min(280px, calc(100vw - 16px)); padding: 4px 9px; border-radius: 4px;
  background: var(--ge-text); color: var(--ge-surface); font-size: 12px; pointer-events: none;
}
.ge-tip[hidden] { display: none; }
.ge-tip kbd { margin-left: 6px; font: inherit; opacity: .75; }
.ge-search {
  flex: 1 1 120px; min-width: 0; padding: 5px 8px; font: inherit; color: var(--ge-text);
  background: var(--ge-surface); border: 1px solid var(--ge-border); border-radius: 4px;
}
.ge-pos-filter {
  padding: 5px 8px; font: inherit; font-size: 13px; color: var(--ge-text); max-width: 100%;
  background: var(--ge-surface); border: 1px solid var(--ge-border); border-radius: 4px;
}
.ge-chips, .ge-group { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.ge-chip {
  padding: 2px 9px; border: 1px solid var(--ge-border); border-radius: 999px; font: inherit; font-size: 12px;
  background: var(--ge-surface); color: var(--ge-text); cursor: pointer;
}
.ge-chip.on { background: var(--ge-accent); border-color: var(--ge-accent); color: #fff; }
.ge-count { font-size: 12px; color: var(--ge-muted); white-space: nowrap; }
.ge-btn {
  padding: 5px 11px; border-radius: 4px; border: 1px solid var(--ge-accent); font: inherit; font-size: 13px;
  font-weight: 600; cursor: pointer; background: var(--ge-accent); color: #fff; white-space: nowrap;
}
.ge-btn.ge-ghost { background: var(--ge-surface); color: var(--ge-accent); }
.ge-btn.ge-danger { background: var(--ge-warn); border-color: var(--ge-warn); color: #fff; }
.ge-btn.ge-danger-text { color: var(--ge-warn); border-color: var(--ge-warn); }
.ge-busy .ge-grid td.ge-cell { cursor: progress; }
.ge-btn:disabled, .ge-btn[aria-disabled="true"] { opacity: .5; cursor: not-allowed; }
.ge-btn:focus-visible, .ge-chip:focus-visible, .ge-link:focus-visible, .ge-search:focus-visible, .ge-pos-filter:focus-visible {
  outline: 2px solid var(--ge-accent); outline-offset: 1px;
}
.ge-link { background: none; border: 0; padding: 0; font: inherit; color: var(--ge-accent); text-decoration: underline; cursor: pointer; }
.ge-reason, .ge-notice { margin: 0; font-size: 13px; }
.ge-notice { padding: 6px 10px; border-left: 4px solid var(--ge-changed); background: var(--ge-surface); }
.ge-status:empty { display: none; }
.ge-status { font-size: 13px; padding: 6px 10px; background: var(--ge-surface); border-left: 4px solid var(--ge-accent); }
.ge-status.ge-error { border-left-color: var(--ge-warn); }
.ge-body {
  display: grid; grid-template-columns: minmax(0, 1fr) 260px; flex: 1 1 auto; min-height: 0;
  background: var(--ge-surface); border: 1px solid var(--ge-border); border-radius: 6px; overflow: hidden;
}
.ge-body.ge-no-panel { grid-template-columns: minmax(0, 1fr); }
/* A cell that gets the focus stops below the head of the table, which stays in place over it. */
.ge-scroll { overflow: auto; max-height: calc(100vh - 190px); scroll-padding-top: 36px; }
.ge-no-panel .ge-scroll { max-height: calc(100vh - 230px); }
/* Fixed shares, so that no long value moves the columns while the table is
   filtered. What is left goes to the comment, which has the most to say. */
.ge-grid { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 13px; }
.ge-grid th.ge-term { width: 22%; }
.ge-grid th.ge-translation { width: 25%; }
.ge-grid th {
  text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: .03em; color: var(--ge-muted);
  padding: 7px 8px; border-bottom: 1px solid var(--ge-line); background: var(--ge-surface);
  position: sticky; top: 0; z-index: 1;
}
.ge-grid td { padding: 6px 8px; border-bottom: 1px solid var(--ge-line-soft); vertical-align: top; overflow-wrap: anywhere; }
.ge-grid th.ge-pos, .ge-grid td.ge-pos { width: 130px; }
.ge-grid th.ge-acts, .ge-grid td.ge-acts { width: 70px; text-align: right; }
.ge-grid td.ge-cell { cursor: cell; }
.ge-grid td.ge-cell-changed { background: var(--ge-changed-soft); }
.ge-grid td.ge-cell:focus { outline: 2px solid var(--ge-accent); outline-offset: -2px; background: var(--ge-accent-soft); }
.ge-grid tr:focus-within td { background: var(--ge-accent-soft); }
.ge-grid td.ge-editing { outline: 2px solid var(--ge-accent); outline-offset: -2px; background: var(--ge-surface) !important; padding: 3px 4px; }
.ge-grid td.ge-editing input, .ge-grid td.ge-editing select {
  width: 100%; font: inherit; color: var(--ge-text); background: var(--ge-surface);
  border: 1px solid var(--ge-accent); border-radius: 3px; padding: 2px 4px;
}
.ge-grid td.ge-editing input:focus, .ge-grid td.ge-editing select:focus { outline: none; }
.ge-grid td.ge-changed { box-shadow: inset 3px 0 0 var(--ge-changed); }
.ge-grid td.ge-added { box-shadow: inset 3px 0 0 var(--ge-added); }
.ge-grid td.ge-local { box-shadow: inset 3px 0 0 var(--ge-local); }
.ge-sort {
  all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; border-radius: 2px;
}
.ge-sort:focus-visible { outline: 2px solid var(--ge-accent); outline-offset: 1px; }
.ge-sort:hover { color: var(--ge-text); }
/* The direction as a drawn triangle, not a glyph that may render as an emoji. */
th[aria-sort] .ge-sort::after { content: ""; border: 4px solid transparent; }
th[aria-sort="ascending"] .ge-sort::after { border-bottom-color: currentColor; margin-top: -4px; }
th[aria-sort="descending"] .ge-sort::after { border-top-color: currentColor; margin-top: 4px; }
th[aria-sort] { color: var(--ge-text); }
.ge-compact .ge-grid td { padding: 2px 6px; }
.ge-compact .ge-grid td.ge-editing { padding: 0 2px; }
.ge-nowrap .ge-grid td.ge-cell { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; overflow-wrap: normal; }
.ge-hide-pos .ge-grid .ge-pos, .ge-hide-notes .ge-grid .ge-notes { display: none; }
.ge-settings fieldset { border: 0; padding: 0; margin: 0 0 12px; display: grid; gap: 8px; }
.ge-settings legend { font-size: 12px; text-transform: uppercase; color: var(--ge-muted); padding: 0; margin-bottom: 6px; }
.ge-field { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 12px; font-size: 13px; }
.ge-field select { font: inherit; color: var(--ge-text); background: var(--ge-surface); border: 1px solid var(--ge-border); border-radius: 4px; padding: 3px 6px; }
.ge-check { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.ge-check input { margin: 0; accent-color: var(--ge-accent); }
.ge-field select:focus-visible, .ge-check input:focus-visible { outline: 2px solid var(--ge-accent); outline-offset: 1px; }
.ge-grid tr.ge-deleted td.ge-cell { text-decoration: line-through; color: var(--ge-faint); }
.ge-warn { color: var(--ge-warn); }
.ge-muted { color: var(--ge-faint); }
.ge-tag {
  display: inline-block; padding: 0 6px; border-radius: 3px; background: var(--ge-warn-soft); color: var(--ge-warn);
  font-size: 11px; text-transform: none; letter-spacing: 0; font-weight: 400;
}
/* No warning: a row with a hint can be right, and is saved. */
.ge-tag.ge-hint { background: var(--ge-changed-soft); color: var(--ge-text); }
.ge-empty { padding: 16px; color: var(--ge-muted); margin: 0; }
.ge-panel {
  border-left: 1px solid var(--ge-line); padding: 10px 12px; background: var(--ge-panel); font-size: 12px;
  overflow: auto; max-height: calc(100vh - 190px);
}
.ge-panel h4 { margin: 10px 0 4px; font-size: 11px; text-transform: uppercase; color: var(--ge-muted); }
.ge-panel h4:first-child { margin-top: 0; font-size: 13px; text-transform: none; color: var(--ge-text); }
.ge-panel p { margin: 0 0 4px; }
.ge-panel ul { margin: 0; padding-left: 16px; }
.ge-line {
  position: relative; display: flex; align-items: center; gap: 10px; height: 32px; padding: 0 10px; font-size: 13px;
  background: var(--ge-surface); border: 1px solid var(--ge-border); border-radius: 6px;
}
.ge-line[hidden] { display: none; }
.ge-line-text { flex: 1 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ge-line .ge-link { flex: none; }
/* Upwards over the table, with its foot where the line stands. */
.ge-line.ge-open .ge-line-text {
  position: absolute; left: -1px; right: -1px; bottom: -1px; z-index: 3; max-height: 40vh; overflow: auto; padding: 6px 90px 6px 10px;
  white-space: normal; overflow-wrap: anywhere; background: var(--ge-surface); border: 1px solid var(--ge-accent); border-radius: 6px;
}
.ge-line.ge-open .ge-link { position: relative; z-index: 4; margin-left: auto; }
.ge-legend { font-size: 12px; color: var(--ge-muted); margin: 0; }
.ge-key { display: inline-block; width: 10px; height: 10px; vertical-align: middle; margin: 0 4px 0 10px; }
.ge-key-changed { background: var(--ge-changed); }
.ge-key-local[hidden] { display: none; }
.ge-key-added { background: var(--ge-added); }
.ge-key-local .ge-key { background: var(--ge-local); }
.ge-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.ge-layer { position: fixed; inset: 0; z-index: 10; display: grid; place-items: center; padding: 16px; }
.ge-layer[hidden] { display: none; }
.ge-backdrop { position: absolute; inset: 0; background: rgba(29, 35, 39, .45); }
.ge-dialog {
  position: relative; background: var(--ge-surface); border-radius: 8px; padding: 16px 20px;
  width: min(720px, 100%); max-height: calc(100vh - 32px); overflow: auto; box-shadow: 0 8px 30px rgba(0, 0, 0, .25);
}
.ge-dialog.ge-small { width: min(460px, 100%); }
.ge-dialog:focus { outline: none; }
.ge-dialog h2 { font-size: 18px; margin: 0 0 12px; }
.ge-dialog h3 { font-size: 13px; text-transform: uppercase; color: var(--ge-muted); margin: 14px 0 6px; }
.ge-dialog ul { margin: 0; padding-left: 18px; }
.ge-dialog li { margin: 2px 0; }
.ge-dialog ul.ge-fields { padding-left: 16px; color: var(--ge-muted); }
.ge-dialog-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
/* A finger gets no tooltip, so the name stands under each icon there. */
@media (hover: none) {
  .ge-tools { flex: 1 1 100%; display: grid; grid-template-columns: repeat(auto-fit, minmax(76px, 1fr)); align-items: stretch; gap: 6px; }
  .ge-tools .ge-group { display: contents; }
  .ge-btn.ge-tool, .ge-tools .ge-btn.ge-primary {
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
    padding: 6px 4px; font-size: 11px; line-height: 1.2; white-space: normal;
  }
  .ge-btn.ge-tool[hidden] { display: none; }
  .ge-tool::after { content: attr(aria-label); }
}
@media (max-width: 760px) {
  .ge { padding: 8px; }
  .ge-body { grid-template-columns: minmax(0, 1fr); }
  .ge-panel { border-left: 0; border-top: 1px solid var(--ge-line); max-height: 40vh; }
  .ge-filters { flex-basis: 100%; }
  .ge-search { flex-basis: 100%; }
  /* Four columns have no room: a row is a block of its cells, in the order of
     the arrow keys, and nothing is to be looked for at the side. */
  .ge-grid, .ge-grid thead, .ge-grid tbody { display: block; }
  .ge-grid thead { position: sticky; top: 0; z-index: 1; }
  .ge-grid thead tr { display: flex; flex-wrap: wrap; gap: 0 14px; padding: 0 8px; background: var(--ge-surface); border-bottom: 1px solid var(--ge-line); }
  .ge-grid thead th, .ge-grid thead th.ge-term, .ge-grid thead th.ge-pos, .ge-grid thead th.ge-translation { width: auto; position: static; border: 0; padding: 7px 0; }
  .ge-grid thead th.ge-acts { display: none; }
  .ge-grid tbody tr { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 9rem); border-bottom: 1px solid var(--ge-line); }
  .ge-grid tbody td, .ge-grid tbody td.ge-pos, .ge-grid tbody td.ge-acts { width: auto; min-height: 2em; border: 0; padding-block: 4px; }
  .ge-grid tbody td.ge-pos { text-align: right; }
  .ge-grid tbody td.ge-notes { grid-row: 3; grid-column: 1 / -1; color: var(--ge-muted); }
  .ge-hide-pos .ge-grid tbody td.ge-term { grid-column: 1 / -1; }
}
`
