# The web interface

polyglots has a web interface: a window in your browser where you can set it
up, review a submission, translate a file and fetch work from
translate.wordpress.org. You need no terminal for any of it. The pages come
from polyglots on your own computer, not from a website, and no other computer
can open them.

It does most of what [the terminal app](interactive.md) does, with the same
settings, glossary and translation memory. You can use both, and change
between them at any time.

![A review in progress: batch 4 of 6, how many strings are approved and repaired so far, and the latest strings with their Turkish translations.](images/web-review-running.webp)

## Open it

[Install polyglots](install.md) first. Then open it from its shortcut: in the
Start menu on Windows, in Applications in your home folder or with Spotlight on
macOS, in the applications menu on Linux. Your browser opens with polyglots in
it.

If you installed polyglots with npm, there is no shortcut. Type this in a
terminal instead:

```
polyglots serve --open
```

polyglots then runs in that terminal window, so leave it open while you work.
With `--background` as well, it runs without the window, and you can close it. If
polyglots runs already, the same command opens the one that runs. Its address is
`http://127.0.0.1:29118/`, and you can have it open in as many windows and tabs as
you like.

### The sign-in

Every program and every website you have open can try to reach an address on
your computer. polyglots can start an AI and write files, so it answers only a
browser that has signed in. There is no password: the shortcut, and
`polyglots serve --open`, open a page that signs your browser in by itself.

You notice it in two cases:

- **After polyglots was started again**, an open window says "Signing in…". A
  tab opens, signs the window in, and you can go on. For a window of Chrome or
  Edge, the installed app included, it opens in that browser. For any other, it
  opens in your default browser.
- **When the tab opened in another browser**, or in another profile of the same
  one, the window shows a number, and polyglots asks in the browser that is
  signed in: "A polyglots window asks to sign in". Compare the numbers. Choose **Allow** only if one of your own windows shows the same one,
  and **Don't allow** if none does.

If nothing opens, open polyglots from its shortcut again.

### Install it as an app

In Chrome and Edge you can install the page as an app: open polyglots, and choose
to install it from the browser's address bar or menu. It then has a window and an
icon of its own. In a browser that does not offer this, polyglots stays in an
ordinary tab, and everything works the same.

The app is a window and not polyglots itself, so it cannot start it. If you open it
while polyglots is not running, it says so and tells you to open polyglots from its
shortcut. Leave the window open: it goes on by itself. To have polyglots always
there, see [Start it when you sign in](#start-it-when-you-sign-in).

## Set it up

The first time, Setup opens by itself. It has five steps, and shows them at the
top. You can leave it at any point: Home says what is missing and has a button
back to it.

![The Review AI step of Setup: the glossary, memory and rules for Turkish are downloaded, and Claude is chosen.](images/web-setup.webp)

1. **Locale.** The language you translate into. Type its name or its code,
   choose it from the list, and press **Use this locale**. polyglots then
   downloads the glossary, the translation memory and the rules of your locale,
   as far as they exist. You can go on meanwhile: the next steps show how far
   it is.
2. **Review AI.** The AI that reads each translation and says what is wrong
   with it. Choose by the account you have: Claude, Google or ChatGPT. The apps
   of these companies are not enough, because polyglots works with a small
   program of theirs. Press **Install**, and polyglots installs that program
   and opens the page where you sign in. At the end, that page may tell you to
   return to the terminal: come back to the polyglots window instead. When the
   AI is ready, choose its model and press **Use this one**. **No AI** is a
   choice too: only the built-in checks run then ([what they
   catch](getting-started.md#using-polyglots-without-ai)).
3. **Machine translation.** The service that writes the first version of a
   translation: DeepL or OpenAI, each with a key from that service, or
   **Translation memory only**, which is free. If you only review, choose **Not
   now**.
4. **Replies.** Your WordPress.org user name, for a link to your translations
   in the reply, and a text to start your reply template from. You can leave
   out both.
5. **Ready.** What is set up and what is missing. It also asks whether
   polyglots may send anonymous totals. If you do not answer, nothing is sent.
   See [Usage statistics](usage-statistics.md).

A review needs a locale, its glossary, and an AI unless you chose **No AI**.
The rest can wait. **Go to setup**, at the top of **Settings**, leads back to these
steps at any time.

## Your first review

### Choose the file

Open the project on translate.wordpress.org, filter it by Waiting, and export
"only matching the filter" as `.po`. The file does not say which strings wait
for a review, so the filter is what makes it the submission.

Then open **Review** and drop the file on the page, or press **Choose a file**.
polyglots copies it to [your folder](#your-files) and counts its strings.

You can also skip the export. Paste the project's address into **Address on
translate.wordpress.org** and press **Fetch it**: polyglots downloads what
waits there. See [Fetch](#fetch).

![The Review page with a file of 58 strings chosen, and the button Start the review.](images/web-review-file.webp)

Two choices stand under the file. Leave both off for a first review.

- **Rules only** runs the built-in checks and asks no AI. It is fast, and it
  uses nothing of your AI account.
- **From the start** forgets what an earlier review of this file has judged.
  Without it, a second review goes on where the first one ended.

The page also says which model reviews. Press **Start the review**.

### While it runs

polyglots sends the strings to the AI in batches. The page shows the batch, the
time left once the first batch is done, and what happened to each of the latest
strings:

- **Approved**: nothing is wrong with it.
- **Repaired**: something was wrong, and polyglots has corrected it. The old
  text stands beside the new one.
- **Needs you**: something is wrong or doubtful, and you have to decide.
- **Not reviewed**: its batch failed, so nobody has looked at it.

A large file can take hours. Press **Notify me when it ends** to get a
notification from your computer. It needs the polyglots window to be open, but
that can be behind other windows.

### The result

![A finished review: 53 strings can be approved, 5 are repaired, none need you. Below are the file to download and the reply to copy.](images/web-review-result.webp)

The counts say how many strings can be approved, how many were repaired and how
many need you. The strings that were repaired or need you are in a new file,
whose name ends in `-repaired.po`, or in `-problems.po` after a review with the
rules only. Each has a note that says what was wrong. If nothing was wrong,
there is no file, and the whole submission can be approved.

Press **Download**, or **Show in folder**, and read the file in the `.po`
editor you use. Then import it into the project yourself: polyglots uploads
nothing to translate.wordpress.org. [Reviewing submissions](review.md) says how
to read the file and its notes.

### The reply

Under the result is the reply to the person who asked for the review. Choose
the template, type the person's WordPress.org user name into **Requester**, and
press **Copy the reply**. The text is HTML, as the WordPress.org forum takes
it. Read it before you post it: the template for an approval says that you have
given the person their rights, and polyglots does not do that for you.

The reply links to your translations when your WordPress.org user name is in
**Settings › Replies** and polyglots knows the project of the file. Without one
of them it has no link, and the page says why.

Without a template, you get a shorter message about what was repaired.
**Settings › Replies** has the templates, and a preview of each.

## Translate a file

Open **Translate**, choose a file as for a review, and press **Start the
translation**. polyglots looks into your translation memory first. The service
you chose under **Machine translation** translates the rest, and the AI reviews
those drafts before they are written.

**What is missing** translates the empty strings and the fuzzy ones.
**Everything** also replaces what is translated already.

**Fuzzy strings are written over**, even when somebody has corrected their text.
Take the fuzzy mark off a string that has to stay as it is. With **Translation
memory only**, only the strings that the memory has are written over, and the
others stay as they are. A file that you add
on this page is copied first, so the one you have elsewhere does not change.

At the end, download the file and look at the strings that are still marked
fuzzy: polyglots was not sure about those. See [Translating](translate.md).

## Fetch

**Fetch** saves you the export. It downloads the strings from
translate.wordpress.org, then reviews or translates each project.

![The Fetch page with a plugin and a theme on the list, 58 and 30 strings, and the choice of what to get.](images/web-fetch.webp)

1. Type a part of a project's name into **Project** and add it from what is
   found, or paste its address on translate.wordpress.org. **Paste a list**
   takes many at once, one on each line.
2. Choose **What waits for a review**, **What is untranslated** or **What is
   approved already**, which
   [reviews approved strings again](review.md#reviewing-approved-strings).
3. If you want to know how much there is, press **See what there is**.
4. Press **Fetch and review**, or **Fetch and translate**.

A plugin brings its readme too, unless you turn that off. **Projects at a time**
lets several go side by side, which also uses the limit of your AI account
faster. At the end there are the files, and after a review a reply for each
project. A review of approved strings has no reply, because nobody asked for it.

## The model and the batch size

Both are in **Settings › AI**, and count for every run that starts after the
change.

**Model** is the model your AI reviews with. A stronger one can find more, and
can take many times as long. If a model is known to be slow, the page says so
before you start. After a change of the model, the next review judges again
what an earlier model has judged.

**Batch size** is how many strings the AI gets at a time. It is 100 unless you
change it. More is faster, fewer is more thorough. If batches fail because the
AI takes too long, try a smaller number.

## Pause, stop and go on

- **Pause** (`p`) waits until the batch in progress is done, and then holds the
  run. **Resume** goes on.
- **Stop** (`x`) asks first, finishes the batch in progress, and ends the run.
  Everything done so far is kept.
- **End it now** appears while a run stops. It does not wait, and the batch in
  progress is lost.

To go on after a stop, press **Review it again** on the page of the run, or
start the same file again. Strings that were judged are not sent a second time.

### What "failed" means

One failed batch does not end a run. Its strings are listed under **Not
reviewed** or **Not translated** with the reason, and the run goes on. After
three failed batches in a row polyglots gives up, because the next ones would
fail too. When the quota of DeepL or OpenAI is used, a translation gives up at
once. The run is then **Failed**, and its page says why: most often the
limit of your AI account is used up, or you are no longer signed in to the AI.
Put that right and press **Try it again**. What was finished before is kept.

Under the reason, polyglots asks whether to send a report about the problem to its
maintainer. **See what is sent** shows all of the report, and you can read each
part of it. Nothing leaves your computer before you press **Send**. With **Don't
send** the question is gone for this run. If the report cannot be sent, the page
says why, and that it is saved. To never be asked, turn off **Offer to report a
problem** in **Settings › App**. See [Problem
reports](usage-statistics.md#problem-reports).

**Broke off** means that the run ended without a last word, for example because
the computer was turned off. Start it again, and it goes on from there.

## Close the window, stop polyglots

**You can close the window during a run.** The run goes on, and when you open
polyglots again, Home shows it under **Running now**. The computer has to stay
on and awake. The page of a finished run is kept for two weeks, and its files
stay in your folder.

polyglots stops by itself after 30 minutes with no window open and no run going.
An open window then says "polyglots is not running", and goes on by itself when
you open polyglots again. To stop it at once, type this in a terminal, or press
`Ctrl+C` in the one it runs in:

```
polyglots serve --stop
```

While a run is going, `polyglots serve --stop` does nothing and says so. `Ctrl+C`
stops polyglots but not the run: that goes on, and you find it again at the next
start.

### Start it when you sign in

Turn on **Start polyglots when I sign in** under **Settings › App**, and polyglots
starts with your computer, with no window. It then does not stop by itself. It is
off unless you turn it on.

The switch refuses, and says why, in a polyglots that runs from its source code or
that has `POLYGLOTS_HOME` set. If you delete the entry from your system's own list
of login items, polyglots takes that as a no and turns the switch off at its next
start.

### Update

When there is a newer version, every page says "polyglots … is out", with its number
and a button, **How to update**. That opens the [Update](install.md#update) section
of the install page. You run the same line again as for the install.

The installer stops polyglots and opens the new version. After an update with npm,
polyglots goes on with the version it was started with. Within half a minute the
page says that the new one is installed: save what you have typed, and press
**Restart**. While a run is going
there is no button, and the page says so. A tab may open to sign the window in
again, and the window then loads the new page by itself. If the new version cannot
start, the one you have goes on. If you had started polyglots in a terminal, the new
version runs in the background: stop it with `polyglots serve --stop`.

Opening the installed app again does not restart polyglots: it is only a window.
After an update the page says "Updated to ..." in green, with what is new, until you
close it.

## Home

**Home** follows every run that is going, the first one you started at the top:
how far it is, how long it has worked, and how much time is left. For a fetch, it is
how many files are finished. Click its name to
open it. To pause or stop a run, open it first: `p` and `x` do nothing on Home.
Under them are the last runs that ended, and how. A run moves there by itself.

You can start as many runs as you like, each on its own file. They share the limit
of your AI account, so several together use it up faster.

Runs that you start in a terminal are here too, within 15 seconds, but you can
follow and stop those only there.

## Statistics

![The Statistics page for Turkish: strings and submissions reviewed, the share that was flagged, a year of activity and the strings of each week.](images/web-statistics.webp)

**Statistics** shows what you have reviewed and translated: how much, what was
flagged, how long it took and in which projects. It counts the locale that stands
at the bottom of the sidebar, so the numbers can be lower than those of `polyglots
stats`, which counts every locale. It opens in the language of that locale if there
is a translation, today for Turkish and Hindi, and in English for every other.
**EN**, **HI** and **TR** change the language until you open the page again or
choose another locale.

## Glossary

![The Glossary page for Turkish: a table with the term, part of speech, translation and comment, icons above it, and a line about the chosen row below it.](images/web-glossary.webp)

**Glossary** shows the terms of your locale as a table. Add a term with **Add row**,
click a cell to change it, and press **Save**. The arrow keys go from cell to cell,
`Ctrl+Enter` adds a row and `Ctrl+D` duplicates one. `Ctrl+Backspace` deletes the
row when no cell is open, so press `Escape` first.
Reviews and translations use your changes from the next run. Point at an icon to
see its name; on a touch screen the name stands under it. **Export CSV** downloads the table as a file, which **Import CSV**
reads. The [glossary editor](glossary-editor.md) page explains the rest of the
table.

- **If a save is refused**, a run is working with the glossary, or terms are being
  added to it from a file or from translate.wordpress.org. Your changes stay on the
  page. Wait until that has ended, and press **Try again**.
- **If the glossary has changed since you opened it**, for example in another
  window, the page offers to load it again and to put the changes you have not
  saved back on it, or to drop them. A change that does not fit any more is shown
  with what you typed.
- **The letters of the sidebar** do not work while you are in the table or in its
  search field, because a letter is typed as text there. Click a button above the
  table first, for example **local edits**.

## Settings

| Tab | What is there |
|---|---|
| **Locale** | Your locale, and its glossary, memory and rules: get what is new, or add a file of your own. |
| **AI** | The review AI and its model, the batch size, the machine translation service, and the keys for DeepL and OpenAI. |
| **Files** | The folder for your files. |
| **Replies** | Your reply templates and your WordPress.org user name. |
| **App** | The start at sign-in, the check for new versions, light or dark, and what is shared. |
| **About** | The version, and where polyglots keeps its data. |

The terminal app and the commands use the same settings, except for light and
dark, which your browser keeps.
Some things are only there: to edit [locale rules](locale-rules.md), to split a
file, to export a translation memory, and to choose which model is the
[local model](local-models.md).

**Local model** is among the choices for the review AI and for machine translation as
soon as polyglots finds that model. It uses the model server that you set up, such as
Ollama, and has nothing to do with your locale. As a review AI it is an experiment.

### When the settings cannot be read

The settings are in one file, `config.json`. If somebody has edited it and made a
mistake, polyglots cannot read it, and Home, Setup, Settings, Review, Translate and
Fetch say which file it is.
Correct the file and press **Check again**, or press **Reset the settings**.

A reset starts with new settings, and Setup opens so that you can choose your locale,
your AI and the rest again. It does not touch your API keys, the glossary, the
translation memory, the locale rules, the reply templates, the history of your runs
or your files. The old file is kept beside the new one, under a name with the date,
such as `config-broken-2026-12-29.json`. polyglots shows you that name.

If polyglots starts when you sign in to the computer, it no longer does after a reset.
The terminal app opens its setup again too.

A reset waits for your runs: while one is going, it changes nothing and says so.

### Your files

What you add, what is fetched and what a run writes is in one folder: `polyglots`
in your home folder, unless you choose another under **Settings › Files**. Your
files are not moved when you change it.

## Keys

Every section has a letter, which stands beside it: `h` Home, `r` Review,
`t` Translate, `f` Fetch, `s` Statistics, `g` Glossary, `c` Settings. `l`
changes the locale. During a run, `p` pauses and resumes, and `x` stops.

`?` shows all the keys that work on the page you are on. While you type in a
field, the letters go into the field.

## One person's computer

The web interface is for a computer that only you use. On a computer that other
people also use, another user could put a program in the place of polyglots while it
is not running.

If other people use your computer too, work with
[the terminal app](interactive.md).

## What leaves your computer

The web interface itself sends nothing anywhere. A run, and the setup, send
what they need to these places:

| To | What | When |
|---|---|---|
| Your review AI: Anthropic for Claude, Google for Antigravity, OpenAI for ChatGPT | The strings with their translations, and the glossary terms, memory matches and rules that belong to them | In a review, and when it checks a translation. Never with **Rules only** or **No AI**. |
| DeepL or OpenAI | The source strings | In a translation, if you chose one of them |
| translate.wordpress.org | The names of the projects you fetch, and single strings, to look up how others translated them | In a fetch, a review and a translation, and for the glossary |
| api.wordpress.org | The name you type | When you search for a project in Fetch |
| polyglots-data, on GitHub | Nothing of yours: it is a download | For the translation memory, the rules and the list of projects |
| The maker of the AI program you install | Nothing of yours: it is a download | When you press **Install** in Setup |
| registry.npmjs.org | Nothing of yours: it asks for the latest version number | At most once a day, unless you turn off **Look for new versions** |
| ada.tools | Anonymous totals, with no text, name, project or locale | Once a week, only if you turned on **Share usage totals** |

The terminal app and the commands can also offer to send a [problem
report](usage-statistics.md#problem-reports) to ada.tools, and send it only when you
say yes. The web interface does not ask. Nothing else is sent. API keys are kept on
your computer, and each goes only to the service it is for.

With a [local model](local-models.md), or with **Rules only** and **Translation
memory only**, the text of your files is sent to no AI company and no translation
service. A local model gets it through the model server that you set up. If that
server runs somewhere else, or uses a model in its maker's cloud, the text goes there.
