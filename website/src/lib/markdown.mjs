import { satteriHeadingIdsPlugin } from '@astrojs/markdown-satteri';

// The docs are written to read on GitHub, so they link to each other as
// sibling files (`review.md#batches`) and to the code by repo path. On the site
// those become page URLs. Doing it here rather than writing site URLs into the
// markdown keeps both readings working from one source.

const BASE = '/polyglots';
const REPO = 'https://github.com/emreerkan/polyglots/blob/main/';

/** Where a docs-relative href points on the site, or undefined to leave it. */
export function siteHref(href) {
  if (/^([a-z]+:|#|\/)/i.test(href)) return undefined;
  const [path, hash = ''] = href.split('#');
  const anchor = hash ? `#${hash}` : '';
  const sibling = /^(?:\.\/)?([a-z0-9-]+)\.md$/i.exec(path);
  if (sibling) {
    const slug = sibling[1].toLowerCase();
    // agents.md is published as the agent page, not as a doc.
    return slug === 'agents' ? `${BASE}/ai/${anchor}` : `${BASE}/docs/${slug}/${anchor}`;
  }
  // Anything else relative climbs out of docs/ into the repo.
  const repoPath = path.replace(/^(\.\.\/)+/, '');
  return `${REPO}${repoPath}${anchor}`;
}

// Sätteri mdast plugins (Astro 7's markdown processor).

export const docLinks = {
  name: 'polyglots-doc-links',
  link(node, ctx) {
    const next = siteHref(node.url);
    if (next) ctx.setProperty(node, 'url', next);
  },
};

// The pages print each doc's title in their own header, from the same heading
// (lib/docs.ts), so the body's copy goes. A factory, so "first" is per
// document rather than per build.
export const dropTitle = () => {
  let dropped = false;
  return {
    name: 'polyglots-drop-title',
    heading(node, ctx) {
      if (dropped || node.depth !== 1) return;
      dropped = true;
      ctx.removeNode(node);
    },
  };
};

// Every heading gets a link to itself, shown on hover and focus (prose.css) and
// copied by heading-links.ts. The ids are Astro's own: this runs the built-in
// heading-ids plugin first, which slugs with github-slugger, so the ids are
// exactly what the site had before, in the same order. Astro then finds the id
// already set and keeps it. Slugging a second time in here, even with the same
// library, would give two sluggers to keep in step over duplicate headings.
//
// A real link to #id, so it works without script: the browser navigates, and
// the script only adds the copy. Its name says what the script does, since
// that is what a screen reader user with script gets.
export const headingAnchors = [
  satteriHeadingIdsPlugin(),
  () => ({
    name: 'polyglots-heading-anchors',
    element: {
      filter: ['h2', 'h3', 'h4', 'h5', 'h6'],
      visit(node, ctx) {
        const id = node.properties?.id;
        if (typeof id !== 'string') return;
        const text = ctx.textContent(node).trim();
        const svg = (name, cls) => ({
          type: 'element',
          tagName: 'svg',
          properties: { className: ['icon', cls], width: 16, height: 16, ariaHidden: 'true', focusable: 'false' },
          children: [{ type: 'element', tagName: 'use', properties: { href: `#i-${name}` }, children: [] }],
        });
        ctx.appendChild(node, {
          type: 'element',
          tagName: 'a',
          properties: { className: ['anchor'], href: `#${id}`, ariaLabel: `Copy link to section: ${text}` },
          children: [svg('link', 'when-idle'), svg('check', 'when-done')],
        });
      },
    },
  }),
];
