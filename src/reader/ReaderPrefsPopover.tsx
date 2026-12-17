import { useEffect, useRef, type RefObject } from 'react'
import {
  resetReaderPrefs,
  updateReaderPrefs,
  useReaderPrefs,
  type ReaderColumnWidth,
  type ReaderFontFamily,
  type ReaderFontSize,
  type ReaderPageTint,
  type ReaderSpacing,
} from '../readerPrefs.ts'

interface ReaderPrefsPopoverProps {
  open: boolean
  onClose: () => void
  triggerRef: RefObject<HTMLButtonElement | null>
}

export function ReaderPrefsPopover({ open, onClose, triggerRef }: ReaderPrefsPopoverProps) {
  const prefs = useReaderPrefs()
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    panelRef.current?.querySelector<HTMLButtonElement>('button')?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    function outside(event: MouseEvent) {
      if (event.target instanceof Node && !panelRef.current?.contains(event.target) && !triggerRef.current?.contains(event.target)) onClose()
    }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open, triggerRef, onClose])

  function closeAndRestoreFocus() {
    onClose()
    triggerRef.current?.focus()
  }

  return (
    <div
      hidden={!open} inert={!open}
      ref={panelRef}
      className="reader-prefs-popover"
      role="dialog"
      aria-label="Reading preferences"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        event.preventDefault()
        closeAndRestoreFocus()
      }}
    >
      <OptionGroup<ReaderFontFamily>
        label="Font"
        options={[
          ['lexend', 'Lexend'],
          ['atkinson', 'Atkinson'],
          ['literata', 'Literata'],
        ]}
        value={prefs.fontFamily}
        onChange={(fontFamily) => updateReaderPrefs({ fontFamily })}
      />
      <OptionGroup<ReaderFontSize>
        label="Text size"
        options={[
          ['sm', 'Small'],
          ['md', 'Medium'],
          ['lg', 'Large'],
        ]}
        value={prefs.fontSize}
        onChange={(fontSize) => updateReaderPrefs({ fontSize })}
      />
      <OptionGroup<ReaderSpacing>
        label="Spacing"
        options={[
          ['cozy', 'Cozy'],
          ['airy', 'Airy'],
          ['wide', 'Wide'],
        ]}
        value={prefs.spacing}
        onChange={(spacing) => updateReaderPrefs({ spacing })}
      />
      <OptionGroup<ReaderColumnWidth>
        label="Column"
        options={[
          ['narrow', 'Narrow'],
          ['standard', 'Standard'],
          ['wide', 'Wide'],
        ]}
        value={prefs.columnWidth}
        onChange={(columnWidth) => updateReaderPrefs({ columnWidth })}
      />
      <OptionGroup<ReaderPageTint>
        label="Page tint"
        options={[
          ['theme', 'Theme'],
          ['oat', 'Oat'],
          ['ivory', 'Ivory'],
          ['cocoa', 'Cocoa'],
        ]}
        value={prefs.pageTint}
        onChange={(pageTint) => updateReaderPrefs({ pageTint })}
      />
      <button
        type="button"
        role="switch"
        aria-checked={prefs.paragraphSpotlight}
        onClick={() => updateReaderPrefs({ paragraphSpotlight: !prefs.paragraphSpotlight })}
      >
        Reading-line spotlight
      </button>
      <button type="button" className="link-button" onClick={resetReaderPrefs}>
        Reset to defaults
      </button>
    </div>
  )
}

function OptionGroup<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: Array<[T, string]>
  value: T
  onChange: (value: T) => void
}) {
  return (
    <fieldset className="reader-prefs-group" role="radiogroup" aria-label={label}>
      <legend>{label}</legend>
      <div className="reader-prefs-options">
        {options.map(([option, text]) => (
          <button
            type="button"
            role="radio"
            aria-checked={value === option}
            key={option}
            onClick={() => onChange(option)}
          >
            {text}
          </button>
        ))}
      </div>
    </fieldset>
  )
}
