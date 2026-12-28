import ArrowDownToLine from 'lucide-react/icons/arrow-down-to-line'
import Book from 'lucide-react/icons/book'
import ChartNoAxesColumn from 'lucide-react/icons/chart-no-axes-column'
import CircleCheck from 'lucide-react/icons/circle-check'
import House from 'lucide-react/icons/house'
import Languages from 'lucide-react/icons/languages'
import SlidersHorizontal from 'lucide-react/icons/sliders-horizontal'
import type { IconType } from '../ui/index.js'
import { strings } from './strings.js'

export type SectionId = keyof typeof strings.sections

export interface Section {
  id: SectionId
  path: string
  label: string
  icon: IconType
  key: string
}

/**
 * The sections, in the order of the sidebar. The sidebar, the letters and the
 * router read this one list. The letters are those of the terminal app where
 * it has the same section. The setup is not here: it is a wizard that the home
 * page leads to, and that opens by itself at the first start.
 */
export const SECTIONS: ReadonlyArray<Section> = [
  { id: 'home', path: '/', icon: House, key: 'h' },
  { id: 'review', path: '/review', icon: CircleCheck, key: 'r' },
  { id: 'translate', path: '/translate', icon: Languages, key: 't' },
  { id: 'fetch', path: '/fetch', icon: ArrowDownToLine, key: 'f' },
  { id: 'stats', path: '/stats', icon: ChartNoAxesColumn, key: 's' },
  { id: 'glossary', path: '/glossary', icon: Book, key: 'g' },
  { id: 'settings', path: '/settings', icon: SlidersHorizontal, key: 'c' },
].map((section) => ({ ...section, id: section.id as SectionId, label: strings.sections[section.id as SectionId] }))
