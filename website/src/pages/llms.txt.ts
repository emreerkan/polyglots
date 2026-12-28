import type { APIRoute } from 'astro';
import { allDocs } from '../lib/docs';
import { SITE } from '../lib/agent-text';

// The llms.txt index (llmstxt.org): what polyglots is, and where the
// agent-readable material is. Served under /polyglots, which crawlers do not
// look for on their own; it is linked from /ai and the page heads.
export const GET: APIRoute = async () => {
  const base = `${SITE}/polyglots`;
  const docs = await allDocs();
  const lines = [
    '# polyglots',
    '',
    '> A command-line tool that reviews and translates WordPress .po files for translate.wordpress.org locale teams. Reviews check submitted strings with deterministic rules and an AI agent, and write out only the entries that need work, already repaired. Nothing is uploaded to translate.wordpress.org; review batches go to the chosen agent\'s model provider and drafts to DeepL or OpenAI, unless both run on a local model. For plugin and theme developers, polyglots lint checks source strings for what translators cannot fix, with no model and no account.',
    '',
    `Install: curl -fsSL https://ada.tools/polyglots/install.sh | sh -s -- --no-open on macOS and Linux; on Windows, see ${base}/docs/install/. With Node.js 24 or later, npm install -g polyglots works too. Reviews also need an agent CLI (claude, agy or codex) installed and signed in; the desktop apps do not provide it. Then run polyglots setup, which checks the rest and says what is missing. Agents should start with the runbook, which says what to run in which order and what to ask the person before running.`,
    '',
    `polyglots serve --open opens a web interface for people who do not use a terminal (${base}/docs/web/). Agents use the commands instead.`,
    '',
    '## For agents',
    '',
    `- [Agent runbook, plain text](${base}/ai.txt): the order of work, checkpoints, exit codes and the full command reference`,
    `- [Agent runbook, HTML](${base}/ai/): the same runbook for people`,
    '',
    '## Docs',
    '',
    ...docs.map((d) => `- [${d.title}](${base}/docs/${d.slug}/): ${d.description}`),
    `- [Command reference](${base}/docs/commands/): every command and option, from --help`,
    '',
  ];
  return new Response(lines.join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
