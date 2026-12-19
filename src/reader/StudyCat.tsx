import { useEffect, useRef } from 'react'
import { useSpeech } from '../voice/speech.ts'
import { mountBuddy } from './buddy/player.ts'
import type { Signals } from './buddy/timing.ts'
import './StudyCat.css'

export function StudyCat(props: Omit<Signals, 'speaking'>) {
  const { speakingKey } = useSpeech()
  const stage = useRef<HTMLDivElement>(null)
  const cup = useRef<HTMLVideoElement>(null)
  const player = useRef<ReturnType<typeof mountBuddy> | null>(null)

  useEffect(() => {
    if (!stage.current || !cup.current || !('requestVideoFrameCallback' in HTMLVideoElement.prototype)) return
    const instance = mountBuddy(stage.current, cup.current)
    player.current = instance
    return () => {
      player.current = null
      instance.dispose()
    }
  }, [])

  useEffect(() => {
    player.current?.update({ ...props, speaking: speakingKey !== null })
  }, [props, speakingKey])

  return (
    <div className="study-cat" aria-hidden="true">
      <div className="study-scene">
        <div ref={stage} className="study-actors" />
        <img className="study-quilt" src="/buddy/blanket.png" alt="" />
        <video ref={cup} className="study-steam" src="/buddy/coffee.webm" poster="/buddy/coffee.png" muted loop playsInline />
      </div>
    </div>
  )
}
