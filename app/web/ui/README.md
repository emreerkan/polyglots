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
   `EntryList` and `<TextField isCatalogueText>` do that. Anywhere else, use
   `<bdi dir="auto">`.
6. **Icons** come from lucide, each from its own file:
   `import House from 'lucide-react/icons/house'`. No emoji.
7. **A tone has one meaning**, and words beside it that say the same:
   `success` is good as it is, `accent` was done by polyglots, `warn` needs the
   person, `danger` failed, `neutral` is none of these.

`test/scripts/web-source.test.ts` checks 2, 3, 5 and 6.

## Keys

A button takes its letter as a prop, shows it and works by it:

```tsx
<Button shortcut="p" onPress={pause}>Pause</Button>
```

A letter without a button is `useKey('n', add, { label: 'Add a term' })`, from
`web/lib/keys.ts`. Both are in the list behind `?` by themselves, and do
nothing while a field, a list or a dialog has the focus.

Taken everywhere: `h r t f s g c` (the sections), `?` (all keys) and `l`
(change locale). `p` and `x` pause and stop a run, and mean nothing else. A
letter that is taken twice throws.

## What else a screen uses

- `useApi<T>(path, { on })` from `web/lib/use-api.ts`: what the server says,
  asked again when it changes. The types are in `src/serve/api-types.ts`.
- `api.post<T>(path, body)` from `web/lib/api.ts`: what a button does. It
  throws an `ApiError` whose `message` can be shown.
- `events.watchJob(id, onEvent)` from `web/lib/events.ts`: a run as it goes.
  It returns the way to stop, which a `useEffect` gives back.
- `useRouter()` from `web/app/router.tsx`: `segments` for what follows the
  section in the address, `navigate` after something was done. A link is a
  plain `<a href="/settings">`.
- A screen is the default export of `web/screens/<area>/index.tsx`, takes no
  props, and begins with one `PageHeader` or an `EmptyState isPage`.

## The components

**PageHeader**: the first thing on a screen, once.

```tsx
<PageHeader section="Review" title="WooCommerce" actions={<Button onPress={save}>Download</Button>}>
  <code>woo-tr.po</code> · 1,359 strings</PageHeader>
```

**Panel**, **Stack**: a sheet for what belongs together; a gap without the sheet.

```tsx
<Panel title="Result" note="today">…</Panel>
<Stack>…</Stack>
```

**Button**, **Actions**: does something, or leads somewhere with `href`.

```tsx
<Actions><Button variant="primary" isPending={isStarting} onPress={start}>Start the review</Button>
  <Button icon={RotateCcw} isIconOnly onPress={reload}>Load again</Button></Actions>
```

**CopyButton**: copies a text and says so.

```tsx
<TextField label="Reply" rows={8} isMono isReadOnly value={reply} />
<CopyButton text={reply}>Copy the reply</CopyButton>
```

**TextField**: text a person types, or reads and copies.

```tsx
<TextField label="User name" description="On WordPress.org." error={problem}
  value={name} onChange={setName} />
```

**Select**: one of many. **RadioGroup**: one of a few, all to be seen.

```tsx
<Select label="Locale" options={[{ id: 'tr', label: 'Türkçe' }]} value={locale} onChange={setLocale} />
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

**Dialog**: asks before going on. `isWarning` when something is lost by it.

```tsx
<Dialog title="Stop this review?" isWarning isOpen={isAsking} onClose={close}
  actions={<Button variant="danger" onPress={stop}>Stop it</Button>}>What is done is kept.</Dialog>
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

**StatGrid**, **StatTile**: numbers at a glance.

```tsx
<StatGrid><StatTile value={312} label="approved" />
  <StatTile value={37} label="need you" /></StatGrid>
```

**Tag**: the state of one thing among others.

```tsx
<Tag tone="warn">Needs you</Tag>
<Tag>Waiting</Tag>
```

**EntryList**: strings of a catalogue and what became of them.

```tsx
<EntryList title="Latest strings" note="490 of 1,359" empty="None yet." translationLang="tr"
  entries={[{ id: '1', source: 'Cart', translation: 'Sepet', tone: 'success', status: 'Approved' }]} />
```

**Table**: things with several values each. A cell can hold a `Tag` or a link.

```tsx
<Table label="Runs" rows={runs} empty="No run yet."
  columns={[{ id: 'file', label: 'File', render: (run) => run.title }]} />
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

`AppShell`, `NavItem`, `SideLink`, `BarePage`, `KeyList` and `ToastProvider`
are the app's (`web/app/App.tsx`). A screen does not use them.
