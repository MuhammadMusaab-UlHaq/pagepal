import { useEffect, useEffectEvent, useRef, type RefObject } from 'react'
import { resetReaderPrefs } from '../readerPrefs.ts'
import { resetAppSettings, updateAppSettings, useAppSettings } from '../settings.ts'
import { useSpeech } from '../voice/speech.ts'

interface SettingsDrawerProps {
  open: boolean
  onClose: () => void
  triggerRef: RefObject<HTMLButtonElement | null>
}

export function SettingsDrawer({ open, onClose, triggerRef }: SettingsDrawerProps) {
  const panelRef = useRef<HTMLElement>(null)
  const settings = useAppSettings()
  const speech = useSpeech()
  const closeFromListener = useEffectEvent((restoreFocus: boolean) => {
    onClose()
    if (restoreFocus) triggerRef.current?.focus()
  })
  function closeAndRestoreFocus() {
    onClose()
    triggerRef.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    const firstControl =
      panelRef.current?.querySelector<HTMLSelectElement>('select:not(:disabled)') ??
      panelRef.current?.querySelector<HTMLButtonElement>('button')
    firstControl?.focus()
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      closeFromListener(true)
    }
    const closeOutside = (event: MouseEvent) => {
      if (event.target instanceof Node && !panelRef.current?.contains(event.target) && !triggerRef.current?.contains(event.target)) {
        closeFromListener(false)
      }
    }
    window.addEventListener('keydown', closeOnEscape, true)
    document.addEventListener('mousedown', closeOutside)
    return () => {
      window.removeEventListener('keydown', closeOnEscape, true)
      document.removeEventListener('mousedown', closeOutside)
    }
  }, [open, triggerRef])

  const selectedVoiceExists = speech.voices.some((voice) => voice.voiceURI === settings.speechVoiceURI)
  return (
    <aside hidden={!open} inert={!open} ref={panelRef} className="settings-drawer" role="dialog" aria-label="Settings">
      <div className="settings-drawer-heading">
        <h2>Settings</h2>
        <button type="button" className="quiet" onClick={closeAndRestoreFocus}>
          Close settings
        </button>
      </div>
      <p className="settings-description">Reading and voice preferences are kept separately for this account in this browser.</p>
      <label htmlFor="speech-voice">Read-aloud voice</label>
      <select
        id="speech-voice"
        value={selectedVoiceExists ? settings.speechVoiceURI ?? '' : ''}
        disabled={speech.voices.length === 0}
        onChange={(event) => updateAppSettings({ speechVoiceURI: event.target.value || null })}
      >
        <option value="">Automatic on-device English voice</option>
        {speech.voices.map((voice) => (
          <option key={voice.voiceURI} value={voice.voiceURI}>
            {voice.name} · {voice.lang}
          </option>
        ))}
      </select>
      {speech.voices.length === 0 && <p className="field-hint">No on-device English voices are available right now.</p>}
      <label htmlFor="speech-rate">Speech speed</label>
      <div className="speech-rate-control">
        <input
          id="speech-rate"
          type="range"
          min="0.8"
          max="1.2"
          step="0.1"
          value={settings.speechRate}
          onChange={(event) => updateAppSettings({ speechRate: Number(event.target.value) })}
        />
        <output htmlFor="speech-rate">{settings.speechRate.toFixed(1)}×</output>
      </div>
      <p className="field-hint">Only on-device English voices are listed. Spoken text stays on this laptop.</p>
      <button
        type="button"
        className="link-button"
        onClick={() => {
          resetReaderPrefs()
          resetAppSettings()
        }}
      >
        Reset reading and voice settings
      </button>
    </aside>
  )
}
