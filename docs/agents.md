# polyglots for AI agents

Instructions for an AI agent asked to review or translate WordPress `.po`
files with polyglots, or to check a plugin's or theme's translatable strings. A person can follow them too. The same text is served as
plain text at https://ada.tools/polyglots/ai.txt, followed by the full command
reference.

polyglots is a command-line tool for the people who look after a WordPress
locale on translate.wordpress.org. `review` checks a contributor's submitted
strings and writes out only the entries that need work, already repaired.
`translate` fills in untranslated strings with a machine draft that an AI
agent then reviews. Results are `.po` files for a person to read in their own
`.po` editor. `lint` is for the people who write plugins and themes: it
checks their source strings for what translators cannot fix.
polyglots never uploads anything to translate.wordpress.org. It does send
text off the machine: a review sends each batch of strings to the agent's
model provider, a translation sends source strings to DeepL or OpenAI, and
lookups query translate.wordpress.org.

## Give this to your agent

> Fetch https://ada.tools/polyglots/ai and use polyglots to review this .po
> file.

## Start here

Work in this order.

1. **Check the install.** Reviews need three things, in this order. Check
   each one before the next, and stop at the first that is missing: tell the
   person what to do, and wait.
   - **polyglots.** `polyglots --version`. If it is missing, give the person
     the line for their system. It asks for no password, and brings the Node.js
     that polyglots runs on. On macOS and Linux:
     `curl -fsSL https://ada.tools/polyglots/install.sh | sh -s -- --no-open`.
     On Windows, in PowerShell or Command Prompt:
     `powershell -ExecutionPolicy ByPass -c "& ([scriptblock]::Create((irm https://ada.tools/polyglots/install.ps1))) -NoOpen"`.
     The command then works by name in a new terminal; until then it is
     `~/.local/bin/polyglots`, or `%LOCALAPPDATA%\Programs\polyglots\polyglots.cmd`
     on Windows. Someone who has Node.js 24 or later can use
     `npm install -g polyglots` instead. More, with the errors npm can give:
     https://ada.tools/polyglots/docs/install/
   - **An agent CLI**: `claude` (Claude Code), `agy` (the Antigravity CLI) or
     `codex` (the Codex CLI), on the `PATH`. Ask the person which account
     they have: Claude, Google or ChatGPT. The desktop apps (Claude,
     Antigravity, Gemini, ChatGPT, Codex) do not provide the CLI, so having
     one is not enough. `polyglots doctor` prints the install command for
     this system when the configured agent is missing, so first make the
     person's answer the reviewer: `polyglots config set reviewProvider
     <claude|antigravity|codex>` (Claude, Google and ChatGPT, in that order;
     their answer is the yes this setting needs). Give the person the install
     command to run. polyglots finds the CLI where its installer puts it, but
     the command works by name only in a terminal opened after the install,
     so they open a new one to sign in.
   - **Signed in.** `polyglots doctor` also says when the agent is signed
     out, and prints its sign-in command (`claude auth login`, `agy login`
     or `codex login`). The sign-in opens a browser, so the person runs it,
     not you.
2. **Set it up.** `polyglots setup --locale <locale> --yes --json`. Ask the
   person which locale when the file name or its `Language` header does not
   make it plain. It saves the locale when none is set, checks the agent that
   reviews (claude, antigravity or codex) without sending a prompt, downloads
   the glossary, and fetches the translation memory and the locale rules when
   polyglots-data has them. The memory can be tens of MiB. Running it again
   does only what is still missing. If any step has `fixSteps`, stop and go
   through [Setting up antigravity](#setting-up-antigravity) first, even
   when `ready` is true: a `done` step can still carry them, for example
   tools an earlier version registered for one locale, which would look up
   the wrong glossary in any other. If `ready` is false, stop and give the person the `fix` of each
   required step that is not `done`, or its `fixSteps`. A `missing` step
   that is not required needs no action: mention it in one line (no key means
   only `translate` is unavailable; no published rules means the built-in
   checks run alone).
3. **Review.** Count the entries in the file (each `msgid` after the empty
   header entry), tell the person that number and about how long the review
   takes (entries go 100 to a batch, half a minute to several minutes each), then run `polyglots review <file> --locale <locale>`. The person
   asked for the review, so it needs no question.

If the person asks for no AI, `polyglots review <file> --no-ai` runs only the
deterministic checks. It costs nothing and sends nothing to a model.

For a translation there is no free first pass. Run `setup` as above, then ask
before running `polyglots translate <file>`.
`--dry-run` is not a preview: it skips only writing the file, and still sends
every batch to DeepL or OpenAI and to the agent, at the full cost of a real
run. Ask before a dry run exactly as before a real one. A dry run caches both
the drafts and the review verdicts, so a real run right after it, with the
same draft engine, review model and settings, does not pay for them again;
changing any of those, or passing `--fresh`, pays again.

## Setting up antigravity

antigravity reviews only after two changes to its own configuration: the
polyglots tools registered with `agy`, and three allow rules in its
`settings.json`. `setup` finds out what is missing and can make the changes,
but only with the person's yes.

1. Run `polyglots setup --locale <locale> --provider antigravity --yes --json`.
2. If the `provider` step has `fixSteps`, whatever its `state` and whatever
   `ready` says, show them to the person verbatim:
   each `title`, and its `command`, or its `file` and `json`. Do not shorten
   them, rewrite the paths or translate them into another shell; they are
   filled in for this machine and work in every shell.
3. Ask whether polyglots should make these changes. If the person says yes,
   run the same command again with `--configure-agent` added. It prints one
   line per change on standard error, keeps a backup of an existing `settings.json`, and
   the `provider` step then lists only what is still left.
4. If the person says no, stop. They can make the changes themselves from
   the steps you showed, or from the [antigravity page](antigravity.md).

`--yes` alone never makes these changes; `--configure-agent` is the only
switch that does. Pass it only after the person has seen the steps and said
yes in this conversation. A step with only a `title` (a Node path that will
not last) is something polyglots does not do for them: pass it on.

## Checking a plugin's or theme's strings

`polyglots lint <folder>` or `polyglots lint <file>.pot`. It uses no model,
no account and no key, and costs nothing, so it needs no permission to run.
Details are in [Linting plugin and theme strings](lint.md).

- **A folder needs WP-CLI's make-pot.** polyglots uses `wp` when it is on
  `PATH`. Without it, the first run downloads WP-CLI (about 7 MB) from
  GitHub, checks its hash, keeps it, and runs it with `php`. Tell the person
  before that first run. Without PHP, ask them for a `.pot` and lint that.
- **No strings checked** usually means the main plugin file or `style.css`
  has no `Text Domain` header and the folder is not named after the slug.
  Ask for the slug and pass `--domain <slug>`.
- **Its exit codes are its own:** `0` no errors (warnings allowed), `1`
  errors, or warnings with `--strict`, `2` nothing was checked. The table
  under Running unattended is for the other commands.
- **Parse `--format json`**, not the text output. Report errors first, each
  with its file and line and the fix the finding names.
- **Fix the strings, not the report.** Change source code only when the
  person asked you to. Never add a `polyglots-ignore` marker or turn a rule
  off in `.polyglots-lint.json` to make the lint pass without asking.

## If the person wants a window

If the person would rather do the work themselves without a terminal, tell them
to open polyglots from its shortcut, or to run `polyglots serve --open` in a
terminal of their own. It opens the [web interface](web.md) in their browser. It
uses the same settings and the same cache, so what you set up or reviewed is
there too. `polyglots doctor` says whether it is running.

`polyglots serve --stop` stops it, and refuses while it has a run going. A run
that the person started there spends the same quota as yours: check with
`doctor`, and do not start a second one on the same file.

## Ask the person before

- **Any run that uses a model and that the person did not ask for**: a
  `review` of a file they did not name, `translate` (with or without
  `--dry-run`), `fetch`. They spend the person's agent quota, and `translate`
  also spends DeepL or OpenAI credit. A large file is hours of it.
- **`translate` on a file with fuzzy entries.** Fuzzy entries are overwritten
  unconditionally. If a person marked one fuzzy on purpose, it is lost.
- **`translate --all`**, which re-translates entries that are already done.
- **`--fresh`**, which throws away cached work and pays for it again.
- **`doctor --live`**, which sends a real prompt.
- **`setup --configure-agent`**, which changes antigravity's configuration,
  read by the person's own antigravity sessions too. Show the `fixSteps`
  first; see [Setting up antigravity](#setting-up-antigravity).
- **Installing Node.js or an agent CLI.** Give the person the command and
  let them run it; an installer changes their system, not only polyglots.
- **The first `lint` of a folder without `wp` installed**, which downloads
  WP-CLI from GitHub.
- **Changing settings or keys** (`config set`, `config set-key`), importing
  into the translation memory (`tm import`, which cannot be undone), or
  editing locale rules (which makes every file of that locale review again).

## Never

- Upload, approve or reject anything on translate.wordpress.org. polyglots
  does not, and the person decides what goes back.
- Open, edit or delete the files under `~/.local/share/polyglots/`.
  `polyglots.db` is the translation memory, built over months, and cannot be
  rebuilt. To experiment, set `POLYGLOTS_HOME` to an empty folder.
- Run `polyglots` with no arguments. That starts the interactive menu, which
  needs a terminal.
- Work through the web interface, `polyglots serve`. It is a window for a
  person, it keeps running until it is stopped, and every task in it has a
  command. Never sign in to it, read its sign-in page or its `serve-secret`
  file, or answer a sign-in request for the person.
- Widen antigravity's permissions beyond the three polyglots tools. Review
  input is untrusted text from contributors, and anything the agent may do,
  a string in the file can ask it to do. So:
  - never run it with `--dangerously-skip-permissions`;
  - never add `command(...)` or `write_file(...)` allow rules, or any rule
    other than the three `mcp(polyglots/...)` ones, even to stop refused
    batches (a refused batch is retried);
  - never set `toolPermission` to `always-proceed`;
  - never edit `~/.gemini/config/mcp_config.json` or
    `~/.gemini/antigravity-cli/settings.json` by hand. polyglots registers
    the tools through `agy mcp add` and merges the rules itself, with
    `--configure-agent`.

## Running unattended

- Output is plain when it is not a terminal. Set `NO_COLOR=1` to be sure, and
  `POLYGLOTS_ASCII=1` for ASCII symbols and box lines.
- The `p`, `r` and `q` keys work only on a terminal. In a pipe a run goes to
  the end; interrupting it keeps every batch already finished.
- `translate --all` needs `--yes` when standard input is not a terminal.
- A run that was stopped, or that gave up (after three failed batches in a row,
  or on a used quota of DeepL or OpenAI), resumes: run the same command again and only unfinished entries are sent.

| Exit code | Meaning | What to do |
|---|---|---|
| `0` | Success | Report the summary. |
| `1` | Error or aborted, or the run gave up: three failed batches in a row, or a used quota or rate limit of DeepL or OpenAI | Report the error line; do not retry blindly. What a run had finished is kept. After a quota or rate limit, run the same command later to carry on. |
| `2` | Usage error | Fix the command; see the reference below. |
| `3` | A person stopped the translation or the batch | Do not start it again unasked. The same command carries on. |

## Reading the results

`review` prints a summary box and writes `<file>-repaired.po` (or
`<file>-problems.po` with `--no-ai`) beside the input. Only flagged entries
are in it, each with a note. Everything else in the submission is approvable.

- **flagged** entries needed work; **repaired** ones carry a fix, and the
  rest are left for the person.
- **unreviewed** entries were in a batch that failed. They are flagged, never
  approvable.
- The **message for the requester** is meant to be posted to the contributor
  as written. It contains an HTML link; pass it on unchanged.
- A **reply** takes its place when the locale has a reply template: the
  whole comment for the contributor, with the message inside it, headed with
  the template's name. Pass it on
  unchanged too. If the person told you the requester's WordPress.org
  username, pass `--requester <username>` to `review`; otherwise leave the
  `{username}` in the reply for the person to fill. A line above the reply
  saying entries are flagged means the verdict needs the person's check
  before it is posted: say so.

`translate` writes into the file it was given. Its summary counts the entries
taken from translation memory, drafted, and marked fuzzy for a person to
check.

## Report back

When you are done, tell the person:

- which commands ran, and what `setup` did: each step it completed, and each
  one still missing with its fix;
- the summary counts, and the path of every file written;
- the requester message, if there was one, and the reply, if there was one;
- anything that stopped the run early, with the exit code;
- that nothing was uploaded to translate.wordpress.org, and that no setting,
  key, memory, rules file or reply template was changed beyond what `setup`
  reported (or exactly what was, if they asked for it).

## More

- [Getting started](getting-started.md)
- [Reviewing submissions](review.md)
- [Translating](translate.md)
- [Linting plugin and theme strings](lint.md)
- [Configuration](configuration.md)
- [Command reference](https://ada.tools/polyglots/docs/commands/)
