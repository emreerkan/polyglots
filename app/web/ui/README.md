# The design system

Everything a screen shows comes from `web/ui`. To see it all, in every state,
open `/_ui` in the running page; what a run has is at `/_ui/runs`.

Every example below is compiled against the components by
`test/scripts/web-readme.test.ts`, which also asks that a new component has an
example here and a place in the gallery (`web/app/gallery/`).

## Rules

1. **Use these components.** `import { Button, Panel } from '../../ui/index.js'`.
   If one lacks something you need, change the component, for everybody. A new
   one is one file on a React Aria primitive where there is one, with a comment
   that says what it is for and when not to use it.
2. **A screen has no styles.** No CSS file, no `className`, no `style`, no
   `<svg>`. What a screen returns stands one below the other with a gap, and so does what is
   in a `Panel`; `Actions` puts buttons side by side.
3. **Tokens only.** Inside `web/ui`, every colour is a variable of
   `tokens.css`, where it has its light and its dark value. Sizes on an axis
   are logical: `inline-size`, `margin-block-start`, never `width` or `left`,
   and no `margin` or `padding` with four values. A `style` in code is only for
   a value that is data, as the width of a bar is.
4. **Words** stand in the screen's own `strings.ts`, not in its markup. Plain
   and short, in sentence case: "Review a file", not "Review A File". Those
   the components bring themselves are in `web/ui/strings.ts`.
5. **Text from a `.po` file is text.** Never HTML, and in its own direction:
   `EntryList` and `<TextField isCatalogueText>` do that. Anywhere else, a
   `Table`'s cell included, put it into `<bdi dir="auto">` yourself.
6. **Icons** come from lucide, each from its own file:
   `import House from 'lucide-react/icons/house'`. No emoji.
7. **A tone has one meaning**, and words beside it that say the same:
   `success` is good as it is, `accent` was done by polyglots, `warn` needs the
   person, `danger` failed, `neutral` is none of these.
8. **A button that changes something** is a `useAction`, below. When the server
   refuses, the person can act on it, so the reason is a `Callout` beside the
   button. A result that needs nothing more is a toast.
9. **A link to another site** is an `ExternalLink`, or a `Button` with that
   `href`. Both open a new tab and say so. A plain `<a>` would put the other
   site in the place of polyglots, whose own window has no way back. What is no
   `http` or `https` address, or cannot be read, they show as words without a
   link.

`test/scripts/web-source.test.ts` reads the code, without its comments, and
checks this much:

- of 2, outside `web/ui` and `web/embed`: no `className`, `style`, `<svg>`,
  `<style>` or import of a `.css` file, with either kind of quotes;
- of 3, in every `.css` file but `tokens.css`: no colour by its name, its number
  or a function, in a gradient too. In every `.css` file: no `left`, `right`,
  `top`, `bottom`, `width` or `height`, in a name or (the first two) in a value,
  and no four values where the second and the fourth are the sides. In code: no
  string that is a colour by its number or has one in a CSS value, no colour
  function in a string, `fill` and `stroke` only `none` or `currentColor`, and
  `style` only in the lines that the test lists. A colour by its name in a
  string it does not find;
- of 5: nothing that makes HTML out of text (`innerHTML`, `srcDoc`, `DOMParser`
  and their like);
- of 6: icons from their own files, and no emoji (© ™ and arrows are text);
- of 9, outside `web/ui`: no `<a>` with an address of another site written in
  it, `https://…` or `//…`. An address that comes from a variable it cannot see;
- and that the page takes nothing from `src/` but the types of the API,
  `src/progress/`, the names of the findings, `src/rules/names.ts`, and what a
  problem report holds, `src/report/words.ts`. The documents for Statistics and Glossary may also take their
  own code, as CLAUDE.md says.

That text from a file has its own direction is for you to see to: no test knows
where a text comes from. Rules 1, 4, 7 and 8 are for a reviewer.

## Keys

A button takes its letter as a prop, shows it and works by it:

```tsx
<Button shortcut="p" onPress={pause}>Pause</Button>
```

A letter without a button is `useKey('n', add, { label: 'Add a term' })`, from
`web/lib/keys.ts`. Both are in the list behind `?` by themselves, and do
nothing while a field, a list or a table has the focus or a dialog is open.

Taken everywhere: `h r t f s g c` (the sections), `?` (all keys) and `l`
(change locale). `p` and `x` pause and stop a run, and mean nothing else. A
letter that is taken twice throws.

A letter never starts by itself what costs money or loses something: it is
pressed by mistake sooner than a button. It opens the question, as `x` does, or
the button has no letter, as "Start the review" has none.

## What else a screen uses

- `useApi<T>(path, { on })` from `web/lib/use-api.ts`: what the server says,
  asked again when it changes. Show it through `Loaded`, below. The types are
  in `src/serve/api-types.ts`. With `undefined` for the path it asks nothing:
  for what is not to be asked yet, or is known already.
- `useAction(work)` from `web/lib/use-action.ts`: what a button does, with
  `api.post<T>(path, body)` from `web/lib/api.ts` in it. See below.
- `useJob(id)` from `web/lib/use-job.ts`: a run and all its events, kept up to
  date while it goes. It goes through `Loaded` too. What the events come to is
  the reducers' to say, in `src/progress/`: the terminal app has the same ones.
- `events.watchJob(id, onEvent)` from `web/lib/events.ts`: what `useJob` is
  made of, for what is no list of events.
- `saveFile(name, blob)` from `web/lib/save-file.ts`: saves what `api.blob`
  gave. A link to a file of the server cannot work, as it has no token.
- `languageTagOf(locale)` from `web/lib/locale.ts`: "pt-BR" for the locale
  pt-br, which is what `translationLang` of an `EntryList` and any `lang` want.
  Without it a screen reader reads Turkish as if it were English.
  `localeName(locale)` is its own name for itself, "Türkçe", and
  `localeOptions(locales)` makes the list of a `ComboBox` out of the answer of
  `/api/locales`.
- `useSettled(value, ms)` from `web/lib/use-settled.ts`: what was typed, once
  the typing has paused, for a question to the server.
- `useNow(isGoing)` from `web/lib/use-now.ts`: the time, once a second. Only in
  the small component that shows it.
- What every run needs, from `web/runs/`: see below.
- What a screen says of the model that reviews, from `web/models/`:
  `<ModelInUse info={info} />` before a run is started, with the answer of
  `/api/system/info`, and `<ModelField>` where the model is chosen.
- What is wrong with the settings, from `web/broken-settings/`:
  `<SettingsProblem from={info} reload={reload} />`, with the answer of
  `/api/system/info` or `/api/setup`. It has the button that resets a file that
  cannot be read, and stands there without a problem too, for what it says after.
- The glossary, the memory and the rules of a locale, from `web/locale-parts/`:
  `useParts()` and `PartsStatus` for how each stands, `OwnParts` for what a
  person does with them by hand. The server fetches them by itself when a
  locale is chosen.
- `useRouter()` from `web/app/router.tsx`: `segments` for what follows the
  section in the address, `query` for what follows the question mark,
  `navigate` after something was done. A link to a place in the page is a plain
  `<a href="/settings">`.
- A screen stays while the address changes inside its section, and so does
  its state. What belongs to one run or file gets a key, so the next one starts
  anew: `<Run key={id} id={id} />` for `/review/12` and `/review/13`.
- Each step of a wizard has an address of its own, `/setup/ai`, and not only a
  state: the focus goes to the new content when the path changes, and only
  then. A screen reader would otherwise stay on a button that is gone.
- A `PageHeader` with a `section` puts its title into the title of the window
  too, so that two windows with a run each can be told apart.
- A screen is the default export of `web/screens/<area>/index.tsx`, takes no
  props, and begins with one `PageHeader` or an `EmptyState isPage`.
- `web/screens/review/` is a whole screen to read as an example, and
  `test/web/review.test.tsx` its tests, with the server of
  `test/web/fake-runs.ts`. That one refuses what the server refuses, and takes
  the routes of your area with `server.on('GET /api/settings', …)`.
- What the whole page has to say, on every screen, is a source in
  `web/app/notices.ts`: that a new version is there, or that polyglots stops.

## A button that changes something

```tsx
const toast = useToast()
const saveSize = useAction(async () => {
  await api.put('/api/settings', { batchSize })
  toast('Saved.', { tone: 'success' })
})
<Button variant="primary" isPending={saveSize.isPending} onPress={() => void saveSize.run()}>Save</Button>
{saveSize.problem !== undefined && <Callout tone="danger" isAnnounced>{saveSize.problem}</Callout>}
```

`run` does the work once, however often it is pressed before it is done, never
rejects, and gives `true` when it was done. `problem` has the server's words. A
mistake in the page's own code goes to the console instead, and `problem` says
that polyglots made one. Take one `useAction` for each button: two that share
one would free each other. What `run` is given goes on to the work.

## What the screens with a run share

`web/runs/index.ts` has it, with its words, so a pause is the same everywhere.
`p` and `x` come with it.

```tsx
const { start, isStarting, problem } = useStartRun()
start({ kind: 'review', fileId })
```

starts a run once, however often it is pressed, and opens it at
`/<kind>/<id>`, unless the person has left the screen. `problem` is the
server's refusal, for a `Callout`. Do not offer a file with `isReviewOutput`
for a review: a review wrote it, and the server does not refuse it.

```tsx
const review = useJob(id)
<Loaded from={review} label="Loading the review">
  {({ job, events }) => <RunControls job={job} events={events} stopTitle="Stop this review?" onControlled={review.reload}>
    What is reviewed is kept.</RunControls>}</Loaded>
```

has Pause or Resume, and Stop with its question. A stop waits for the batch in
progress, which can take many minutes, so a run that stops also has "End it
now", with a question that says what is lost. When the run stops by itself,
because the agent refused, it says so and why. The button that asks whether
polyglots may notify the person stands there too, and the app does the rest: no
screen has to.

`intentOf(job, events)` is what the person told the run, `'pause'` or `'stop'`,
for the words beside a `ProgressBar`. It is undefined for a run that stops by
itself: never write "you stopped it" by the state `stopping` alone.
`refusalOf(events)` is why it does.

```tsx
<RunFiles job={job} isMain />
```

has the files a run wrote, with Download and Show in folder. It says when a file
was changed after the run ended: a later run writes to the same one, so never
offer a result without it.

```tsx
const row = runRow(run)
<RunLink row={row} />
<RunTag run={run} />
```

are a run in a list, one of a terminal included: its name, which leads to it
where it can be opened, and its state. `runRow` makes the row that a `Table`
wants, since a run of a terminal has no `id`. The table of runs under **Loaded**
has all three. What a run was started with is in `job.files`, by ids that a new
request takes. Never look for a file by its name.

```tsx
const choice = useFileChoice()
const { start } = useStartRun()
<FileUpload choice={choice} />
<Form onSubmit={() => { const file = choice.take(); if (file) void start({ kind: 'review', fileId: file.id }) }}>
  <FileField choice={choice} folder="/home/me/polyglots" />
  <Actions><Button isSubmit variant="primary" isPending={isStarting} isDisabled={choice.isBlocked} isPulsing={choice.isNext} takesFocus={choice.isNext && choice.isSent}>Start</Button></Actions></Form>
<RecentRuns kind="review" title="Recent reviews" empty="No review yet." />
```

are the file a run works on, sent or taken from the folder, and the last runs of
a kind. `take()` has the field ask for a file when there is none. Under the
field stands the chosen file. The server reads it as a run would, so "Ready"
means that a run can read it, and one that cannot be read has the reason there
and blocks the start: `isBlocked`.
`choice.isNext` says that the start is what comes next, and `choice.isSent` that
the file was sent and not picked in the field, where the focus stays: they are
for `isPulsing` and `takesFocus` of the button.

```tsx
<ProgressBar label="Batch 2 of 9" time={<Elapsed since={job.startedAt} />} value={1} max={9} isWorking />
<RunTime job={job} events={events} />
<p><RunTag run={job} /> <RunLasts job={job} events={events} /></p>
```

are the times of a run that goes on, each a second later every second: that
of the batch in progress, whose start the reducers have as `openedAt`, and that
of the whole, without its pauses. In a list, `RunLasts` says the second after
the `RunTag`: "Running for 12:30". `lastSignAt` is for a kind of run that says
something inside a batch. `timeNote(batchesDone, batchesTotal, remainingMs)` is
what to say of the time that is left: nothing is guessed before a batch has
ended.

```tsx
<Lookups run={{ inFlight: true, lookups: 12 }} />
```

is how often the agent has looked something up in the batch in progress. Hand it
the state of the reducer, from the first batch on: between two batches it keeps
its line and says nothing.

```tsx
<LatestStrings events={events} locale={summary.locale} note="490 of 1,359" />
<Reply id={job.id} isWhole />
```

are the strings a run has just decided, and what to post to who asked for the
review. The reply is HTML source, and stands in a field.

```tsx
const answer = useApi<RepliesAnswer>(`/api/runs/${job.id}/replies`)
<Loaded from={answer} label="Looking for the replies">
  {({ replies }) => replies.map(({ unit, inputs, answer }) => (
    <Reply key={unit} id={job.id} isWhole unit={unit} first={answer} title={inputs.join(' and ')} isTold />
  ))}
</Loaded>
```

is a run with several replies. `unit` says which one, and `first` is its answer
when that is here already, so that a long list is not asked for one by one.
With `isTold` it does not say that there is no template: the screen says so
once, for all of them.

```tsx
<ProblemReport job={job} />
```

asks after a run with a problem whether to send a report to the maintainer, and
is nothing for any other. It stands under the result and what went wrong, and
only for a run that has ended. The server knows whether there is something to
report and whether somebody has answered: never decide it by the state of the
run.

`messagesOf(events, 'warning')`, or `'error'`, is what a run said in words, and
`inWindow(message)` makes such words fit for the page: without the sentences
that say what to type into a terminal. Put any text of a run through it.

## The components

**PageHeader**: the first thing on a screen, once.

```tsx
<PageHeader section="Review" title="WooCommerce" actions={<Button onPress={save}>Download</Button>}>
  <code>woo-tr.po</code> · 1,359 strings</PageHeader>
```

The `actions` of a `PageHeader` and a `Dialog` are one or more Buttons, without
an `Actions` around them.

**Loaded**: what every answer of the server goes through. Before the first
answer there is no data, so `rows={data ?? []}` would say "No run yet." while
it loads; inside `Loaded` there always is.

```tsx
const runs = useApi<RunInfo[]>('/api/runs', { on: ['jobs'] })
<Loaded from={runs} label="Loading your runs">
  {(all) => <Table label="Runs" rows={all.map(runRow)} empty="No run yet." columns={[
    { id: 'file', label: 'File', render: (row) => <RunLink row={row} /> },
    { id: 'state', label: 'State', render: ({ run }) => <RunTag run={run} /> },
  ]} />}</Loaded>
```

**Panel**, **Stack**: a sheet for what belongs together; a gap without the sheet.

```tsx
<Panel title="Result" note="today">…</Panel>
<Panel title="Your files" action={<a href="/settings?tab=files">Change the folder</a>}>…</Panel>
<Stack>…</Stack>
<Stack isTight><p>One of several</p><ProgressBar label="Batch 5 of 14" value={5} max={14} /></Stack>
```

`isTight` keeps the parts of one thing together, where several stand in a list.

**Button**, **Actions**: does something, or leads somewhere with `href`.

```tsx
<Actions><Button variant="primary" isPending={isStarting} onPress={startReview}>Start the review</Button>
  <Button icon={RotateCcw} isIconOnly onPress={reload}>Load again</Button></Actions>
```

`isPulsing` and `takesFocus` are for the moment when something has ended and
the button is what comes next: a soft ring goes out from it a few times, and
the focus goes there, unless the person has gone to another control or a dialog
is open. Both only
for news. On a page that is opened with the work long done, neither.

```tsx
<Button variant="primary" href="/setup/replies" isPulsing={isAdding} takesFocus={isAdding}>Next</Button>
```

**CopyButton**: copies a text and says so.

```tsx
<TextField label="Reply" rows={8} isMono isReadOnly value={reply} />
<CopyButton text={reply} isDisabled={isStale}>Copy the reply</CopyButton>
```

**TextField**: text a person types, or reads and copies.

```tsx
<TextField label="User name" description="On WordPress.org." error={problem}
  value={name} onChange={setName} />
```

`inputRef` is for the focus, when what had it goes away: a row that was removed,
or a button that is gone once it was pressed. Only a field of one line has it.

```tsx
const field = useRef<HTMLInputElement>(null)
const remove = () => { save(); field.current?.focus() }
<TextField label="Project" value={name} onChange={setName} inputRef={field} />
<Button onPress={remove}>Remove</Button>
```

**Form**: fields and the button that uses them, so that Enter in a field works
too. `isSubmit` takes the place of `onPress`.

```tsx
<Form onSubmit={find}><TextField label="Address" value={address} onChange={setAddress} />
  <Actions><Button isSubmit variant="primary" isPending={isLooking}>Find</Button></Actions></Form>
```

**NumberField**: a number that is set. It is `null` while the field is empty, and
one that is too small or too large becomes the nearest that is not.

```tsx
<NumberField label="Batch size" description="Strings in one batch." min={1} max={500}
  value={batchSize} onChange={(value) => setBatchSize(value ?? 100)} />
```

**ComboBox**: one of very many, found by typing in the label, the description
or the id.

```tsx
<ComboBox label="Locale" value={locale} onChange={setLocale} error={problem}
  options={[{ id: 'tr', label: 'Türkçe', description: 'Turkish' }]} />
```

**Select**: one of many, up to about fifteen. **RadioGroup**: one of a few, all to be seen.

```tsx
<Select label="Review AI" options={reviewers} value={reviewer} onChange={setReviewer} />
<RadioGroup label="Engine" options={engines} value={engine} onChange={setEngine} />
```

**Switch**: a setting that changes at once. **Checkbox**: a choice for the button after it.

```tsx
<Switch label="Share usage totals" isSelected={isOn} onChange={setOn} />
<Checkbox label="Rules only" description="No AI is asked." isSelected={noAi} onChange={setNoAi} />
```

**CheckboxGroup**: any number of a few, under one label.

```tsx
<CheckboxGroup label="Projects" options={projects} value={chosen} onChange={setChosen}
  error={chosen.length === 0 ? 'Choose at least one.' : undefined} />
```

**Segments**: one of two to four well-known icons, where there is little room.

```tsx
<Segments label="Theme" segments={[{ id: 'light', label: 'Light', icon: Sun }, { id: 'dark', label: 'Dark', icon: Moon }]}
  value={theme} onChange={setTheme} />
```

**FileDrop**: takes one file, and says itself why it does not take one.

```tsx
<FileDrop label="Drop a .po file here" buttonLabel="Choose a file" accept={['.po']}
  maxBytes={MAX_UPLOAD_BYTES} onFile={upload} />
```

**FileRow**: the one file that is about to be worked on, and how it stands.

```tsx
<FileRow name="woo-tr.po" detail="1,359 strings" state="Ready" isAnnounced />
<FileRow name="woo-tr.po" state="Checking…" isWorking />
<FileRow name="broken.po" state="This file cannot be read" reason="Invalid key name at line 6." isWarning />
<FileRow name="photo.po" state="No strings in it" isWarning />
```

**Dialog**: asks before going on. `isWarning` when something is lost by it: then
only a button closes it, and Escape does not. So give it the way out as a button
too, before the one that does it.

```tsx
<Dialog title="Stop this review?" isWarning isOpen={isAsking} onClose={close}
  actions={<><Button onPress={close}>Go on</Button><Button variant="danger" onPress={stop}>Stop it</Button></>}>
  What is done is kept.</Dialog>
```

With fields in it, give it `onSubmit` and no `Form`; Enter in a field works then.

```tsx
<Dialog title="Add a term" isOpen={isAdding} onClose={close} onSubmit={add}
  actions={<Button isSubmit variant="primary">Add</Button>}><TextField label="Term" value={term} onChange={setTerm} /></Dialog>
```

**Callout**: what a person must know to go on. **useToast**: news that may pass.
`isAnnounced` has a screen reader read it out when it comes, for an answer to
something. Not for one that is there from the start. `icon` takes the place of the tone's,
where two stand side by side and say different things.

```tsx
<Callout tone="danger" title="The review failed" isAnnounced>{error.message}</Callout>
const toast = useToast(); toast('Saved.', { tone: 'success' })
```

**ProgressBar**: work with an end; without a `value` the end is not known.

```tsx
<ProgressBar label="Batch 5 of 14" time="1:40" note="about 6 minutes left" value={5} max={14} isWorking />
<ProgressBar label="Reading the file" />
<ProgressBar label="Memory" note="5,000 of 69,302 strings" value={5000} max={69302} isWorking isCompact />
```

`isCompact` is the bar alone, for a place where its name stands beside it.
`isWorking` is for a value that stays for minutes while something is done: a
light goes over the bar, or a word stands there where nothing is to move. `time`
is how long that has gone on. It is not a part of the label, which a screen
reader has as the name of the bar. `clockText(ms)` writes one, "1:40".

**StatGrid**, **StatTile**: numbers at a glance. In a sentence or a cell, write a
number with `numberText(1359)`, a time with `timeText(run.startedAt)` and how
long something will take with `aboutText(ms)`, "about 6 minutes".

```tsx
<StatGrid><StatTile value={312} label="approved" />
  <StatTile value={37} label="need you" /></StatGrid>
```

**Digits**: a number a person compares with the same one elsewhere.

```tsx
<Digits value="482913" />
```

**Tag**: the state of one thing among others.

```tsx
<Tag tone="warn">Needs you</Tag>
<Tag>Waiting</Tag>
```

**EntryList**: strings of a catalogue and what became of them. It shortens long
ones by itself, with a button for the rest.

```tsx
<EntryList title="Latest strings" note="490 of 1,359" empty="None yet." translationLang="tr"
  entries={[{ id: '1', source: 'Cart', translation: 'Sepet', was: 'Araba', tone: 'accent', status: 'Repaired' }]} />
```

`was` is a text of the file too, and `note` a sentence of ours.

**Table**: things with several values each. A cell can hold a `Tag` or a link.

```tsx
<Table label="Terms" rows={[{ id: '1', term: 'cart', translation: 'sepet' }]} empty="No term yet."
  columns={[{ id: 'term', label: 'Term', render: (row) => row.term }, { id: 'translation', label: 'Translation', render: (row) => <bdi dir="auto">{row.translation}</bdi> }]} />
```

It draws the first 50 rows, with a button for 50 more, and 500 at most. `limit`
is another number for the 50. Who has more to show gives the table a filter.

**Tabs**: parts of one screen, of which a person needs one at a time. Keep the
one that is open in the address.

```tsx
const { query, navigate } = useRouter()
<Tabs label="Settings" value={query.get('tab') === 'about' ? 'about' : 'general'}
  onChange={(tab) => navigate(`/settings?tab=${tab}`, { replace: true })}
  tabs={[{ id: 'general', label: 'General', content: <Panel>…</Panel> }, { id: 'about', label: 'About', content: <Panel>…</Panel> }]} />
```

**Steps**: where a person is in something that has an order.

```tsx
<Steps label="Setup" current="ai" onSelect={goBackTo}
  steps={[{ id: 'locale', label: 'Locale', isDone: true }, { id: 'ai', label: 'Review AI' }]} />
```

**StatusList**: a few things that are done side by side while the person does
something else, and how each stands: a column for each, with a bar in the place
of the words while something is done. One that ends is read out.

```tsx
<StatusList label="Turkish" items={[
  { id: 'glossary', label: 'Glossary', state: '513 terms', tone: 'success' },
  { id: 'memory', label: 'Memory', state: '5,000 of 69,302 strings', isWorking: true, value: 5000, max: 69302 },
  { id: 'rules', label: 'Rules', state: 'Not downloaded', tone: 'warn', detail: 'There was no answer.', action: <Button onPress={reload}>Try again</Button> }]} />
```

**WorkList**, **WorkItem**: works that go on by themselves, any number of them.
One alone has the whole bar; with `isCompact` each takes two lines.

```tsx
<WorkList label="Running now"><WorkItem title={<a href="/review/12">WooCommerce</a>} detail="Review" isCompact
  bar={{ label: 'Batch 5 of 14', note: 'about 6 minutes left', value: 5, max: 14, isWorking: true }} /></WorkList>
```

**EmptyState**: where something will be. `isPage` when it is all there is.

```tsx
<EmptyState icon={FileText} title="No run yet" action={<Button href="/review">Review a file</Button>}>
  Your runs stand here.</EmptyState>
```

**ExternalLink**: a link in a sentence to another site.

```tsx
<p>Ask in <ExternalLink href="https://wordpress.org/support/">the forum</ExternalLink>.</p>
<Button href="https://translate.wordpress.org/">Open the project</Button>
```

**Embedded**: a document of `web/embed/` as a part of a screen, for what existed
before this page and is too large to be made anew. Whatever is new is made of
components.

```tsx
<PageHeader title="Statistics" />
<Embedded name="stats" title="Statistics" />
```

One that needs a window of a height gets it with `isFilling`: it is as high as
the window has room under the header, and scrolls inside. The screen is as wide
as the window has room beside the sidebar then, without the cap of the others.

```tsx
<PageHeader title="Glossary" />
<Embedded name="glossary" title="Glossary" isFilling />
```

The document is a folder, `web/embed/stats/`, with an `index.html` and a
`main.ts` or `main.tsx`; `web/embed/sample/` is one to copy. The build finds it
by itself, and the server has it at `/embed/stats/`. The document asks for its
script and its styles by their full paths, `/embed/stats/main.js` and
`main.css`, and has no script and no data in it: anybody may have it. Its script
begins with `startEmbedded()` from `web/lib/embed.ts`, which gives it the `api`
with the page's token, the theme, a frame as high as the document, and the
letters of the page. It brings its own styles, made of the tokens.

Without `isFilling` the frame has no height of its own. `100vh` and
`position: sticky` do not work in the document then, both of which the glossary
editor's styles have, and a menu that opens in it needs its place inside.

**KeyHint**: shows a key that `useKey` made work. A `Button` shows its own.

```tsx
<KeyHint k="n">add a term</KeyHint>
<KeyHint k="n" />
```

**Icon**: an icon beside words, inside a component of this folder.

```tsx
<Icon of={House} />
```

`AppShell`, `NavItem`, `SideLink`, `BarePage`, `KeyList`, `LiveRegion`,
`PageLanguage`, `ToastProvider` and `RunNotifications` (from `web/runs/`) are
the app's (`web/app/App.tsx`). A screen does not use them.
