import { Tag } from './Tag.js'
import { toneClass, type Tone } from './tone.js'
import './EntryList.css'

export interface Entry {
  /** Different for each entry in the list, and the same as long as it is that entry. */
  id: string
  /** The English text. */
  source: string
  translation?: string
  /** Words of ours about it: "was “Kupon Kodu”". */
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

/**
 * Strings of a catalogue, one line each, with what became of them. Long ones
 * are cut; the whole text shows on hover. It is for looking over, a hundred at
 * most. For rows with several values, use Table.
 */
export function EntryList({ title, note, entries, empty, translationLang }: EntryListProps) {
  const lang = translationLang === undefined ? {} : { lang: translationLang }
  return (
    <div>
      {(title !== undefined || note !== undefined) && (
        <div className="ui-entries-head">
          <h2>{title}</h2>
          <span>{note}</span>
        </div>
      )}
      {entries.length === 0 ? (
        empty !== undefined && <p className="ui-entries-empty">{empty}</p>
      ) : (
        <ul className="ui-entries">
          {entries.map(({ id, source, translation, note: about, tone, status }) => (
            <li key={id} className="ui-entry">
              <span className={`ui-entry-dot ${toneClass(tone)}`} />
              <div>
                <div className="ui-entry-source" dir="auto" lang="en" title={source}>{source}</div>
                {(translation !== undefined || about !== undefined) && (
                  <div className="ui-entry-translation" title={translation}>
                    {translation !== undefined && <bdi dir="auto" {...lang}>{translation}</bdi>}
                    {about !== undefined && `${translation === undefined ? '' : ' · '}${about}`}
                  </div>
                )}
              </div>
              <Tag tone={tone}>{status}</Tag>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
