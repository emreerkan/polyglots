import { useState } from 'react'
import type { ProjectInfo, ProjectSearchAnswer } from '../../../src/serve/api-types.js'
import { withQuery } from '../../lib/api.js'
import { useApi } from '../../lib/use-api.js'
import { Button, Callout, Loaded, Table } from '../../ui/index.js'
import { strings } from './strings.js'

/** A project by its name, and by the path that tells two of one name apart. */
export function ProjectName({ project: { name, path } }: { project: Pick<ProjectInfo, 'name' | 'path'> }) {
  return name === undefined ? <bdi><code>{path}</code></bdi> : <><bdi dir="auto">{name}</bdi> <bdi><code>{path}</code></bdi></>
}

export const nameOf = ({ name, path }: Pick<ProjectInfo, 'name' | 'path'>): string => name ?? path

interface FoundProps {
  /** What was typed, once the typing has paused. */
  text: string
  chosen: ReadonlyArray<ProjectInfo>
  onAdd: (project: ProjectInfo) => void
}

/** What the directories and the list of WordPress have by this name. The server keeps every answer, so an earlier text is there at once. */
export function Found({ text, chosen, onAdd }: FoundProps) {
  const { data, error, reload } = useApi<ProjectSearchAnswer>(withQuery('/api/projects/search', { text, chosen: chosen.length === 0 ? undefined : chosen.map(({ id }) => id).join(',') }))
  // The last ones stay until the next are there, or the page would jump at
  // every pause in the typing.
  const [shown, setShown] = useState<ProjectSearchAnswer>()
  if (data !== undefined && data !== shown) setShown(data)
  return (
    <Loaded from={{ data: shown, error, reload }} label={strings.searching}>
      {({ projects, isListed, failed }) => (
        <>
          {isListed && <p>{strings.isListed}</p>}
          {projects.length > 0 && (
            <Table
              label={strings.found}
              rows={projects}
              columns={[
                { id: 'name', label: strings.columns.name, render: (project) => <ProjectName project={project} /> },
                { id: 'kind', label: strings.columns.kind, render: ({ kind }) => strings.kinds[kind] },
                { id: 'installs', label: strings.columns.installs, align: 'end', render: ({ installs }) => (installs ? strings.installs(installs) : '') },
                { id: 'add', label: strings.columns.add, align: 'end', render: (project) => <Button onPress={() => onAdd(project)}>{strings.addOne(nameOf(project))}</Button> },
              ]}
            />
          )}
          {/* An address names its project by itself, and two letters none. */}
          {projects.length === 0 && !isListed && failed.length === 0 && isSearch(text) && <p>{strings.noneFound}</p>}
          {failed.length > 0 && <Callout tone="warn">{failed.map((source) => <p key={source}>{strings.silent[source]}</p>)}</Callout>}
        </>
      )}
    </Loaded>
  )
}

/** As searchKey in src/commands/project-search.ts tells them apart. */
export const isSearch = (text: string): boolean => [...text.trim()].length >= 3 && !text.includes('/')
