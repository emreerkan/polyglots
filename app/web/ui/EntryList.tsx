import { Fragment, useId, useState } from 'react'
import { Button as AriaButton } from 'react-aria-components/Button'
import { strings } from './strings.js'
import { Tag } from './Tag.js'
import { toneClass, type Tone } from './tone.js'
import './EntryList.css'

export interface Entry {
  /** Different for each entry in the list, and the same as long as it is that entry. */
  id: string
  /** The English text. */
  source: string
  translation?: string
  /** What stood there before it was repaired. */
  was?: string
  /** Words of ours about it: "the glossary says “sepet”". */
  note?: string
  tone: Tone
  /** The words of its Tag: "Repaired". */
  status: string
}

export interface EntryListProps {
  title?: string
  /** How many of how many: "490 of 1,359". */
  note?: string
  entries: ReadonlyArray<Entry>
  /** Stands there while there are no entries. */
  empty?: string
  /** The language of the translations, as in "tr", so that they are read out and broken in it. */
  translationLang?: string
}

// A readme's string can be a page long. By its length and not by the room there
// is, so that no button appears and goes while a window is made wider.
const LONG = 160

/** The beginning of a long text, to the end of a word. */
function beginning(text: string): string {
  // By characters: a cut through the middle of one shows as a broken one.
  const start = [...text].slice(0, LONG).join('')
  return `${start.replace(/\s+\S*$/, '') || start}…`
}

function EntryRow({ entry, translationLang }: { entry: Entry; translationLang: string | undefined }) {
  const { source, translation, was, note, tone, status } = entry
  const [isWhole, setWhole] = useState(false)
  const id = useId()
  const isLong = [source, translation, was].some((text) => (text?.length ?? 0) > LONG)
  const shown = (text: string): string => (isWhole || text.length <= LONG ? text : beginning(text))
  // Each in its own direction: a sentence of ours can have an Arabic word in it.
  const catalogue = (text: string) => <bdi dir="auto" {...(translationLang === undefined ? {} : { lang: translationLang })}>{shown(text)}</bdi>
  const parts = [
    translation !== undefined && catalogue(translation),
    was !== undefined && <>{strings.was} “{catalogue(was)}”</>,
    // Ours, and never cut: it says why the entry is in this state.
    note,
  ].filter((part) => part !== false && part !== undefined)
  return (
    <li className="ui-entry">
      <span className={`ui-entry-dot ${toneClass(tone)}`} />
      <div className="ui-entry-text">
        <div id={id} dir="auto" lang="en">{shown(source)}</div>
        {parts.length > 0 && (
          <div className="ui-entry-translation">
            {parts.map((part, i) => <Fragment key={i}>{i > 0 && ' · '}{part}</Fragment>)}
          </div>
        )}
        {isLong && (
          // Described, since every such button in the list has the same name.
          <AriaButton className="ui-entry-more" aria-expanded={isWhole} aria-describedby={id} onPress={() => setWhole(!isWhole)}>
            {isWhole ? strings.showLess : strings.showAll}
          </AriaButton>
        )}
      </div>
      <Tag tone={tone}>{status}</Tag>
    </li>
  )
}

/**
 * Strings of a catalogue with what became of them. A long one shows its
 * beginning, and a button for the rest. It is for looking over, a hundred at
 * most. For rows with several values, use Table.
 */
export function EntryList({ title, note, entries, empty, translationLang }: EntryListProps) {
  return (
    <div>
      {(title !== undefined || note !== undefined) && (
        <div className="ui-entries-head">
          {title !== undefined && <h2>{title}</h2>}
          {note !== undefined && <span>{note}</span>}
        </div>
      )}
      {entries.length === 0 ? (
        empty !== undefined && <p className="ui-entries-empty">{empty}</p>
      ) : (
        <ul className="ui-entries">
          {entries.map((entry) => <EntryRow key={entry.id} entry={entry} translationLang={translationLang} />)}
        </ul>
      )}
    </div>
  )
}
