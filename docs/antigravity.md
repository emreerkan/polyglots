# Reviewing with antigravity

polyglots can use Claude Code (`claude`), the Antigravity CLI (`agy`) or the
Codex CLI (`codex`) as the agent that judges translations. Antigravity needs
two changes to its own configuration, made once, before it can review.
polyglots can make them for you; this page says how, what they are, and how
to make them yourself.

You need the Antigravity CLI itself first: the `agy` command, installed and
signed in as [below](#install-it). The Antigravity and Gemini desktop apps do not
include it. The app's setup wizard can install it and open the sign-in for you, and
`polyglots doctor` prints the commands when antigravity is your reviewer.

When it is set up, switch to it from the menu, or:

```
polyglots config set reviewProvider antigravity
```

## Install it

On Windows, in PowerShell or Command Prompt:

```
powershell -ExecutionPolicy ByPass -c "irm https://antigravity.google/cli/install.ps1 | iex"
```

On macOS or Linux, in a terminal:

```
curl -fsSL https://antigravity.google/cli/install.sh | bash
```

Then open a new terminal window and sign in with your Google account:

```
agy login
```

Other ways to install it are on
[Antigravity's own page](https://antigravity.google/docs/getting-started).

## Why antigravity needs setup

During a review the agent may look things up through three tools polyglots
provides: the glossary, your translation memory, and translate.wordpress.org's
consistency data. It may use nothing else: no shell, no files, no web.

Claude is told this on every run, so it needs nothing from you. Antigravity
reads its tools and its permissions from its own configuration, which it
shares with your own antigravity sessions. So the tools are registered with
it, and allowed.

**Without this, a review still starts and fails every batch.** Each tool call
is denied, and the error polyglots reports quotes antigravity's message about
the missing permission.

## Let polyglots set it up

polyglots makes both changes for you, but only when you choose it.

**In the app.** Choose Google in the setup wizard's AI step, or on
**Configuration › Check AI agents**. The screen says that polyglots will
connect to Antigravity, and enter does it. When Antigravity is not installed
or not signed in, the app does those first: it asks before it installs
anything, and the sign-in opens in your browser.

**On the command line.** Run setup for your locale (`de` here stands for
yours):

```
polyglots setup --locale de --provider antigravity
```

It prints the changes antigravity still needs and asks
`Make these changes now? [y/N]`. To say yes without being asked, for a script
or an AI agent that has shown you the changes, add `--configure-agent`:

```
polyglots setup --locale de --provider antigravity --configure-agent
```

`--yes` alone does not make these changes. It answers setup's download
question, and these are changes to antigravity's files, which your own
antigravity sessions read too. Without a yes, setup prints the changes and
makes none; `setup --json` gives them as `fixSteps`.

What polyglots changes, and what it leaves alone:

- It registers the tools by running `agy mcp add`, with your Node and your
  polyglots installation filled in. It never edits
  `~/.gemini/config/mcp_config.json` itself, since other Gemini tools share
  that file.
- In `~/.gemini/antigravity-cli/settings.json` it adds only the missing allow
  rules for the three tools. It keeps a copy of the file as it was beside it
  (`settings.json.polyglots-bak-<time>`) and changes nothing else: not your
  `deny` rules, not `toolPermission`. It refuses a file it cannot read as
  JSON, and creates the file when there is none.
- It does not register a Node that only exists while one terminal is open
  (see the note on version managers below). It says so, and you register
  the tools yourself with a stable path.

The tools are registered once, for every locale: each run tells them its own.
Earlier versions put one locale into the registration, and every lookup then
answers in that one. Setup, `polyglots doctor` and the app say when yours has
one, and register the tools again without it.

## Set it up yourself

If you prefer to make the changes by hand, run
`polyglots setup --locale de --provider antigravity` and answer no, or run
`polyglots doctor`. Both print the two changes with every
path filled in for this machine. Copy them as printed: the commands work in
Terminal, PowerShell and Command Prompt alike. The rest of this section says
what they are.

### 1. Register the polyglots tools

Antigravity starts the tools from polyglots' installed files, so polyglots
must be installed (`npm install -g polyglots`) rather than run with npx.

The command needs two paths. These two commands print them, in any terminal:

```
node -p "process.execPath"
npm root -g
```

The first is your Node. The second is the folder npm installs into; the
tools are in `polyglots/dist/mcp/server.js` inside it. Put both in the
command, each in double quotes, all on one line. On macOS or Linux it looks
like this:

```
agy mcp add polyglots "/usr/local/bin/node" "/usr/local/lib/node_modules/polyglots/dist/mcp/server.js"
```

On Windows, in PowerShell or Command Prompt:

```
agy mcp add polyglots "C:\Program Files\nodejs\node.exe" "C:\Users\you\AppData\Roaming\npm\node_modules\polyglots\dist\mcp\server.js"
```

- Do not add a locale. Each run passes its own, and one in the registration
  would win over it. In your own antigravity sessions the tools use your
  `defaultLocale`.
- If you use a Node version manager (nvm, fnm, asdf), the Node path may be
  one that only exists while that terminal is open. Use the stable path of
  the Node installation instead; with fnm it is
  `~/.local/share/fnm/node-versions/<version>/installation/bin/node`.
- The registration keeps both paths as they were. If either stops existing,
  because Node was upgraded or removed, or polyglots was moved or installed
  somewhere else, run the command again. Antigravity says nothing when it
  cannot start the tools: every review runs without the glossary, the
  translation memory or the wordpress.org lookups, and some batches fail
  when the model tries a shell command in their place.

Check it with `agy mcp list`.

### 2. Allow the three tools

Antigravity refuses any tool it cannot ask you about, and a review runs
headless, where it can never ask. Add these rules to
`~/.gemini/antigravity-cli/settings.json` (on Windows,
`%USERPROFILE%\.gemini\antigravity-cli\settings.json`), and change nothing
else in it. If the file does not exist, create it with exactly this:

```json
{
  "permissions": {
    "allow": [
      "mcp(polyglots/glossary_lookup)",
      "mcp(polyglots/consistency_lookup)",
      "mcp(polyglots/tm_lookup)"
    ]
  }
}
```

If it exists, add the three strings to its `permissions.allow` list, keeping
what is already there. Each tool must be named; a server-wide
`mcp(polyglots)` does not work. A pattern such as
`mcp(polyglots/(glossary|consistency|tm)_lookup)` also works; each part is
matched as a whole regular expression.

**Allow these three and nothing more.** The text a review reads comes from
contributors, so the agent reading it must not be able to run commands or
write files. Antigravity occasionally asks for a shell anyway, to count the
entries it was given or to look around a directory. Being refused is the
right outcome, and a refused batch is retried. Do not add `command(...)`
rules to stop the refusals, and do not run antigravity with
`--dangerously-skip-permissions`: either hands a shell to a process reading
untrusted text.

## If you use `always-proceed`

The allow rules above only matter while antigravity asks before other tools.
With `"toolPermission": "always-proceed"` in the same file, it runs commands
and writes files without asking, during a review too, and a string in the
file under review can tell it to run one. `polyglots doctor` says so when
this is the case.

polyglots limits what that can do, but cannot stop it:

- Each call starts in an empty folder of its own, which is removed when the
  call ends. Files the agent writes there never reach the folder you
  reviewed in.
- Antigravity runs in its terminal sandbox (`--sandbox`). A command the
  sandbox refuses can still be run outside it on the model's request, and
  `always-proceed` grants that request without asking.

To block it, add deny rules. Deny rules apply in every mode. polyglots never
adds them for you, since they change your own sessions too:

```json
{
  "permissions": {
    "allow": [
      "mcp(polyglots/glossary_lookup)",
      "mcp(polyglots/consistency_lookup)",
      "mcp(polyglots/tm_lookup)"
    ],
    "deny": ["command(*)", "write_file(*)"]
  }
}
```

The file is antigravity's own, not one for polyglots alone, so these rules
also block commands and file writes in your own antigravity sessions. If
that is not what you want, set `toolPermission` back to `request-review`,
the default. A review needs nothing from it beyond the three allow rules.

## Check it

```
polyglots doctor
```

`doctor` reads the settings file and the tool registration, without sending
a prompt. It names any rule that is missing, a registration made for another
locale, and a registered path to Node or to polyglots that no longer exists,
and prints the commands that fix them. It also asks agy whether you are
signed in and prints the quota left in each group, as
`quota: <group> <n>% left (<limit>, resets <time>)`; see
[sign-in and quota](#sign-in-and-quota). Then review a small file:

```
polyglots config set reviewProvider antigravity
polyglots review small-file.po
```

## Sign-in and quota

A signed-out agy does not fail. Asked to review, it prints a Google sign-in
link and waits a minute for a code nobody types, and a review would do that
once for every attempt at every batch. A quota that has run out fails batches
with nothing on screen to say why. So before the first batch, polyglots asks
agy two things:

1. `agy models`, which never prompts, says whether you are signed in, and
   whether the model you chose in polyglots is still there.
2. Only when it said yes, `agy -p /usage` gives the quota left in each group
   of models. It is never run otherwise, because signed out it is the command
   that starts the sign-in.

The quota is reported by group, not by model, so the model of the
run is matched to its groups: a Claude or GPT model to "Claude and GPT
models", a Gemini model to "Gemini Models" and to any group that names its
family, such as "Gemini 4 Argon". The lowest of those counts.

On the command line the check starts with `review`, `translate` or `fetch`,
beside reading the file, and the run waits for it at most 10 seconds before
the first batch. In the app it runs in the background when the app opens and
when you switch to antigravity, and the header shows the result, for example
`antigravity · Gemini 4 Argon · 90% weekly`, or
`signed out: run agy login to sign in`. A run started within 5 minutes of the
last check uses that result. After a batch is given up the quota is read
again, so the [run log](review.md#run-logs-and-debug-mode) says whether it
ran out part way.

What the messages mean:

- **`antigravity is signed out. Run agy login to sign in, then start again.`**
  Run `agy login` in a terminal and sign in. The run stopped
  before its first batch, so nothing was spent, and in a batch of files no
  further file was started. The exit code is 1.
- **`antigravity no longer offers the model <model>.`** The model that
  `antigravity.model` names is gone from `agy models`. The run stopped before
  its first batch. Choose another, or remove the choice with
  `polyglots config set antigravity.model ""`.
- **`antigravity has no quota left for <model> (<group>: 0%, resets <time>).`**
  The run stopped before its first batch. Start it again after the reset
  time, or choose a model from another group.
- **`antigravity quota is low for <model>: <group> <n>% left.`** Below 10%.
  A warning only; the run goes on, and may still run out part way.
- **No message.** Either agy answered and all is well, or its answer could not
  be read: agy is missing, took longer than its time limit, or printed
  something this version of polyglots does not recognise. An answer that
  cannot be read never stops a run.

A run stopped by this check ends as stopped, not failed, so it is not counted
as a fault and offers no [problem report](usage-statistics.md#problem-reports).

## Good to know

- **The model is antigravity's, unless you choose one.** Without a choice,
  the model in antigravity's own `settings.json` applies. To choose one for
  polyglots only, take an id from the first column of `agy models`:

  ```
  polyglots config set antigravity.model gemini-4-hydrogen-low
  ```

  An empty value removes the choice. The model decides how long a review
  takes: a low effort can be ten times faster than a high one. It is recorded
  with each verdict, so another model reviews again rather than reusing what
  the previous one said. The model you used already keeps its verdicts,
  whether you choose it here or in antigravity.
- **Verdicts are kept per agent.** Switching between claude and antigravity
  reviews a file again. The two do not always agree, and each one's verdicts
  are kept separate.
- **Other tools you registered are visible to it.** Antigravity cannot be
  limited to one tool server per run, so any other server registered with it
  is also reachable during a review. Keep its list short.
- **Batch size.** Antigravity calls its tools one at a time, so small batches
  cost more round trips per entry. polyglots warns below 25.
