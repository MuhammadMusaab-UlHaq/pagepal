import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react'
import { handGazeTarget } from '../attention/camera.ts'
import type { HandCommand } from '../attention/handCommands.ts'
import type { ParagraphRect } from '../attention/gaze.ts'
import { useSpeech } from '../voice/speech.ts'

export interface HandActions {
  offer?: { id: string; kind: string }
  selected: string | null
  layout: () => ParagraphRect[]
  text: (id: string) => string | undefined
  explain: (id: string) => void
  save: (id: string) => Promise<void>
  respond: (yes: boolean) => void
  zoom?: (direction: number) => void
}

type Pending = { kind: 'Explain' | 'Bookmark' | 'Accept'; id: string; excerpt: string; rect?: ParagraphRect }
const PREVIEW_MS = 5000

export function useHandActions(
  actions: HandActions,
  active: boolean,
  viewport: RefObject<HTMLDivElement | null>,
) {
  const [pending, setPending] = useState<Pending | null>(null)
  const [notice, setNotice] = useState('')
  const [pointing, setPointing] = useState(false)
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null)
  const pointed = useRef<{ id: string; at: number } | null>(null)
  const stroke = useRef<number | null>(null)
  const consumed = useRef(false)
  const { speakingKey } = useSpeech()
  const offerId = actions.offer?.id

  useEffect(() => {
    setPending(null)
    setCursor(null)
    pointed.current = null
    stroke.current = null
    if (!active) setPointing(false)
  }, [active, viewport, offerId, pointing])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 2200)
    return () => clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!active) return
    const events = new AbortController()
    const opts = { signal: events.signal, capture: true }
    function cancel() {
      setPending(null)
      pointed.current = null
      setCursor(null)
    }
    viewport.current?.addEventListener('scroll', cancel, opts)
    window.addEventListener(
      'focusin',
      (event) => {
        if (
          event.target instanceof Element &&
          event.target.matches('input,textarea,select,[contenteditable="true"]')
        )
          cancel()
      },
      opts,
    )
    for (const name of ['blur', 'resize', 'visibilitychange']) window.addEventListener(name, cancel, opts)
    window.addEventListener(
      'pointerdown',
      (event) => {
        if (!(event.target instanceof Element && event.target.closest('.hand-confirm'))) cancel()
      },
      opts,
    )
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') {
          cancel()
          setPointing(false)
        }
      },
      opts,
    )
    return () => events.abort()
  }, [active, viewport])

  useEffect(() => {
    if (!pending) return
    const timer = setTimeout(() => setPending(null), PREVIEW_MS)
    return () => clearTimeout(timer)
  }, [pending])

  function confirm() {
    if (!pending || !active || consumed.current || document.hidden || !document.hasFocus()) return
    consumed.current = true
    setPending(null)
    if (pending.kind === 'Accept') {
      if (offerId === pending.id) actions.respond(true)
      return
    }
    if (offerId || !actions.layout().some((r) => r.id === pending.id)) return
    if (pending.kind === 'Explain') actions.explain(pending.id)
    else
      void actions.save(pending.id).then(
        () => setNotice('Bookmarked'),
        () => setNotice('Could not save bookmark'),
      )
  }

  const gesture = useEffectEvent((command: HandCommand) => {
    if (!active) return
    const { kind } = command
    if (kind === 'clear') {
      setCursor(null)
      stroke.current = null
      return
    }
    if (pending) {
      if (kind === 'up') confirm()
      if (kind === 'down') setPending(null)
      return
    }
    if (kind === 'zoom') {
      if (actions.zoom) actions.zoom(command.direction)
      else setNotice('Two-hand zoom is available in PDF view')
      return
    }
    if (kind === 'point') {
      if (!pointing) return
      const clamp = (v: number) => Math.max(0, Math.min(1, (v - 0.15) / 0.7))
      const x = clamp(command.point.x) * innerWidth
      const y = clamp(command.point.y) * innerHeight
      setCursor({ x, y })
      const cat = document.querySelector<HTMLElement>('.study-cat')
      const box = cat?.getBoundingClientRect()
      if (
        cat &&
        box &&
        !speakingKey &&
        !offerId &&
        x >= box.left &&
        x <= box.right &&
        y >= box.top &&
        y <= box.bottom
      ) {
        pointed.current = null
        stroke.current ??= x
        if (
          Math.abs(x - stroke.current) > box.width * 0.18 &&
          !cat.getAnimations().some((a) => a.id === 'pet')
        ) {
          cat.animate(
            [
              { translate: '0 0' },
              { translate: '0 -6px', rotate: '-3deg', offset: 0.4 },
              { translate: '0 0' },
            ],
            { id: 'pet', duration: 650, easing: 'ease-out' },
          )
          setNotice('♥')
          stroke.current = x
        }
        return
      }
      stroke.current = null
      const hit = actions.layout().find((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
      pointed.current = hit ? { id: hit.id, at: performance.now() } : null
      return
    }
    consumed.current = false
    if (actions.offer) {
      if (kind === 'down') actions.respond(false)
      if (kind === 'up')
        setPending({
          kind: 'Accept',
          id: actions.offer.id,
          excerpt: 'Accept the ' + actions.offer.kind + ' suggestion?',
        })
      return
    }
    if (kind !== 'hold' && kind !== 'victory') return
    const id = pointing
      ? pointed.current && performance.now() - pointed.current.at < 2000
        ? pointed.current.id
        : null
      : (actions.selected ?? handGazeTarget())
    const rect = id && actions.layout().find((r) => r.id === id)
    const text = id && actions.text(id)
    if (!id || !rect || !text) {
      setNotice('Select a paragraph in Text view or use Point first.')
      return
    }
    setPending({ kind: kind === 'victory' ? 'Bookmark' : 'Explain', id, rect, excerpt: text.slice(0, 120) })
  })

  const rect = pending?.rect
  const ui = active && (
    <>
      <button
        type="button"
        className="hand-toggle"
        aria-pressed={pointing}
        onClick={() => setPointing(!pointing)}
      >
        Point
      </button>
      {cursor && !pending && <span className="hand-cursor" style={{ left: cursor.x, top: cursor.y }} />}
      {rect && (
        <span
          className="hand-outline"
          style={{
            left: rect.left,
            top: rect.top,
            width: rect.right - rect.left,
            height: rect.bottom - rect.top,
          }}
        />
      )}
      {pending ? (
        <div className="hand-confirm">
          <div>{pending.excerpt}</div>
          <p>
            {pending.kind !== 'Bookmark' && 'This sends the selected text to Groq. '}Relax, then give a
            thumbs-up to confirm or thumbs-down to cancel.
          </p>
          <button type="button" onClick={() => setPending(null)}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={confirm}>
            {pending.kind}
          </button>
        </div>
      ) : (
        notice && (
          <span className="hand-feedback" data-visible="true" role="status">
            {notice}
          </span>
        )
      )}
    </>
  )
  return { gesture, ui }
}
