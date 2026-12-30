# Glossary editor

The glossary polyglots checks against comes from translate.wordpress.org, and
only your locale's glossary editors can change it there. The glossary editor
lets you keep your own corrections and additions beside it, as a table in your
browser: term, part of speech, translation and comment.

## Editing polyglots' glossary

```
polyglots glossary edit [--locale <locale>]
```

starts a small server on `127.0.0.1`, opens the glossary in your browser and
prints the address, so it works over SSH too. Without `--locale`, it uses
`defaultLocale`. The app's menu has the same screen as **Edit glossary**, beside
**Sync WordPress.org glossary**, and the [web interface](web.md#glossary) has
it as **Glossary**.

Add, change and delete rows in the table, then press **Save**. Save writes your
changes to `polyglots.db`. Review and translate use them from the next run.

The buttons above the table are icons. Point at one, or go to it with Tab, to see
its name and its key. On a touch screen the name stands under each icon.

While a run is going, **Save** and **Discard all local edits** are refused,
because the run works with the glossary as it was when it began. Your changes
stay on the page. Wait for the run to end, or stop it, and press **Try again**.
`polyglots glossary sync` and `polyglots glossary import` refuse for the same
reason.

If the glossary changed since you opened the page, for example by a sync, a save
is refused too. The page then offers to load it again and to put your unsaved
changes back on it, or to drop them. A change that does not fit any more, because
its row changed or is gone, is shown with what you typed.

Your changes are a layer on top of the synced glossary. They are not a copy of
it:

- `polyglots glossary sync` keeps your changes. If wp.org changed the same row
  since you edited it, wp.org wins, and the sync prints a `removed local edit:` line for each one it removed.
- **Discard all local edits** removes the layer and leaves the synced glossary.
- **Import CSV** loads a reviewed CSV into the table. Each term in the CSV
  replaces the same term in your glossary. The rows apply only when you press
  **Save**, unlike `polyglots glossary import`, which writes at once.
- **Export CSV** downloads the table as `glossary-<locale>-<date>.csv`, for
  example to have it reviewed. **Import CSV** and `polyglots glossary import` read
  the file. It has the changes you have not saved too, and the page says so when
  there are any. Every cell is written as it is: a spreadsheet can take one that
  begins with `=`, `+`, `-` or `@` for a formula. The file is UTF-8 with no byte
  order mark, so in Excel use its import from a text file and choose UTF-8 there,
  or letters such as `ş` can come out wrong. For a variant such as `nl/formal` the
  header says `nl`, as in the files of wp.org, so give the locale to the command:
  `polyglots glossary import <file> --locale nl/formal`.

The line below the table says where the row you are in comes from, what wp.org has
when the row is a local edit, and what is wrong with it. **Show all** opens a line
that is cut.

### Hints

A cell marked **hint** has something in it that may be a mistake and is hard to
see. The line below the table says what it is, and **hints** above the table shows
only these rows. A hint can be right as it is, so it never stops a save.

| Hint | Example |
|---|---|
| An invisible character, such as a zero-width space | |
| Letters of two alphabets in one word | `зaпись` with a Latin `a` |
| HTML code | `Drag &amp; drop` |
| A note in brackets that the term does not have | `група (таксономії)` |
| A mark at the end that the term does not have | `dokumentacja:` |
| Two rows that differ only in capitals | `Link` and `link` |

**Clean the row** removes the invisible characters and turns HTML code into the
characters it stands for. Review reads such cells, a note in brackets included, as
they are meant. A word with letters of two alphabets it finds in no translation.

The server stops on Ctrl+C, on **Close**, and after 30 minutes with no browser
open on it. The page tells the server it is open every five minutes, so a tab
you leave open does not stop it.

## Editing a CSV file

```
polyglots glossary edit --csv glossary.csv [--locale <locale>]
```

opens or creates a GlotPress glossary CSV instead of polyglots' own glossary.
Save writes the file, and refuses to overwrite it when it changed on disk since
you opened it; the page then offers the same two ways on. This is the way to
prepare a glossary change for your team before
it goes to wp.org.

The file is UTF-8 with commas, and its header is `en,<locale slug>,pos,description`.
A leading byte order mark is accepted, and is not written back. A part of speech
is one of `noun`, `verb`, `adjective`, `adverb`, `interjection`, `conjunction`,
`preposition`, `pronoun`, `expression` or `abbreviation`.

## Importing a reviewed CSV

```
polyglots glossary import reviewed.csv [--locale <locale>]
```

loads a CSV as local edits without opening the editor. It refuses a CSV with
problems and names the rows. When `--locale` differs from the locale in the
CSV's header, it says so after it imports.

## Moving through the table

Click a cell to edit it. What you typed is kept when you go to another cell, by a
key or by a click.

| Key | In an open cell |
|---|---|
| Up, Down | The cell above or below. |
| Left, Right | Through the text. At its start or end, the cell before or after it, also from the end of a row to the next row. |
| Tab, Shift+Tab | The next cell, or the one before. |
| Enter | Closes the cell and moves down. |
| Escape | Closes the cell and drops what you typed in it. |
| Ctrl+Enter | Keeps what you typed and adds a row below. |
| Ctrl+D | Keeps what you typed and duplicates the row. |
| Ctrl+Backspace | Deletes a word of the text. Press Escape first to delete the row, or to restore a deleted one. |

On a Mac, Cmd does the same as Ctrl.

In a part of speech, Space or Alt+Down opens the list, and a letter chooses in it.
The arrow keys leave the cell there too, and never change it.

When a cell is selected but not open, the arrow keys move in the same way, Enter
opens it, and typing replaces what is in it.

## Sorting and settings

The list above the table shows one part of speech. **local edits**, or
**changed** for a CSV file, shows only the rows you have changed. Press it again for
all rows.

Click the **Term** or **Translation** header to sort by it. Each click goes from
A to Z, to Z to A, and back to the file's order. The sort follows your locale's
alphabet, so Turkish puts `ç` after `c` and `ı` before `i`. The sort changes only
what you see: **Save** and **Export** keep the glossary's own order, so the file
you give to wp.org differs only where you changed it. A row you edit stays where
it is until you sort or filter again.

**Settings** holds the rest:

- **Sort**: also by part of speech, or changed rows first.
- **Show when opened**: all rows, the rows with problems, or your changes.
- **Wrap long text**, **Row height**, and whether to show the **Part of speech**
  and **Comment** columns. The arrow keys and Tab skip a hidden column.
- **Tint each changed cell**, as well as the mark at the left of the row.
- **Search in** the term only, and **Whole words only**.
- **After Enter saves a cell**: move down, or stay on the cell.
- **Tab on the last cell adds a row**, and opens it.

`polyglots glossary edit` keeps the settings in `glossary-editor.json` in its
config directory (`~/.config/polyglots/`), so the next run opens the same way.
The website keeps them in your browser.

## In the browser, without polyglots

The [glossary editor on the website](https://ada.tools/polyglots/glossary-editor/)
edits a CSV the same way. It works on a CSV only: nothing is uploaded, and your
work stays in the browser until you export it. "Open the current glossary from
wp.org" opens the locale's glossary as wp.org has it now, up to an hour old; the
page gets it through ada.tools, because the browser cannot read wp.org's export
directly. Use it when polyglots is not
installed, or to prepare a CSV you then give to `polyglots glossary import`.
When a CSV's header names no locale, or one wp.org does not list, the page asks
for the locale before it opens the file, so the export has a header GlotPress
accepts.

## What review and translate do with it

Review prompts, also in translate's review pass, carry each glossary row's part
of speech and comment with the term, so the model can tell `Post` the noun from `post` the verb. This
changes what a review asks, so the first review after you update, and the first
after any glossary edit, has no cached verdicts and starts over.
