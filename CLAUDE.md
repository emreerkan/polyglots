# Working on polyglots

A CLI and TUI that translates and reviews WordPress `.po` files. This file records
the things that are expensive to rediscover, not the things the code already says.

## Layout

- `app/`: the CLI and TUI, the package published to npm. Its own `package.json`,
  lockfile, `node_modules` and `dist/`. Every `npm` command below runs here.
- `website/`: the Astro site served at ada.tools/polyglots, with its own
  `package.json`. `deploy.sh` at the root builds and syncs it.
- `docs/`: public user documentation; the website builds its pages from it.
- `notes/`: internal working notes, git-ignored. Present only in the maintainer's checkout.

Paths below are relative to `app/` unless they say otherwise. There is no
`package.json` at the root, and no npm workspaces: the app stays a
self-contained package.

## Before you build

`npm run build` (in `app/`) runs `scripts/no-live-run.mjs` first, which refuses while a review
or translate is in flight and names the pid. A running job spawns an MCP server
from `dist/` for every batch, so rewriting `dist/` underneath it can hand a
half-written file to the next spawn. This has happened, two minutes into a
seven-thousand-entry run.

Check before you start work, so a refusal is never a surprise:

```
sqlite3 ~/.local/share/polyglots/jobs.db "SELECT id, command, pid FROM run WHERE state = 'running';"
```

`POLYGLOTS_ALLOW_BUILD=1` exists. Do not reach for it on your own. A long run is
hours of metered API calls, and the person who started it is the only one who gets
to decide it is expendable.

The guard fails open by design. No database, an unbuilt native module, or a schema
older than the `pid` column all allow the build.

## Data you must not break

Two SQLite files under `~/.local/share/polyglots/`, kept apart on purpose:

- `polyglots.db` holds the translation memory and glossary, built from TMX imports
  over months. It cannot be regenerated. Treat it as read-only unless the task is
  explicitly about it.
- `jobs.db` holds run state and caches. Disposable: deleting it costs a re-review.

Never point a test or a scratch script at either. Tests build their own temporary
homes; follow that.

## Scripts

`build`, `typecheck`, `test`, `dev`, `prepare`, `prebuild`, `release`, `prepack`.
There is no `npm run lint`. Typecheck covers tests too (`tsconfig.test.json`).

**The stats page and the glossary editor ship bundled clients.** `src/stats/page/**`
and `src/glossary/editor/page/**` are each compiled by esbuild into a checked-in
bundle, and a test fails when either bundle is stale. After editing anything
there, run `npm run stats-client` or `npm run glossary-client` respectively.
`build` and `prepare` do both too, but tests run from source and will not. The
editor bundle also pulls in `src/glossary/editor/model.ts`, `sidecar.ts`,
`src/glossary/csv.ts` and `import.ts`, so an edit to those stales it as well.
The stale-bundle tests cannot fail after `npm ci` or `npm install`, since
`prepare` regenerates the bundles first; CI's `git diff --exit-code` step after
install is the real check.

**The website's demos run the real CLI.** `website/scripts/snapshot.ts` calls
`main()` with every `CliDeps` member either faked in `scripts/demos.ts` or
stubbed to throw. A new `CliDeps` member fails the snapshot's typecheck, and a
command that starts calling an unfaked one fails the snapshot, and so the
release, until the demo fakes it. That is deliberate: the alternative is a
build that quietly runs the real thing.

**`npm run update-wp-cli` moves the WP-CLI pin.** `polyglots lint` downloads
the phar in `src/lint/wp-cli-pin.ts` when no `wp` is installed, and refuses it
unless it matches the pinned SHA-512. The script reads the latest WP-CLI
release, checks the phar against the `.sha512` published beside it, and
rewrites the pin. Run it on purpose and commit the diff, like
`update-locales`; never edit the pin by hand.

**The installers carry a Node.js pin.** `website/public/install.sh` and
`install.ps1` download the Node.js version and SHA-256 written in them. In
`website/`, `npm run update-node-pin` moves both; never edit them by hand. A
plain `npm test` does not run the installers: `.github/installer-check.sh
<tarball>` does, in a home folder of its own, and CI runs it and its Windows
half on every push. Both scripts are live as soon as the website is deployed,
and they install whatever version npm has.

## The web interface

`polyglots serve` and its page, being built in parts for #110. The branch `web`
is where the parts meet: branch from it, merge into it, and merge nothing of it
into `main` until the interface is complete. Half of a page would ship with the
next release.

**The page.** `web/` is built by esbuild into `dist/web/` during `npm run build`
and never committed, unlike the two bundles above: seven branches would conflict
in one minified line. `npm run web` watches, but a server keeps the files it
started with, so start it again to see a change. The build also writes
`dist/web/THIRD-PARTY-NOTICES.txt`, with the licence of every package in the
bundle, and fails at one that ships none.

Page tests live in `test/web/` and begin with
`// @vitest-environment happy-dom`. The page has a TypeScript program of its own
that must stay free of Node's types, or `process` typechecks in a screen and is
undefined in the browser. One `import type` from the wrong module brings them
all in; `test/scripts/web-typecheck.test.ts` holds the list of what the page may
import. Tests that need the browser and Node at once are in
`test/page-and-server/`, with a program of their own (`tsconfig.joined.json`).

**A screen** follows `web/ui/README.md`; read it before the first line. In
short: components from `web/ui/` only, never styled from outside, words in the
screen's own `strings.ts`, and what every run needs from `web/runs/`. The Review
screen is the example to copy.

**A document in a frame.** The statistics and the glossary editor existed as
pages of their own, and `<Embedded>` shows them: `web/embed/<name>/`
(`index.html`, `main.ts` and a style sheet, which the build finds by itself)
holds the document, and `src/serve/api/<name>.ts` the routes with its data,
under the session like every other. What they draw and do stays where the
commands have it, in `src/stats/page/` and `src/glossary/editor/page/`, so an
edit there changes both, and stales the bundle of the command. Whatever is new
is made of components and needs no frame.

- **Imports.** `web/embed/stats/` may import from `src/stats/page/`, and
  `web/embed/glossary/` from `src/glossary/editor/page/`. `web-source.test.ts`
  opens these two and nothing else.
- **Types.** That code reaches Node's types by `import type`, and in the page's
  program one such line would let `process` pass in every screen. So the two
  folders and their tests, in `test/embed/`, have a program of their own,
  `tsconfig.embed.json`, and no screen imports from them. What a screen has to
  know of either is a type in `api-types.ts` (`StatsStatus`, `GlossaryStatus`).
- **HTML.** Nothing in `web/embed/` makes HTML out of text, by the same test. The
  code in `src/` does, and there `esc` goes on every value from a catalogue, a
  project or a glossary. The frame shares the origin and can read the token,
  and the policy stops an inline script but not markup that was let in.
  `test/embed/markup.test.ts` puts markup into each value: a new one goes in
  there too.
- **Images.** The policy lets them come from the origin or a `data:` address, and
  refuses `blob:`. The share image is drawn from a `data:` address for that.
- **Height.** A frame is as high as its document, so `100vh` and
  `position: sticky` do not work in it, and what stands below its end is cut
  off. `<Embedded isFilling>`, which the glossary has, is as high as the window
  has room and scrolls inside.
- **Leaving.** A letter or a link takes the frame away and the browser asks
  nothing. What is not saved has to be kept by the document itself, as
  `session-host.ts` does for the glossary.
- **Writes to the glossary** are refused with 409 while a run, a file or a fetch
  is at work with it, and with 412 when it has changed since it was loaded.

**What a workstream owns**: every file with a line `// Owner: <workstream>.` that
names it, in `web/screens/` and in `src/serve/api/` (`run-kinds/` included), the
rest of such a screen's folder, and the tests of these. The line decides, not
the file name: `api/projects.ts` is Fetch and Translate's, `api/locales.ts` is
Setup's. It stays when the file is filled, for as long as #110 is open, and
`test/scripts/web-owners.test.ts` holds it. These files are registered already.

The files a workstream adds beside those it owns are its own too: a second
component of its screen, a helper of its route, a document in `web/embed/`. Two
kinds are not: a new component goes into `web/ui/` and a new reducer into
`src/progress/`, and both are shared from the moment they exist.

Everything else in `web/`, `src/serve/` and `src/progress/` is shared, whether
it looks like yours or not, because every other branch builds on it. When you
need a change in a shared file, make it in a commit of its own that says the
reason, and name it in your report, so the order of the merges can account for
it. These are expected:

- `src/serve/api-types.ts`: every workstream with a route adds its types in a
  section of its own, so a conflict there is no more than two sections to keep.
- `src/progress/`: a new reducer also goes into the list in
  `test/scripts/web-typecheck.test.ts` before the page can import it.
- `test/serve/api/system.test.ts`: the closed list of routes that answer without
  the session. A new line there is a decision for the maintainer.
- `web/app/notices.ts`: a line for each notice of the whole page. The installed
  app has the ones about a new version ("the update takes effect when the runs
  end") and about polyglots stopping, and Home has what is new.
- `test/web/fake-runs.ts` and `test/page-and-server/fake.test.ts`: when the
  server's answers about files or runs change, both do.

**The security of the server** is in `fences.ts`, `session.ts`, `sign-in.ts`, the
order of the checks and the policy in `server.ts`, `open` and `local` in
`router.ts`, and `working-folder.ts`. Loosen nothing there for a screen. A
workstream that thinks it must stops, and says so in its report.

**The installed app** owns no file here to start from. It is expected to change
these shared ones: `src/serve/server.ts` (the idle stop, and nothing of the
above), `src/commands/serve.ts` (the handover to a newer version) and its flags
in `src/cli.ts`, `scripts/web-build.mjs`, `src/serve/assets.ts` and
`web/index.html` for the manifest, the icons and the service worker,
`web/main.tsx` to register that one, and `website/public/install.sh`,
`install.ps1` and the two `.github/installer-check.*` for the shortcut.

**The user guide and website workstream** owns no file here either. It works in
`docs/` (a new `web.md`, and `install.md`, `getting-started.md`,
`interactive.md` and `agents.md`), in the README at the root, and in `website/`,
whose install page is made from `docs/install.md`. The two install scripts in
`website/public/` are the installed app's.

**A run over several files**, as every fetch is, gives the events of all of them
in one list, and files can go side by side. `item-start` and `item-end` frame
each file, and every event of a run between them carries its `item` (`input`,
what the person chose, and `file`). Sort them by `item.file` before they reach a
reducer: the reducers know one run, and would add all of them up. `sortByItem` in
`src/progress/items.ts` does it, and `reduceFetch` in `fetch.ts` beside it puts
a whole fetch together.

**Words of a run on the page** go through `inWindow` or `messagesOf` in
`web/runs/`: the command line writes its warnings for a terminal, with the
command to type, and the page names none.

**A run in a test that needs the network** is a process of its own, where no fake
can be handed in: `test/serve/fake-network.ts` answers in the place of its
`fetch`, and in that of nothing else. A request by `node:http` gets past it, as
those of the DeepL client do: no such test chooses that engine. It would be
refused, and fail the test: see "Testing".

**Two things have two halves.** "Start polyglots when I sign in": the switch is
Settings', the login item that it writes is the installed app's. Notifications:
the button that asks for the permission stands on the screen of a run, in
`web/runs/`, and it and the notification itself are Home's.

**What a route of yours owes the rest.**

- After it has changed a setting or a part of the setup, it calls
  `services.changes.tell('settings')` or `('setup')`. Without it the sidebar and
  every other window go on showing what was.
- Long work in the server itself, which is no run, goes inside
  `services.busy.while(() => work)`: the memory import, the setup of an agent, a
  sync of the glossary. While there is any, the server neither stops for being
  idle nor makes way for a newer version. A run needs none of it, as it has a
  process of its own.
- A kind of run gives `writes` in its `RunPlan` for the files it writes beside
  those it reads, so that no other run gets one of them.

**Before you report**, run your own tests, and `test/serve/api`, `test/web/app`,
`test/page-and-server`, `test/scripts` and the typecheck: they hold what the workstreams share. Two more
are there for you. `test/serve/full-server.ts` says how to test a whole run
against the real command line, which Translate and Fetch each want once.
`test/serve/job-contract.test.ts` holds the fake job manager to the real one:
extend it with every change to `JobManager`.

**Rules that each cost a review round.**

- Nothing from the page reaches a command line or a path as free text. The page
  sends an id that the server gave out, or a value checked against a closed set.
  A file name is free text too: it can read as a flag or as a glob.
- Every route needs the session unless it is marked `open`. A `local` route
  wants the proof of a second polyglots process instead, and the page's token
  does not open it.
- What a run says went wrong leaves for the page through
  `src/serve/page-text.ts`, which cuts paths to the file's name and masks keys. A
  new route with such words goes through it too, and cuts to a length after it.
- Text from a `.po` file, a template or a reply is shown as text, never as HTML.
  The reply is HTML source on purpose, for pasting into a forum, which makes it
  the easiest one to get wrong.
- A one-time code or a token never goes into a log, a process argument or a
  terminal, nor into an address. The one exception is `/auth?code=`, and that is
  why `--open` hands the browser a file and prints the file's path.
- One route sends something off this computer for the page:
  `src/serve/api/reports.ts`. The page gives it ids and a contact line, never an
  address, a path or a text to send, and what it shows is read out of the bytes
  that go. The run is marked in `jobs.db` before the request leaves, so there is
  at most one report. Whether there is something to report is `problemRuns`' to
  say, in `src/report/`, for the terminal and the page alike.

**One person's computer.** The port is fixed, because the browser keeps an
installed app by its origin. On a computer that several people use, another user
who holds the port while no server runs can stay between a window and the next
server. Decided on 2026-12-27: this is accepted for 1.16.0, the user guide must
say that the web interface is for a computer that one person uses, and the step
after 1.16.0 removes the fixed port. Do not try to close it in the pairing: that
was tried, and the header of `src/serve/session.ts` says what is left and why.

**To look at the page without touching real data**, in `app/`, in a shell of its
own, since the exports stay:

```
export T=$(mktemp -d)
export HOME=$T POLYGLOTS_HOME=$T POLYGLOTS_CLAUDE_BIN=$PWD/test/fixtures/fake-claude/claude
export NO_UPDATE_NOTIFIER=1
printf 'en,tr,pos,description\nsettings,ayarlar,noun,\n' > $T/g.csv
npx tsx src/bin.ts config set defaultLocale tr
npx tsx src/bin.ts glossary import $T/g.csv
node scripts/web-build.mjs
npx tsx src/bin.ts serve --open --port 29200
```

The build is in there because `serve` takes the page from `dist/web/` whenever
that exists, and `npm ci` makes it: without it you look at the page as it was
before your edits. While you work, keep `npm run web` going in another shell
instead, and start the server again after an edit.

`HOME` as well, because the agents' own settings are read from there. The agent
is the tests' stand-in, so a review costs nothing, and a review with no glossary
fails at once. `NO_UPDATE_NOTIFIER` because an open page has the server ask npm
for a newer version; without it, write `{"checkedAt": <now in ms>, "latest":
"9.9.9"}` into `$T/data/update.json` to see that notice with no request. The
sign-in tab opens in the default browser, which may not be the one you are
testing: open the file whose path is printed in that one instead, within a
minute, or press Allow in the tab for the number that your window shows.

## Language and style

TypeScript ESM with `module: NodeNext`, so relative imports carry a `.js`
extension even from `.ts` sources. `exactOptionalPropertyTypes` is on, which is
why you will see `...(x === undefined ? {} : { x })` instead of `x: x ?? undefined`.

Comments here explain why a decision was made, at length, in prose. They document
the alternative that was rejected and the failure that motivated the choice. Match
that voice. A comment restating what the next line does is noise; a comment saying
why the next line is not the obvious thing is the point.

## Traps that have cost time

**Backticks inside the migrations template literal.** `src/jobs/db.ts` holds the
schema in a JS template literal. A backtick in a SQL comment inside it terminates
the string and the build fails with a confusing `TS1005`. This has happened twice.
Reword instead of escaping.

**The placeholder regex is shared.** `src/draft/placeholders.ts` exports
`PRINTF_PLACEHOLDER` and `BRACE_PLACEHOLDER`. `src/audit/rules/text.ts` imports
them. It used to keep a verbatim copy, and the two drifted. Do not reintroduce a
second definition. The flag set deliberately omits printf's space flag, because
a percent sign followed by a space is ordinary English UI copy.

**Some caches invalidate themselves and some do not.** `auditSrcHash` in
`src/jobs/hash.ts` hashes the rendered rule hints, so changing what a rule reports
changes the key and stale verdicts are never served. Draft keys are source-only
and path-independent, so a file re-downloaded under the same name reuses its
drafts. Before writing an invalidation step, check whether the hash already covers
what changed.

**A cache key must cover everything the prompt renders.** If you add something to
a prompt, add it to the hash in the same commit.

## Semantics worth knowing

**How a run ended is not the same as that it ended.** `state` says only that a run
is terminal. `ended` says which: `stopped` by the operator, `failed` on a throw
or when the run gave up by itself (several failed batches in a row, or a used
quota of the draft engine), `abandoned` when the reaper found the process gone.
Stopping part way to look at the output and resuming later is ordinary use, and its work is cached, so it must never be
counted beside a crash. `ended` is NULL on rows written before the column
existed, and those are deliberately not counted as faults.

**`byRule` and `byGroup` answer different questions.** `byRule` counts a rule
firing over flagged entries, so an entry both a rule and the model caught appears
twice. `byGroup` counts repaired entries, once per entry per group, so it can be
stated in the same sentence as the repair count without contradicting it.

**A `.po` carries no review status.** GlotPress marks only `fuzzy`. Waiting,
current and changes-requested are properties of the server, not the file, so a
downloaded catalogue cannot be scoped to a subset after the fact. The export URL
filter is what decides it: `--get waiting` exports `?filters[status]=waiting_or_fuzzy`.

**Fuzzy entries are overwritten unconditionally** on a translate pass. That is the
one data-loss path in the round trip, and the cache has no memory of a human
having rejected a draft.

## Testing

Vitest. `test/` mirrors `src/`. TUI tests use `ink-testing-library` through
`test/tui/helpers.ts`, which has the key codes, a `tick`, and summary factories.
Ink wraps output to the terminal width, so assert against a whitespace-normalised
frame rather than a raw substring that spans a wrap.

**No test reaches the network.** `test/setup/no-network.ts` refuses every
connection that leaves the computer, in the test and in each node process it
starts, and fails the test that tried. Most of what asks here takes a failure
for an answer and says nothing, so the refusal alone would hide it. Hand in a
stand-in: `main()` on a terminal wants `checkUpdate` and `checkGlossary`. It
does not see programs that are not node, worker threads, UDP, or a child whose
`NODE_OPTIONS` the test replaces; its header has the list.

Write the failing test first and run it to see it fail. A test added after the
code, that passes on its first run, has proved nothing.

Adding a required field to `ReviewSummary` breaks the factories in
`test/tui/helpers.ts` and `test/cli/main.test.ts`. Typecheck will find them.

## Git

Commit messages are an imperative sentence describing the behaviour change, with
a body explaining why it was worth changing. No conventional-commits prefixes, no
bullet summaries of the diff. Look at recent history before writing one.

`app/CHANGELOG.md` follows Keep a
Changelog and is deliberately terse: one line per entry, three at the very most,
saying what changed and nothing about why. The prose voice belongs in the commit
message, which is where anyone wanting the reasoning is sent.

Changelog lines are written under `## [Unreleased]` when work is merged, not at
release time. A release only moves them under a dated heading.

**"What's new" lines go in the same commit.** When a change is something a TUI
user would notice, add a line under `unreleased` in `src/tui/whats-new.ts`,
written for them rather than for the changelog: it is what the home screen
shows once after the update. The release renames `unreleased` to the version
it cuts, as it moves the changelog's heading. Most patches have none.

`npm run release -- <patch|minor|major>` is the whole release: it refuses on a dirty
tree or a running job, typechecks, tests, runs the website's demo snapshot,
bumps, cuts the changelog and "What's new", typechecks and tests the cut tree
again, builds and commits, then ships through
`scripts/ship.mjs`. Shipping asks once, then pushes main, waits for CI, tags,
pushes the tag (`.github/workflows/release.yml` publishes to npm with trusted
publishing and makes the GitHub Release) and runs `deploy.sh`. It resumes from
what has already happened, so `npm run ship` carries on after a failure. An
agent runs the release with `--no-ship` and leaves shipping to the maintainer:
it publishes and deploys, which are theirs to start. The size is the
caller's call: major when the release breaks something a user relies on (a
removed command, key or flag, a rules-file schema bump, a config format
change), minor when the next run behaves differently for someone already
using the tool (a new command, key, provider or rule, different output or
requester wording, or anything that moves `configHash` or an engine id and so
prunes the verdict cache, which also gets its own changelog line), patch for
the rest. When it is a coin toss between minor and patch, take minor.

`polyglots --version` reads `package.json` at run time, so after a refused build
it reports the new version while running the old code. It is never evidence
that `dist/` is current.

## Local notes

A maintainer's own working notes, if they keep any, live in `CLAUDE.local.md`
beside this file. It is git-ignored and imported here, so it is read when it
exists and skipped when it does not.

@CLAUDE.local.md
