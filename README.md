# polyglots

Review a locale's submissions in minutes, not evenings.

polyglots checks and translates WordPress `.po` files for translate.wordpress.org
locale teams. It runs deterministic checks on every string, asks an AI agent to
judge what a rule cannot, writes the repairs into a file you open in your `.po`
editor, and drafts translations from your translation memory, your glossary and
a machine translation engine.

Documentation: https://ada.tools/polyglots/docs/

## What it does

- **Review a submission.** Every string is checked for placeholders, HTML,
  plural forms, whitespace, escaping, punctuation, glossary terms, your
  locale's rules and consistency with approved translations. An AI agent
  judges the findings a rule cannot settle. The entries that need work are
  written to a `-problems.po` file, already repaired where the fix is
  mechanical, with a short message you can post back to the contributor, or
  a whole reply filled in from your locale's template. Mark a folder of
  submissions and review them in one run, with a reply ready for each
  contributor.
- **Translate.** Pending entries are filled from translation memory first,
  then drafted by DeepL, OpenAI or a local model, and reviewed by the agent
  before they are written.
- **Fetch from translate.wordpress.org.** Download waiting, untranslated or
  approved strings for themes and plugins and review or translate each project.
- **See your work.** A statistics page served on your own machine: submissions
  reviewed, what was flagged, projects, and a share image.
- **The web interface.** Open polyglots from its shortcut, or run
  `polyglots serve --open`, to set it up, review, translate and fetch in your
  browser, with no terminal. It runs on your own computer, and a run goes on when
  you close the window. It is for a computer that one person uses. See
  [the guide](https://ada.tools/polyglots/docs/web/).
- **Interactive mode.** Run `polyglots` with no arguments for a full-screen
  menu with a setup wizard, help on every screen and live progress. Everything
  it does is also a command, for scripts and automation.
- **For plugin and theme developers.** `polyglots lint ./my-plugin` lists
  the source strings translators cannot get right, such as a placeholder with
  no translators comment or a sentence glued together in code, with exit
  codes and GitHub annotations for CI.

Nothing is uploaded to translate.wordpress.org. You import the results
yourself.

## Requirements

- Node.js 24 or newer. The installer brings its own.
- For AI review, one of these. The setup wizard can install and connect the
  first three:
  - [Claude Code](https://claude.com/claude-code), signed in;
  - Antigravity's `agy` CLI, signed in;
  - OpenAI's `codex` CLI, signed in;
  - a local model server (Ollama, LM Studio, llama.cpp or vLLM).
- For machine translation drafts, optionally a DeepL or OpenAI API key, or the
  same local model server.

None of these is required: choose No AI in setup and every mechanical check
still runs, with nothing sent to a model.

`polyglots doctor` reports which agents are installed and signed in, without
sending a prompt. `polyglots models` lists local model servers and the models
they hold.

## Install

On macOS and Linux:

```
curl -fsSL https://ada.tools/polyglots/install.sh | sh
```

On Windows, in PowerShell or Command Prompt:

```
powershell -ExecutionPolicy ByPass -c "irm https://ada.tools/polyglots/install.ps1 | iex"
```

Either brings the Node.js that polyglots runs on, and opens polyglots in your
browser when it is done. The same line updates it.
[Install](https://ada.tools/polyglots/docs/install/) has the steps, and how to
remove it. With Node.js 24 or newer, npm works too:

```
npm install -g polyglots
```

From a checkout instead:

```
git clone https://github.com/emreerkan/polyglots.git
cd polyglots/app
npm ci
npm run build
npm link
```

## First run

In your browser, the same as the shortcut:

```
polyglots serve --open
```

Or in the terminal:

```
polyglots
```

Either way, the setup asks for your locale, your review agent (or No AI), a draft
engine and its key. It can install the agent and open its sign-in for you. It
then downloads your locale's glossary from translate.wordpress.org. Its last
question is whether to share anonymous usage totals; the answer is no unless
you say yes. Every step can be skipped and changed later in the settings.

The same from the command line:

```
polyglots config set defaultLocale de
polyglots glossary sync
polyglots review plugin-de.po
polyglots translate theme-de.po
```

Both take several files at once; `review a.po b.po --parallel 2` reviews them
as one batch.

There is no default locale. `review` and `translate` also accept `--locale`,
or read the file's `Language` header when nothing else names one.

## Where your data lives

- `~/.config/polyglots/`: settings (`config.json`), API keys (`.env`, readable
  by you only), your locale rules and your reply templates.
- `~/.local/share/polyglots/polyglots.db`: translation memory and glossary.
  It is built from your imports and cannot be rebuilt from anything else, so
  back it up.
- `~/.local/share/polyglots/jobs.db`: run history and caches. Deleting it
  costs a re-review, nothing more.

Set `POLYGLOTS_HOME` to keep everything under one other directory.

## Network calls

polyglots talks to translate.wordpress.org (glossaries, project downloads and
approved translations for consistency checks), to
[polyglots-data](https://github.com/emreerkan/polyglots-data) on GitHub
(published translation memories, locale rules and the list of projects), and to
the services you choose:
your review agent, and DeepL, OpenAI or your local model server for drafts.
The name you type to find a project in Fetch goes to api.wordpress.org, and so
does a name that `polyglots fetch` does not find, to suggest what you meant.
If you opt in to [usage statistics](https://ada.tools/polyglots/docs/usage-statistics/),
a weekly count of strings reviewed goes to ada.tools/polyglots; it is off
unless you turn it on. Once a day, polyglots asks registry.npmjs.org for its
latest version number, to say when an update is out; turn that off with
`polyglots config set updateCheck off` or `NO_UPDATE_NOTIFIER=1`.
`polyglots lint` downloads WP-CLI from GitHub once, and only when no `wp`
command is installed. The setup downloads an agent from its maker when you ask it
to, and a problem report is sent only when you say yes to it. Nothing else.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Contributors

Thank you to everyone who has improved polyglots:

- [Kamran Abdul Aziz](https://github.com/ekamran):
  - sentence marks and full stops of every script [#21](https://github.com/emreerkan/polyglots/pull/21), [#32](https://github.com/emreerkan/polyglots/pull/32)
  - text encoding, nuktas and harakat [#24](https://github.com/emreerkan/polyglots/pull/24), [#41](https://github.com/emreerkan/polyglots/pull/41), [#75](https://github.com/emreerkan/polyglots/pull/75)
  - plural forms and their placeholders [#46](https://github.com/emreerkan/polyglots/pull/46), [#72](https://github.com/emreerkan/polyglots/pull/72)
  - fewer false `lint` findings, and new advice [#77](https://github.com/emreerkan/polyglots/pull/77), [#79](https://github.com/emreerkan/polyglots/pull/79), [#80](https://github.com/emreerkan/polyglots/pull/80), [#81](https://github.com/emreerkan/polyglots/pull/81)
  - the statistics page in Hindi [#78](https://github.com/emreerkan/polyglots/pull/78)
- [Mayank Majeji](https://github.com/mayankmajeji):
  - core, meta and app projects in `fetch` [#101](https://github.com/emreerkan/polyglots/pull/101)
  - approved strings in `fetch`, reviewed again [#129](https://github.com/emreerkan/polyglots/pull/129)
  - fewer false glossary findings, and `glossaryForms` [#95](https://github.com/emreerkan/polyglots/pull/95), [#102](https://github.com/emreerkan/polyglots/pull/102), [#106](https://github.com/emreerkan/polyglots/pull/106)
  - what the memory may settle or repair [#94](https://github.com/emreerkan/polyglots/pull/94), [#104](https://github.com/emreerkan/polyglots/pull/104)
  - web addresses kept as they are [#96](https://github.com/emreerkan/polyglots/pull/96)
  - which Node.js is needed when it is too old [#97](https://github.com/emreerkan/polyglots/pull/97)
- [goooseby](https://github.com/goooseby):
  - the project path in fetched `.po` files [#116](https://github.com/emreerkan/polyglots/pull/116)
- [Yousaf Nasurullah](https://github.com/YousufJumani):
  - a clear message for a file with no header [#119](https://github.com/emreerkan/polyglots/pull/119)

## License

MIT. See [LICENSE](LICENSE).
