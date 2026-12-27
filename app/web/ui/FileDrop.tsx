import FileUp from 'lucide-react/icons/file-up'
import { useState } from 'react'
import { DropZone, Text } from 'react-aria-components/DropZone'
import { FileTrigger } from 'react-aria-components/FileTrigger'
import { Button } from './Button.js'
import { Icon } from './Icon.js'
import { sizeText, strings } from './strings.js'
import './FileDrop.css'

export interface FileDropProps {
  /** "Drop a .po file here" */
  label: string
  /** The words of the button that opens the system's file dialog. */
  buttonLabel: string
  /** The endings it takes: ['.po']. Upper case or lower does not matter. */
  accept: ReadonlyArray<string>
  maxBytes?: number
  note?: string
  /** Called with a file that has a right ending and size. */
  onFile: (file: File) => void
  isDisabled?: boolean
}

/**
 * Takes one file: dropped, chosen, or pasted with the keyboard. It says itself
 * why it does not take one. What becomes of the file is the screen's to show.
 */
export function FileDrop({ label, buttonLabel, accept, maxBytes, note, onFile, isDisabled = false }: FileDropProps) {
  const [refusal, setRefusal] = useState<string>()

  function take(files: File[]): void {
    const [file] = files
    const why =
      file === undefined ? strings.notAFile
      : files.length > 1 ? strings.oneFile
      : !accept.some((ending) => file.name.toLowerCase().endsWith(ending.toLowerCase())) ? strings.wrongKind(accept.join(', '))
      : maxBytes !== undefined && file.size > maxBytes ? strings.tooLarge(sizeText(maxBytes))
      : undefined
    setRefusal(why)
    if (why === undefined) onFile(file!)
  }

  return (
    <DropZone
      className="ui-drop"
      isDisabled={isDisabled}
      onDrop={(event) => {
        const files = event.items.filter((item) => item.kind === 'file').map((item) => item.getFile())
        void Promise.all(files).then(take, () => setRefusal(strings.notAFile))
      }}
    >
      <Icon of={FileUp} />
      <Text slot="label" className="ui-drop-label">{label}</Text>
      {note !== undefined && <span className="ui-drop-note">{note}</span>}
      <FileTrigger acceptedFileTypes={accept} onSelect={(list) => take([...(list ?? [])])}>
        <Button isDisabled={isDisabled} onPress={() => {}}>{buttonLabel}</Button>
      </FileTrigger>
      {refusal !== undefined && <p role="alert" className="ui-error">{refusal}</p>}
    </DropZone>
  )
}
