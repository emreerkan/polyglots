# The design system

Everything a screen shows comes from `web/ui`. To see it all, in every state,
open `/_ui` in the running page.

## Rules

1. **Use these components.** `import { Button, Panel } from '../../ui/index.js'`.
   If one lacks something you need, change the component, for everybody.
2. **A screen has no styles.** No CSS file, no `className`, no `style`. What a
   screen returns stands one below the other with a gap, and so does what is
   in a `Panel`; `Actions` puts buttons side by side.
3. **Tokens only.** Inside `web/ui`, every colour is a variable of
   `tokens.css`, where it has its light and its dark value. Sizes on an axis
   are logical: `inline-size`, `margin-block-start`, never `width` or `left`.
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

`test/scripts/web-source.test.ts` reads the code and checks 2, 3, 6 and, of 5,
that no HTML is made out of text. That text from a file has its own direction
is for you to see to: no test knows where a text comes from. Rules 1, 4 and 7
are for a reviewer.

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

## What else a screen uses

- `useApi<T>(path, { on })` from `web/lib/use-api.ts`: what the server says,
  asked again when it changes. Show it through `Loaded`, below. The types are
  in `src/serve/api-types.ts`.
- `api.post<T>(path, body)` from `web/lib/api.ts`: what a button does. It
  throws an `ApiError` whose `message` can be shown.
- `useJob(id)` from `web/lib/use-job.ts`: a run and all its events, kept up to
  date while it goes. It goes through `Loaded` too. What the events come to is
  the reducers' to say, in `src/progress/`: the terminal app has the same ones.
- `events.watchJob(id, onEvent)` from `web/lib/events.ts`: what `useJob` is
  made of, for what is no list of events.
- `saveFile(name, blob)` from `web/lib/save-file.ts`: saves what `api.blob`
  gave. A link to a file of the server cannot work, as it has no token.
- `useSettled(value, ms)` from `web/lib/use-settled.ts`: what was typed, once
  the typing has paused, for a question to the server.
- What every run needs, from `web/runs/`: see below.
- `useRouter()` from `web/app/router.tsx`: `segments` for what follows the
  section in the address, `query` for what follows the question mark,
  `navigate` after something was done. A link is a
  plain `<a href="/settings">`.
- A screen stays while the address changes inside its section, and so does
  its state. What belongs to one run or file gets a key, so the next one starts
  anew: `<Run key={id} id={id} />` for `/review/12` and `/review/13`.
- A screen is the default export of `web/screens/<area>/index.tsx`, takes no
  props, and begins with one `PageHeader` or an `EmptyState isPage`.
- `web/screens/review/` is a whole screen to read as an example, and
  `test/web/review.test.tsx` its tests, with the server of
  `test/web/fake-runs.ts`.

## What the screens with a run share

`web/runs/index.ts` has it, with its words, so a pause is the same everywhere.
`p` and `x` come with it.

```tsx
const { start, isStarting, problem } = useStartRun()
start({ kind: 'review', fileId })
```

starts a run once, however often it is pressed, and opens it at
`/<kind>/<id>`, unless the person has left the screen. `problem` is the
server's refusal, for a `Callout`.

```tsx
const review = useJob(id)
<Loaded from={review} label="Loading the review">
  {({ job, events }) => <RunControls job={job} events={events} stopTitle="Stop this review?" onControlled={review.reload}>
    What is reviewed is kept.</RunControls>}</Loaded>
```

has Pause or Resume, and Stop with its question. `intentOf(job, events)` says
what the run was told, for the words beside a `ProgressBar`.

```tsx
<RunFiles job={job} isMain />
```

has the files a run wrote, with Download and Show in folder. It says when a file
was changed after the run ended: a later run writes to the same one, so never
offer a result without it.

`<RunTag run={run} />` is the state of a run in a list, one of a terminal
included. What a run was started with is in `job.files`, by ids that a new
request takes. Never look for a file by its name.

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
<Stack>…</Stack>
```

**Button**, **Actions**: does something, or leads somewhere with `href`.

```tsx
<Actions><Button variant="primary" isPending={isStarting} onPress={startReview}>Start the review</Button>
  <Button icon={RotateCcw} isIconOnly onPress={reload}>Load again</Button></Actions>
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

**Form**: fields and the button that uses them, so that Enter in a field works
too. `isSubmit` takes the place of `onPress`.

```tsx
<Form onSubmit={find}><TextField label="Address" value={address} onChange={setAddress} />
  <Actions><Button isSubmit variant="primary" isPending={isLooking}>Find</Button></Actions></Form>
```

**ComboBox**: one of very many, found by typing in the label, the description
or the id.

```tsx
<ComboBox label="Locale" value={locale} onChange={setLocale} error={problem}
  options={[{ id: 'tr', label: 'Türkçe', description: 'Turkish' }]} />
```

**Select**: one of many, up to about fifteen. **RadioGroup**: one of a few, all to be seen.

```tsx
<Select label="Reviewer" options={reviewers} value={reviewer} onChange={setReviewer} />
<RadioGroup label="Engine" options={engines} value={engine} onChange={setEngine} />
```

**Switch**: a setting that changes at once. **Checkbox**: a choice for the button after it.

```tsx
<Switch label="Share usage totals" isSelected={isOn} onChange={setOn} />
<Checkbox label="Rules only" description="No AI is asked." isSelected={noAi} onChange={setNoAi} />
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

**Dialog**: asks before going on. `isWarning` when something is lost by it: then
only a button closes it.

```tsx
<Dialog title="Stop this review?" isWarning isOpen={isAsking} onClose={close}
  actions={<Button variant="danger" onPress={stop}>Stop it</Button>}>What is done is kept.</Dialog>
```

With fields in it, give it `onSubmit` and no `Form`; Enter in a field works then.

```tsx
<Dialog title="Add a term" isOpen={isAdding} onClose={close} onSubmit={add}
  actions={<Button isSubmit variant="primary">Add</Button>}><TextField label="Term" value={term} onChange={setTerm} /></Dialog>
```

**Callout**: what a person must know to go on. **useToast**: news that may pass.

```tsx
<Callout tone="danger" title="The review failed" isAnnounced>{error.message}</Callout>
const toast = useToast(); toast('Saved.', { tone: 'success' })
```

**ProgressBar**: work with an end; without a `value` the end is not known.

```tsx
<ProgressBar label="Batch 5 of 14" note="about 6 minutes left" value={5} max={14} />
<ProgressBar label="Reading the file" />
```

**StatGrid**, **StatTile**: numbers at a glance. In a sentence or a cell, write a
number with `numberText(1359)` and a time with `timeText(run.startedAt)`.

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

**Steps**: where a person is in something that has an order.

```tsx
<Steps label="Setup" current="ai" onSelect={goBackTo}
  steps={[{ id: 'locale', label: 'Locale', isDone: true }, { id: 'ai', label: 'Reviewer' }]} />
```

**EmptyState**: where something will be. `isPage` when it is all there is.

```tsx
<EmptyState icon={FileText} title="No run yet" action={<Button href="/review">Review a file</Button>}>
  Your runs stand here.</EmptyState>
```

**KeyHint**: shows a key that `useKey` made work. A `Button` shows its own.

```tsx
<KeyHint k="n">add a term</KeyHint>
<KeyHint k="n" />
```

**Icon**: an icon beside words, inside a component of this folder.

```tsx
<Icon of={House} />
```

`AppShell`, `NavItem`, `SideLink`, `BarePage`, `KeyList`, `PageLanguage` and
`ToastProvider` are the app's (`web/app/App.tsx`). A screen does not use them.
