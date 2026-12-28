/**
 * The icons of the editor's toolbar, drawn for it: a line of two units in a
 * square of 24, as those of the web interface are, so that they stand beside
 * them. The drawings are the project's own and not taken from a set. This page goes out in three ways, inside the npm
 * package, in the web interface and on the website, and a set would want its
 * licence carried along in each of them, for ten small drawings.
 */
const SHAPES = {
  add: '<path d="M4 5h16M4 10h16M12 14v7M8.5 17.5h7"/>',
  duplicate: '<rect x="4" y="4" width="16" height="6" rx="1.5" fill="currentColor"/><rect x="4" y="14" width="16" height="6" rx="1.5"/>',
  delete: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11.5v5M14 11.5v5"/>',
  import: '<path d="M12 15V3M7.5 7.5 12 3l4.5 4.5M4 15v5h16v-5"/>',
  export: '<path d="M12 3v12M7.5 10.5 12 15l4.5-4.5M4 15v5h16v-5"/>',
  discard: '<path d="M4 5h16M4 11h7M4 17h5M13 12l7.5 7.5M20.5 12 13 19.5"/>',
  settings: '<path d="M4 7h7M17 7h3M4 17h3M13 17h7"/><circle cx="14" cy="7" r="3"/><circle cx="10" cy="17" r="3"/>',
  changes: '<path d="M4 7h6M7 4v6M4 17h6M14 7h6M14 12h6M14 17h6"/>',
  save: '<path d="M4 5a1 1 0 0 1 1-1h11l4 4v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM8 4v4.5h6.5V4M7.5 20v-7h9v7"/>',
  close: '<path d="M5 5l14 14M19 5 5 19"/>',
}

export type IconName = keyof typeof SHAPES

export const iconHtml = (name: IconName): string =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${SHAPES[name]}</svg>`
