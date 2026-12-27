import Download from 'lucide-react/icons/download'
import FileText from 'lucide-react/icons/file-text'
import Moon from 'lucide-react/icons/moon'
import Pause from 'lucide-react/icons/pause'
import RotateCcw from 'lucide-react/icons/rotate-ccw'
import Square from 'lucide-react/icons/square'
import Sun from 'lucide-react/icons/sun'
import { useState } from 'react'
import {
  Actions, Button, Callout, Checkbox, ComboBox, CopyButton, Dialog, Digits, EmptyState, EntryList, FileDrop, Form, KeyHint, Loaded, numberText, PageHeader,
  Panel, ProgressBar, RadioGroup, Segments, Select, StatGrid, StatTile, Steps, Switch, Table, Tag, TextField, timeText, useToast, type Entry,
} from '../../ui/index.js'

// Every component in its states, at /_ui, for whoever changes one or wants to
// know which there are. Nothing leads here, and its words stay in this file,
// since nobody will translate them.

const ENTRIES: Entry[] = [
  { id: '1', source: 'Add to cart', translation: 'Sepete ekle', tone: 'success', status: 'Approved' },
  { id: '2', source: 'Your order has been received.', translation: 'Siparişiniz alındı.', note: 'was “Siparişiniz Alındı.”', tone: 'accent', status: 'Repaired' },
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
  { id: 'de_DE', label: 'Deutsch', description: 'German' },
  { id: 'nl_NL', label: 'Nederlands', description: 'Dutch' },
  { id: 'pt_BR', label: 'Português do Brasil', description: 'Portuguese (Brazil)' },
  { id: 'tr_TR', label: 'Türkçe', description: 'Turkish' },
]

type Reviewer = (typeof REVIEWERS)[number]['id']

function RunPart() {
  const [isPaused, setPaused] = useState(false)
  const [isAsking, setAsking] = useState(false)
  return (
    <>
      <PageHeader section="Review" title="WooCommerce, development" actions={<Button icon={Download} onPress={() => {}}>Download</Button>}>
        <code>wp-plugins-woocommerce-dev-tr.po</code> · 1,359 strings from 4 contributors · Claude Sonnet
      </PageHeader>
      <Panel>
        <ProgressBar label="Batch 5 of 14" note={isPaused ? 'paused' : 'about 6 minutes left'} value={5} max={14} isPaused={isPaused} />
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
        <EntryList title="Latest strings" note="490 of 1,359" entries={ENTRIES} />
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
  return (
    <Panel title="Fields">
      <TextField label="WordPress.org user name" description="Your reply links to your translations with it." placeholder="your-name" value={text} onChange={setText} />
      <TextField label="Address of the project" type="url" value={address} onChange={setAddress} error={address.startsWith('https://') ? undefined : 'This is not an address of translate.wordpress.org.'} />
      <TextField label="Reply" rows={3} isMono isReadOnly value={'<p>Thank you for your translations.</p>\n<p>141 strings were repaired.</p>'} />
      <TextField label="Translation" isCatalogueText value="لديك %d عناصر في سلتك" onChange={() => {}} />
      <ComboBox label="Locale" options={LOCALES} value={locale} onChange={setLocale} placeholder="Type to search" description="By its name, its English name or its code." />
      <Select label="Reviewer" options={REVIEWERS} value={reviewer} onChange={setReviewer} placeholder="Choose one" description="Who judges the translations." />
      <RadioGroup label="Draft engine" options={REVIEWERS} value={engine} onChange={setEngine} />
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
          <Select label="Reviewer" options={REVIEWERS} value={null} onChange={nothing} error="Choose a reviewer." />
          <ComboBox label="Locale" options={LOCALES} value={null} onChange={nothing} error="Choose a locale." />
          <RadioGroup label="Draft engine" options={REVIEWERS} value={null} onChange={nothing} error="Choose an engine." />
          <Switch label="Start when I sign in" isSelected={false} onChange={nothing} error="The system did not allow it." />
          <Checkbox label="I have read it" isSelected={false} onChange={nothing} error="Read it first." />
          <Actions><Button isSubmit variant="primary">Save</Button></Actions>
        </Form>
      </Panel>
      <Panel title="Fields that are off">
        <TextField label="User name" value="your-name" isDisabled />
        <Select label="Reviewer" options={REVIEWERS} value="claude" onChange={nothing} isDisabled />
        <ComboBox label="Locale" options={LOCALES} value="tr_TR" onChange={nothing} isDisabled />
        <RadioGroup label="Draft engine" options={REVIEWERS} value="claude" onChange={nothing} isDisabled />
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
          <CopyButton text="Hello">Copy the reply</CopyButton>
          <CopyButton text="" isDisabled>Not yet to copy</CopyButton>
        </Actions>
      </Panel>
      <Panel title="Notices">
        <Callout title="A newer version is there">Run <code>npm install -g polyglots</code> to get it.</Callout>
        <Callout tone="success">The review is finished.</Callout>
        <Callout tone="warn" title="No reviewer yet" action={<Button href="/setup">Set up</Button>}>Until there is one, only the rules are checked.</Callout>
        <Callout tone="danger" title="The review failed">Claude is not signed in. Sign in and start it again.</Callout>
        <Actions>
          <Button onPress={() => toast('Saved.', { tone: 'success' })}>Show a toast</Button>
          <Button onPress={() => toast('The file could not be saved.', { tone: 'danger' })}>Show one that stays</Button>
          <Button onPress={() => setOpen(true)}>Open a dialog</Button>
        </Actions>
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
          steps={[{ id: 'locale', label: 'Locale', isDone: true }, { id: 'ai', label: 'Reviewer' }, { id: 'keys', label: 'Keys' }]}
          current={step}
          onSelect={setStep}
        />
        <Digits value="482913" />
        <ProgressBar label="Reading the file" />
      </Panel>
    </>
  )
}

export default function Gallery() {
  const [taken, setTaken] = useState<string>()
  return (
    <>
      <RunPart />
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
      <FileDrop label="Drop a .po file here" note={taken ?? 'up to 50 MB'} buttonLabel="Choose a file" accept={['.po']} maxBytes={50 * 1024 * 1024} onFile={(file) => setTaken(file.name)} />
      <EmptyState icon={FileText} title="No file yet" action={<Button href="/fetch">Find a project</Button>}>Files you download or drop here stand in this list.</EmptyState>
    </>
  )
}
