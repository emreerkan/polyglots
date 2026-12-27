import type { ReactNode } from 'react'
import { Tab, TabList, TabPanel, Tabs as AriaTabs } from 'react-aria-components/Tabs'
import './Panel.css'
import './Tabs.css'

export interface TabsProps<T extends string> {
  /** What the parts are parts of, for a screen reader. */
  label: string
  /** The content stands one below the other, as on a page. That of the others is not drawn, and forgets what it held. */
  tabs: ReadonlyArray<{ id: T; label: string; content: ReactNode }>
  value: T
  onChange: (value: T) => void
}

/**
 * Two to about six parts of one screen, of which a person needs one at a time:
 * the settings. Not for steps, which have an order (Steps), nor for another
 * way to see the same (Segments). Keep the one that is open in the address, so
 * that a link and the way back lead to it.
 */
export function Tabs<T extends string>({ label, tabs, value, onChange }: TabsProps<T>) {
  return (
    <AriaTabs className="ui-stack" selectedKey={value} onSelectionChange={(key) => onChange(key as T)}>
      <TabList className="ui-tabs" aria-label={label}>
        {tabs.map(({ id, label }) => <Tab key={id} id={id} className="ui-tab">{label}</Tab>)}
      </TabList>
      {tabs.map(({ id, content }) => <TabPanel key={id} id={id} className="ui-stack ui-tab-panel">{content}</TabPanel>)}
    </AriaTabs>
  )
}
