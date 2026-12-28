import Download from 'lucide-react/icons/download'
import FileText from 'lucide-react/icons/file-text'
import Moon from 'lucide-react/icons/moon'
import Pause from 'lucide-react/icons/pause'
import RotateCcw from 'lucide-react/icons/rotate-ccw'
import Square from 'lucide-react/icons/square'
import Sun from 'lucide-react/icons/sun'
import { useState } from 'react'
import {
  Actions, Button, Callout, Checkbox, CheckboxGroup, ComboBox, CopyButton, Dialog, Digits, Embedded, EmptyState, EntryList, ExternalLink, FileDrop, FileRow, Form, Icon,
  aboutText, KeyHint, Loaded, NumberField, numberText, PageHeader, Panel, ProgressBar, RadioGroup, Segments, Select, Stack, StatGrid, StatTile, StatusList, Steps, Switch, Table, Tabs,
  Tag, TextField, timeText, useToast, WorkItem, WorkList, type Entry,
} from '../../ui/index.js'
import { useRouter } from '../router.js'
import { Runs } from './Runs.js'

// Every component in its states, at /_ui, for whoever changes one or wants to
// know which there are. Nothing leads here, and its words stay in this file,
// since nobody will translate them. What is a whole page, and what has keys
// that this page has too, has an address of its own below it.

const ENTRIES: Entry[] = [
  { id: '1', source: 'Add to cart', translation: 'Sepete ekle', tone: 'success', status: 'Approved' },
  { id: '2', source: 'Your order has been received.', translation: 'Siparişiniz alındı.', was: 'Siparişiniz Alındı.', tone: 'accent', status: 'Repaired' },
  { id: '3', source: 'Backorder', translation: 'Ön sipariş', note: 'the glossary says “yok satan”', tone: 'warn', status: 'Needs you' },
  { id: '4', source: '%d items in your cart', translation: 'لديك %d عناصر في سلتك', tone: 'success', status: 'Approved' },
  { id: '5', source: 'This one has <strong>markup</strong> in it and goes on for so long that no window has the room for all of it, so it shows its beginning, and a button for the rest of it, which is here: the end.', tone: 'neutral', status: 'Waiting' },
  { id: '6', source: 'Coupon code', note: 'the batch failed', tone: 'danger', status: 'Not reviewed' },
]

const RUNS = [
  { id: 'a', file: 'wp-plugins-woocommerce-dev-tr.po', state: 'Finished', strings: 1359, startedAt: 1_798_000_000_000 },
  { id: 'b', file: 'wp-themes-twentytwentysix-tr.po', state: 'Stopped', strings: 84, startedAt: 1_797_900_000_000 },
]

const REVIEWERS = [
  { id: 'claude', label: 'Claude', description: 'Uses your Claude subscription' },
  { id: 'codex', label: 'ChatGPT', description: 'Uses your ChatGPT subscription' },
  { id: 'none', label: 'None', description: 'Rules only, no AI' },
] as const

const LOCALES = [
  { id: 'ar', label: 'العربية', description: 'Arabic' },
  { id: 'de', label: 'Deutsch', description: 'German' },
  { id: 'nl', label: 'Nederlands', description: 'Dutch' },
  { id: 'pt-br', label: 'Português do Brasil', description: 'Portuguese (Brazil)' },
  { id: 'tr', label: 'Türkçe', description: 'Turkish' },
]

type Reviewer = (typeof REVIEWERS)[number]['id']

function RunPart() {
  const [isPaused, setPaused] = useState(false)
  const [isAsking, setAsking] = useState(false)
  return (
    <>
      <PageHeader section="Review" title="WooCommerce, development" actions={<Button icon={Download} onPress={() => {}}>Download</Button>}>
        <code>wp-plugins-woocommerce-dev-tr.po</code> · 1,359 strings · Claude, sonnet
      </PageHeader>
      <Panel>
        <ProgressBar label="Batch 5 of 14" time="1:40" note={isPaused ? 'paused' : 'about 6 minutes left'} value={5} max={14} isWorking isPaused={isPaused} />
        <StatGrid>
          <StatTile value={312} label="approved" />
          <StatTile value={141} label="repaired" />
          <StatTile value={37} label="need you" />
          <StatTile value={244} label="settled from memory" />
        </StatGrid>
        <Actions>
          <Button icon={isPaused ? RotateCcw : Pause} shortcut="p" onPress={() => setPaused(!isPaused)}>{isPaused ? 'Resume' : 'Pause'}</Button>
          <Button icon={Square} shortcut="x" onPress={() => setAsking(true)}>Stop</Button>
        </Actions>
        <Dialog
          title="Stop this review?"
          isWarning
          isOpen={isAsking}
          onClose={() => setAsking(false)}
          actions={
            <>
              <Button onPress={() => setAsking(false)}>Go on</Button>
              <Button variant="danger" onPress={() => setAsking(false)}>Stop it</Button>
            </>
          }
        >
          What is reviewed is kept, and the next review of this file goes on from there.
        </Dialog>
      </Panel>
      <Panel>
        <EntryList title="Latest strings" note="490 of 1,359" entries={ENTRIES} translationLang="tr" />
      </Panel>
    </>
  )
}

function FieldPart() {
  const [text, setText] = useState('')
  const [address, setAddress] = useState('woocommerce')
  const [reviewer, setReviewer] = useState<Reviewer | null>(null)
  const [locale, setLocale] = useState<string | null>(null)
  const [engine, setEngine] = useState<Reviewer>('claude')
  const [isOn, setOn] = useState(true)
  const [isChecked, setChecked] = useState(true)
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const [batchSize, setBatchSize] = useState<number | null>(100)
  const [chosen, setChosen] = useState<Reviewer[]>(['claude'])
  return (
    <Panel title="Fields">
      <TextField label="WordPress.org user name" description="Your reply links to your translations with it." placeholder="your-name" value={text} onChange={setText} />
      <TextField label="Address of the project" type="url" value={address} onChange={setAddress} error={address.startsWith('https://') ? undefined : 'This is not an address of translate.wordpress.org.'} />
      <TextField label="Reply" rows={3} isMono isReadOnly value={'<p>Thank you for your translations.</p>\n<p>141 strings were repaired.</p>'} />
      <TextField label="Translation" isCatalogueText value="لديك %d عناصر في سلتك" onChange={() => {}} />
      <ComboBox label="Locale" options={LOCALES} value={locale} onChange={setLocale} placeholder="Type to search" description="By its name, its English name or its code." />
      <Select label="Review AI" options={REVIEWERS} value={reviewer} onChange={setReviewer} placeholder="Choose one" description="Who judges the translations." />
      <RadioGroup label="Machine translation" options={REVIEWERS} value={engine} onChange={setEngine} />
      <NumberField label="Batch size" description="From 1 to 500 strings are sent at once." min={1} max={500} value={batchSize} onChange={setBatchSize} />
      <CheckboxGroup label="Reviewers to compare" description="Each reviews the whole file." options={REVIEWERS} value={chosen} onChange={setChosen} />
      <Switch label="Share usage totals" description="Counts only, no text and no names." isSelected={isOn} onChange={setOn} />
      <Checkbox label="Rules only" description="No AI is asked." isSelected={isChecked} onChange={setChecked} />
      <Checkbox label="All projects" isIndeterminate isSelected={false} onChange={() => {}} />
      <Segments label="Theme" segments={[{ id: 'light', label: 'Light', icon: Sun }, { id: 'dark', label: 'Dark', icon: Moon }]} value={theme} onChange={setTheme} />
    </Panel>
  )
}

function FieldStatePart() {
  const nothing = () => {}
  return (
    <>
      <Panel title="Fields with an error">
        <Form onSubmit={nothing}>
          <TextField label="User name" value="" onChange={nothing} error="Enter your WordPress.org user name." />
          <Select label="Review AI" options={REVIEWERS} value={null} onChange={nothing} error="Choose a review AI." />
          <ComboBox label="Locale" options={LOCALES} value={null} onChange={nothing} error="Choose a locale." />
          <RadioGroup label="Machine translation" options={REVIEWERS} value={null} onChange={nothing} error="Choose an engine." />
          <NumberField label="Batch size" value={null} onChange={nothing} error="Enter a number." />
          <CheckboxGroup label="Projects" options={REVIEWERS} value={[]} onChange={nothing} error="Choose at least one." />
          <Switch label="Start when I sign in" isSelected={false} onChange={nothing} error="The system did not allow it." />
          <Checkbox label="I have read it" isSelected={false} onChange={nothing} error="Read it first." />
          <Actions><Button isSubmit variant="primary">Save</Button></Actions>
        </Form>
      </Panel>
      <Panel title="Fields that are off">
        <TextField label="User name" value="your-name" isDisabled />
        <Select label="Review AI" options={REVIEWERS} value="claude" onChange={nothing} isDisabled />
        <ComboBox label="Locale" options={LOCALES} value="tr" onChange={nothing} isDisabled />
        <RadioGroup label="Machine translation" options={REVIEWERS} value="claude" onChange={nothing} isDisabled />
        <NumberField label="Batch size" value={100} onChange={nothing} isDisabled />
        <CheckboxGroup label="Reviewers to compare" options={REVIEWERS} value={['codex']} onChange={nothing} isDisabled />
        <Switch label="Share usage totals" isSelected onChange={nothing} isDisabled />
        <Checkbox label="Rules only" isSelected onChange={nothing} isDisabled />
      </Panel>
      <Panel title="An answer on its way, failed, and failed after one came">
        <Loaded from={{ data: undefined, error: undefined, reload: nothing }} label="Loading your runs">{() => null}</Loaded>
        <Loaded from={{ data: undefined, error: { message: 'polyglots does not answer. Open it again from its shortcut.' }, reload: nothing }} label="Loading your runs">{() => null}</Loaded>
        <Loaded from={{ data: ['Found before'], error: { message: 'The memory is being updated.' }, reload: nothing }} label="Loading your runs">
          {(names) => <EntryList entries={names.map((name) => ({ id: name, source: name, tone: 'neutral', status: 'Kept' }))} />}
        </Loaded>
      </Panel>
      <FileDrop label="Not while a review runs" buttonLabel="Choose a file" accept={['.po']} onFile={nothing} isDisabled />
    </>
  )
}

function StatePart() {
  const toast = useToast()
  const [step, setStep] = useState('ai')
  const [isOpen, setOpen] = useState(false)
  const [isAdding, setAdding] = useState(false)
  const [term, setTerm] = useState('')
  const [tab, setTab] = useState<'general' | 'about'>('general')
  return (
    <>
      <Panel title="Buttons" note="one primary in a screen">
        <Actions>
          <Button variant="primary" onPress={() => {}}>Start the review</Button>
          <Button onPress={() => {}}>Secondary</Button>
          <Button variant="quiet" onPress={() => {}}>Quiet</Button>
          <Button variant="danger" onPress={() => {}}>Remove</Button>
          <Button icon={RotateCcw} isIconOnly onPress={() => {}}>Load again</Button>
          <Button isDisabled onPress={() => {}}>Disabled</Button>
          <Button isPending onPress={() => {}}>Starting</Button>
          <Button href="/review">A link</Button>
          <Button href="https://translate.wordpress.org/">To another site</Button>
          <CopyButton text="Hello">Copy the reply</CopyButton>
          <CopyButton text="" isDisabled>Not yet to copy</CopyButton>
        </Actions>
        <Actions><Button isPulsing onPress={() => {}}>What comes next</Button></Actions>
        <p>In a sentence: <a href="/settings">a place in polyglots</a>, or <ExternalLink href="https://make.wordpress.org/polyglots/">a page of another site</ExternalLink>.</p>
        <p><Icon of={FileText} /> An icon with words beside it.</p>
      </Panel>
      <Panel title="Notices">
        <Callout title="A newer version is there">Run <code>npm install -g polyglots</code> to get it.</Callout>
        <Callout tone="success">The review is finished.</Callout>
        <Callout tone="warn" title="No reviewer yet" action={<Button href="/setup">Set up</Button>}>Until there is one, only the rules are checked.</Callout>
        <Callout tone="danger" title="The review failed">Claude is not signed in. Sign in and start it again.</Callout>
        <Actions>
          <Button onPress={() => toast('Saved.', { tone: 'success' })}>Show a toast</Button>
          <Button onPress={() => toast('The file could not be saved.', { tone: 'danger' })}>Show one that stays</Button>
          <Button onPress={() => [1, 2, 3, 4, 5].forEach((n) => toast(`File ${n} could not be saved.`, { tone: 'danger' }))}>Show a crowd of them</Button>
          <Button onPress={() => setOpen(true)}>Open a dialog</Button>
          <Button onPress={() => setAdding(true)}>Open one with a field</Button>
        </Actions>
        <Dialog
          title="Add a term"
          isOpen={isAdding}
          onClose={() => setAdding(false)}
          onSubmit={() => {
            setAdding(false)
            toast(`Added ${term}.`, { tone: 'success' })
          }}
          actions={<><Button onPress={() => setAdding(false)}>Cancel</Button><Button isSubmit variant="primary" isDisabled={term === ''}>Add</Button></>}
        >
          <TextField label="Term" value={term} onChange={setTerm} description="Enter adds it too." />
        </Dialog>
        <Dialog title="About this file" isOpen={isOpen} onClose={() => setOpen(false)}>
          <p>It has 1,359 strings from 4 contributors.</p>
          <p>Escape, the cross and a press beside it close it.</p>
        </Dialog>
      </Panel>
      <Panel title="Tags, steps and progress">
        <Actions>
          <Tag>Waiting</Tag>
          <Tag tone="accent">Repaired</Tag>
          <Tag tone="success">Approved</Tag>
          <Tag tone="warn">Needs you</Tag>
          <Tag tone="danger">Failed</Tag>
          <KeyHint k="?">all keys</KeyHint>
        </Actions>
        <Steps
          label="Setup"
          steps={[{ id: 'locale', label: 'Locale', isDone: true }, { id: 'ai', label: 'Review AI' }, { id: 'keys', label: 'Keys' }]}
          current={step}
          onSelect={setStep}
        />
        <StatusList
          label="What belongs to a locale"
          items={[
            { id: 'glossary', label: 'Glossary', state: '513 terms', tone: 'success' },
            { id: 'memory', label: 'Memory', state: '5,000 of 69,302 strings', isWorking: true, value: 5000, max: 69_302 },
            { id: 'rules', label: 'Rules', state: 'Not downloaded', tone: 'warn', detail: 'There was no answer. Check your internet connection, then try again.', action: <Button onPress={() => {}}>Try again</Button> },
          ]}
        />
        <StatusList
          label="The same of another locale"
          items={[
            { id: 'glossary', label: 'Glossary', state: 'In progress', isWorking: true },
            { id: 'memory', label: 'Memory', state: 'Not available for this locale yet' },
            { id: 'rules', label: 'Rules', state: 'Waiting for its turn' },
          ]}
        />
        <ProgressBar label="A bar alone" note="5 of 14" value={5} max={14} isWorking isCompact />
        <Digits value="482913" />
        <ProgressBar label="Reading the file" />
        <ProgressBar label="Batch 1 of 14" time="0:12" note="Estimating after the first batch" value={0} max={14} isWorking />
        <Stack isTight>
          <p>One of several, with its parts close together</p>
          <ProgressBar label="Batch 5 of 14" note={`${aboutText(360_000)} left`} value={5} max={14} />
        </Stack>
        <WorkList label="One that goes on">
          <WorkItem title={<a href="/review">WooCommerce</a>} detail={<>Review <Tag>Running</Tag> for 12:30</>} bar={{ label: 'Batch 5 of 14', note: `${aboutText(360_000)} left`, value: 5, max: 14, isWorking: true }} />
        </WorkList>
        <WorkList label="Several that go on">
          <WorkItem isCompact title={<a href="/review">WooCommerce</a>} detail={<>Review <Tag>Running</Tag> for 12:30</>} bar={{ label: 'Batch 5 of 14', note: `${aboutText(360_000)} left`, value: 5, max: 14, isWorking: true }} />
          <WorkItem isCompact title={<a href="/fetch">Akismet and Jetpack</a>} detail={<>Fetch <Tag>Paused</Tag> after 1:40</>} bar={{ label: 'Batch 2 of 9', value: 2, max: 9, isPaused: true }} />
          <WorkItem isCompact title={<a href="/fetch">wp-themes/twentytwentysix</a>} detail={<>Fetch <Tag>Running</Tag> for 0:20</>} bar={{ label: '1 file finished' }} />
          <WorkItem isCompact title="a-file-of-a-terminal-tr.po" detail={<>Review <Tag>In a terminal</Tag></>} />
        </WorkList>
      </Panel>
      <Tabs
        label="Settings"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'general', label: 'General', content: <Panel title="A tab"><p>Each has its own content, one below the other as on a page.</p></Panel> },
          { id: 'about', label: 'About', content: <Stack><p>The arrow keys move between them.</p><p>Only the one that is open is drawn.</p></Stack> },
        ]}
      />
    </>
  )
}

function WholePage() {
  return (
    <EmptyState icon={FileText} title="An empty page" isPage figure={<Digits value="482913" />} action={<Button href="/_ui">All components</Button>}>
      It is all there is, so its title is the heading of the page. The number is what to look at first.
    </EmptyState>
  )
}

export default function Gallery() {
  const [, part] = useRouter().segments
  return part === 'runs' ? <Runs /> : part === 'page' ? <WholePage /> : <Components />
}

const MANY = Array.from({ length: 1359 }, (_, i) => ({ id: String(i), term: `Term ${i + 1}` }))

function Components() {
  const [taken, setTaken] = useState<string>()
  return (
    <>
      <RunPart />
      <Panel title="On pages of their own">
        <Actions><Button href="/_ui/runs">What a run has</Button><Button href="/_ui/page">An empty page</Button></Actions>
      </Panel>
      <StatePart />
      <FieldPart />
      <FieldStatePart />
      <Panel title="Runs">
        <Table
          label="Runs"
          columns={[
            { id: 'file', label: 'File', render: (run) => run.file },
            { id: 'state', label: 'State', render: (run) => <Tag tone={run.state === 'Finished' ? 'success' : 'neutral'}>{run.state}</Tag> },
            { id: 'started', label: 'Started', render: (run) => timeText(run.startedAt) },
            { id: 'strings', label: 'Strings', align: 'end', render: (run) => numberText(run.strings) },
          ]}
          rows={RUNS}
        />
        <Table label="Nothing" columns={[{ id: 'file', label: 'File', render: () => '' }]} rows={[]} empty="No run yet." />
        <EntryList title="Latest strings" entries={[]} empty="No string is decided yet." />
      </Panel>
      <Panel title="A long table" action={<a href="/glossary">All of them</a>}>
        <Table label="Terms" limit={5} columns={[{ id: 'term', label: 'Term', render: (row) => row.term }]} rows={MANY} />
      </Panel>
      <Embedded name="sample" title="A sample document" />
      <Embedded name="sample" title="The same, filling the window" isFilling />
      <FileDrop label="Drop a .po file here" note={taken ?? 'up to 50 MB'} buttonLabel="Choose a file" accept={['.po']} maxBytes={50 * 1024 * 1024} onFile={(file) => setTaken(file.name)} />
      <Panel title="A file that was chosen">
        <FileRow name="wp-plugins-woocommerce-dev-tr.po" detail="1,359 strings" state="Ready" />
        <FileRow name="wp-plugins-akismet-dev-tr.po" state="Checking…" isWorking />
        <FileRow name="broken.po" state="This file cannot be read" reason="Error parsing PO data: Invalid key name at line 6." isWarning />
        <FileRow name="photo.po" state="No strings in it" isWarning />
        <FileRow name="wp-themes-twentytwentysix-tr.po" />
      </Panel>
      <EmptyState icon={FileText} title="No file yet" action={<Button href="/fetch">Find a project</Button>}>Files you download or drop here stand in this list.</EmptyState>
    </>
  )
}
