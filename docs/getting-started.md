# Getting started

polyglots reviews and translates WordPress `.po` files. It is written for the
people who look after a locale on translate.wordpress.org: it checks the
strings contributors submit, repairs what it can, and drafts the strings
nobody has translated yet. Every result is a `.po` file you read in whatever
editor you use for them (Poedit, Lokalize, Virtaal, a text editor) before
anything goes back to GlotPress. polyglots never uploads anything
to translate.wordpress.org; see [what leaves your machine](#what-leaves-your-machine).

## Install Node.js

polyglots runs on Node.js 24 or later. Node.js includes `npm`, the command
that installs polyglots. To see whether you have it, run `node --version` in
a terminal. If it prints v24 or higher, go to [Install](#install).

**Windows.** Open the Start menu, type PowerShell and open it. Then run:

```
winget install OpenJS.NodeJS.LTS
```

If `winget` is not found, download the Windows Installer (`.msi`) of the LTS
version from [nodejs.org](https://nodejs.org/en/download) and run it.

**macOS.** If you use [Homebrew](https://brew.sh), run:

```
brew install node
```

Otherwise download the macOS installer (`.pkg`) of the LTS version from
[nodejs.org](https://nodejs.org/en/download) and run it.

**Linux.** Follow [nodejs.org](https://nodejs.org/en/download). Your
distribution's own package may be older than version 24.

Then open a new terminal window, because the old one does not know the new
commands, and check both:

```
node --version
npm --version
```

### If Windows says "running scripts is disabled on this system"

Windows PowerShell blocks scripts by default, and `npm` and `polyglots` are
started by small scripts. Allow them for your Windows user:

```
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

Scripts on your computer can then run; scripts downloaded from the internet
still need a trusted signature. If you do not want to change this, use
Command Prompt instead of PowerShell: it does not have this limit.

### If `npm install -g` fails with `EACCES`

On macOS and Linux, npm may try to install into a system folder you cannot
write to. Do not use `sudo`. Give npm a folder of your own, then open a new
terminal window and install again. On macOS:

```
npm config set prefix ~/.local
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zprofile
```

On Linux, use `~/.profile` instead of `~/.zprofile`, and sign out and in
again.

## Install

With [Node.js](#install-nodejs) in place:

```
npm install -g polyglots
```

Or run it without installing:

```
npx polyglots
```

That installs polyglots, and for a review it is half the job. A review is
judged by an AI agent's command-line tool, which you install and sign in to
yourself: Claude Code (`claude`) for a Claude account, the Antigravity CLI
(`agy`) for a Google account, or the Codex CLI (`codex`) for a ChatGPT
account. The desktop apps (Claude, Antigravity, Gemini, ChatGPT) do not
include it, so having the app is not enough. Antigravity also needs its own
[setup](antigravity.md), which polyglots can make for you. `--no-ai` and
`polyglots lint` need no agent at all.

You do not need to do these steps yourself. The app's setup wizard lists
the AIs by account; choose yours, and it installs the agent after asking,
opens the sign-in in your browser and connects it. On the command line, `polyglots setup` says what is missing and `polyglots doctor`
prints the commands for your reviewer. An agent's command
works only in a terminal window opened after its install, so open a new one to
sign in.

Then run `polyglots` with nothing after it. That opens the interactive app,
which walks you through the setup below in a wizard and does everything else
with the arrow keys and enter: see [The interactive app](interactive.md).

From the command line, one command does the wizard's work:

```
polyglots setup --locale <code>
```

It saves the locale, checks the reviewer, syncs the glossary, and fetches the
translation memory and the locale rules when polyglots-data has them. It asks
before the memory download; `--yes` answers for you, and `--json` prints the
result for a script or an AI agent to read (see [polyglots for AI
agents](agents.md)). Run it again at any time: it does only what is still
missing. It exits 0 when a review can start, 1 when it cannot.

The rest of this page does each step on its own, which suits scripts and
scheduled jobs. Every screen in the app has a command behind it, so anything
you do there can also be scripted.

## Choose a reviewer

A review or a translation is judged by an AI agent that runs on your machine:
the [Claude Code](https://claude.com/claude-code) CLI (`claude`, the default),
the Antigravity CLI (`agy`) or the Codex CLI (`codex`). polyglots runs the
agent for you. It does not call a model API itself, so the agent uses
whichever account it is already signed in to.

Check which agents are installed and ready:

```
polyglots doctor
```

`doctor` sends no prompt. `polyglots doctor --live` also sends one short
prompt to each agent, which counts as a request on a metered plan.

Claude Code and Codex need only an install and a sign-in; see
[Claude Code](claude.md) and [codex](codex.md). To use antigravity, follow
[its setup](antigravity.md) first. To review or draft with
a model on your own machine, see [local models](local-models.md).

## Set your locale

polyglots has no default locale. Set yours once (`de` here stands for
yours):

```
polyglots config set defaultLocale de
```

Any WordPress locale works: `de`, `de_DE`, `pt-br`, `nl_NL_formal`. `review`,
`translate`, `fetch`, the `glossary` and `tm` commands and the `config`
commands for proper nouns also take `--locale` for a single run; the `rules`
commands take the locale as an argument. A command that needs a locale and has none stops and says so.

`review` and `translate` can also go without one: a file exported from
GlotPress names its language in its header, and when every file given names
the same one, and translate.wordpress.org has a single translation set for it,
that is the locale used, and the run says so. A language with several sets,
such as German with its formal variant, needs the locale named.

Then fetch your locale team's rules, if it has published them:

```
polyglots rules fetch
```

They say which language checks apply to your locale (capitalization,
apostrophes, number formats) and add the team's common mistakes. Without a
rules file, only the universal checks run. See
[Locale rules](locale-rules.md) for what the command shows before it writes.

## Download the glossary

A review checks every string against your locale's glossary from
translate.wordpress.org, and refuses to start without one. Download it once,
and again whenever your team changes it:

```
polyglots glossary sync
```

## Review a submission

In GlotPress, filter the project by Waiting and export "only matching the
filter" as `.po`. The file itself carries no review status, so the filter is
what makes it the submission. Then:

```
polyglots review wp-plugins-example-stable-de.po
```

polyglots writes `wp-plugins-example-stable-de-repaired.po` beside it. It
holds only the entries that needed work, with the repairs already made, and
each one carries a note saying what was wrong. Everything else is approvable
as it stands. The run also prints a message you can post to the contributor.
See [Reviewing submissions](review.md).

## Translate untranslated strings

Export the untranslated strings, then:

```
polyglots translate wp-plugins-example-stable-de.po
```

The file is filled in place. Entries polyglots is unsure of are marked fuzzy
for you to check. Drafting needs a DeepL or OpenAI key, or a local model. See
[Translating](translate.md).

## Or let it fetch for you

`fetch` downloads the exports from translate.wordpress.org itself, then
reviews or translates each one:

```
polyglots fetch --get waiting example-plugin another-theme
polyglots fetch --get untranslated example-plugin
```

Names are slugs, `wp-plugins/<slug>` (with a sub-project after it if you
want one) or `wp-themes/<slug>`, or translate.wordpress.org URLs. Core, meta
and app projects go by their path: `wp/dev`, `wp/dev/admin`, `meta/forums`,
`apps/ios/dev`. A core release such as `wp/dev` brings all its parts that have
strings to get: Administration, Network Admin, and Continents & Cities, each as
a file of its own. Any other path, `wp/dev/admin` included, fetches that project
only. If a project is not found, `fetch` suggests ones with a similar name.
A list can also be piped in, one per line. The files land in the folder you run it from. Pass
`--out-dir` for another folder once, or set one for every fetch with
`polyglots config set fetchDir ~/translations`.

A plugin brings its readme too, as a file of its own, when the readme has
strings to get: the readme is part of what a contributor submits, and it is
what the plugin directory shows first. Of `dev-readme` and `stable-readme`,
the one with more strings is taken, `stable-readme` on a tie. `--no-readme`
fetches the code only, and a URL that names one sub-project fetches only
that one.

## Stop, pause, resume

A long run can be paused with `p`, resumed with `r`, and stopped with `q`.
Each takes effect after the batch in progress, so nothing already paid for is
lost. Running the same command again carries on where it stopped: every
verdict and draft is cached, so only the entries that were not reached are
sent again. `--fresh` ignores the cache.

## Where your data lives

| What | Where |
|---|---|
| Settings | `~/.config/polyglots/config.json` |
| API keys | `~/.config/polyglots/.env` |
| Translation memory and glossary | `~/.local/share/polyglots/polyglots.db` |
| Run history and caches | `~/.local/share/polyglots/jobs.db` |

Set `POLYGLOTS_HOME` to keep all of it under one folder instead. These files
are never uploaded. The translation memory is built from your own imports and
is the one file worth backing up: `jobs.db` can be deleted, at the cost of
re-reviewing.

## Removing a locale's data

`polyglots locale list` shows each locale that holds something: its glossary
entries, your local glossary edits when there are any, its translation
memory, whether it has a rules file, and its cached drafts and verdicts.

```
polyglots locale remove de
```

deletes all of that for one locale, and its consistency cache, after it
shows every count and asks.
Add `--yes` to skip the question; it is required when stdin or stderr is not
a terminal. The memory is deleted with no copy taken, so back up
`polyglots.db` first if you may want it again. Run history and reply templates
stay. Removing your default locale unsets it. The command refuses while a
review or translate is running, and when it cannot read `jobs.db` to tell.

## What leaves your machine

polyglots uploads nothing to translate.wordpress.org. Text does leave the
machine in three ways:

- **Reviewing** sends each batch of strings, with its glossary terms and
  memory matches, to the agent you review with, and so to its model provider
  (Anthropic for Claude, Google for Antigravity, OpenAI for Codex).
- **Drafting** sends source strings to DeepL or OpenAI.
- **Lookups** query translate.wordpress.org for the glossary, the exports and
  consistency data.
- **Usage totals**, only if you turn them on: a weekly count of strings
  reviewed, drafted and repaired, with no names, strings or locale. See
  [Usage statistics](usage-statistics.md).

With a [local model](local-models.md) for both drafting and reviewing, or
with [No AI](#using-polyglots-without-ai), the strings stay on your machine;
only the translate.wordpress.org lookups remain.

Claude is limited to polyglots' three lookups on every run, and cannot open
files or run commands. Antigravity's limits come from its own settings and
from whatever other tool servers you registered with it; see
[its setup](antigravity.md). Codex is held to them by the flags polyglots
passes it; see [codex](codex.md).

## Using polyglots without AI

polyglots works without any AI model or third-party service. Choose **No AI**
in the setup wizard, or run:

```
polyglots config set reviewProvider none
polyglots config set defaultDraftEngine none
```

With no review provider, `polyglots review` runs the rules only, exactly as
`--no-ai` does, and says so when it starts. The app's Review screen holds
"Skip AI checks" on, and `polyglots doctor` reports the mode rather than a
missing agent. The only network calls left are to translate.wordpress.org,
for the glossary and the consistency lookups, the daily checks for a newer
version on npm and a changed glossary (off with `polyglots config set
updateCheck off`), and the
weekly usage totals if you turned those on.

**What the rules check.** Placeholders (printf and `{brace}` forms), HTML
tags, the number of plural forms, leading and trailing whitespace and line
breaks, escaping, ampersands and apostrophes, punctuation at the end of a
string, number formats, title case, untranslated strings, glossary terms,
your locale's own rules and proper nouns, consistency within the file, and
consistency with your translation memory. Mechanical faults the rules can
fix, such as whitespace, are repaired and written to the `-problems.po` file
beside the submission. Everything else is noted there for you.

**What they cannot judge.** Whether a translation means what the source
means, reads naturally, suits the context a string appears in, or keeps the
right tone and register. A wrong word that is spelled correctly, a sentence
that drops a clause, or a term that is right in general and wrong for this
string all pass the rules. Findings the rules can only suspect, rather than
prove, are listed as "guesses" for you to decide; with AI review they would
be adjudicated for you.

**Translating without a draft engine.** `polyglots translate --draft-engine
none` fills every entry your translation memory already holds and leaves the
rest exactly as they were, telling you how many it left untranslated. No
machine translation is asked for and no AI review runs. If you keep a draft
engine such as DeepL but set no review provider, its drafts are written as
fuzzy entries for you to check, since nothing reviewed them.

## Next

- [The interactive app](interactive.md): the screens and every key.
- [Using polyglots without AI](#using-polyglots-without-ai): the rules alone.
- [Configuration](configuration.md): every setting and key.
- [Locale rules](locale-rules.md): teach the checks your team's conventions.
- [Command reference](https://ada.tools/polyglots/docs/commands/): every
  command and option, also in `polyglots --help`.
