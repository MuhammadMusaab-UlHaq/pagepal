import { useEffect, useRef, useState } from 'react'
import type { mountKitten, Pose } from './kittenScene.ts'
import type { SessionStatus } from '../attention/session.ts'
import type { InterventionKind } from '../types.ts'
import { useSpeech } from '../voice/speech.ts'
import './StudyCat.css'

interface StudyCatProps {
  status: SessionStatus
  help: InterventionKind | null
}

export function StudyCat({ status, help }: StudyCatProps) {
  const { speakingKey, speechRate } = useSpeech()
  const pose: Pose = speakingKey !== null ? 'talk' : status === 'running' ? help ?? 'read' : status
  const canvas = useRef<HTMLCanvasElement>(null)
  const [rig, setRig] = useState<ReturnType<typeof mountKitten> | null>(null)
  const [fallback, setFallback] = useState(false)

  useEffect(() => {
    const target = canvas.current
    if (!target || fallback) return
    let active = true
    let instance: ReturnType<typeof mountKitten> | undefined
    const unavailable = () => setFallback(true)
    target.addEventListener('webglcontextlost', unavailable)
    import('./kittenScene.ts').then(({ mountKitten }) => {
      if (!active) return
      instance = mountKitten(target)
      setRig(instance)
    }).catch(error => {
      console.warn('Could not start the 3D kitten', error)
      if (active) unavailable()
    })
    return () => {
      active = false
      target.removeEventListener('webglcontextlost', unavailable)
      instance?.dispose()
    }
  }, [fallback])

  useEffect(() => {
    if (!fallback) rig?.update(pose, speechRate)
  }, [rig, fallback, pose, speechRate])

  if (!fallback) {
    return <canvas ref={canvas} data-ready={!!rig} className="study-cat" data-pose={pose} aria-hidden="true" />
  }
  const sleeping = pose === 'paused'
  const happy = pose === 'ended'
  const reading = pose === 'read'

  return (
    <svg className="study-cat" data-pose={pose} viewBox="0 0 320 204" aria-hidden="true"
      fill="none" stroke="#47445a" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <radialGradient id="cat-fur" cx=".45" cy=".32" r=".72">
          <stop stopColor="#fffef9" /><stop offset=".58" stopColor="#f9f8f5" />
          <stop offset=".84" stopColor="#e1e1ea" /><stop offset="1" stopColor="#bbbcca" />
        </radialGradient>
        <linearGradient id="cat-ear" x2=".35" y2="1">
          <stop stopColor="#c27983" /><stop offset=".5" stopColor="#f6b4ba" /><stop offset="1" stopColor="#fff2e9" />
        </linearGradient>
        <linearGradient id="cat-eye" x2="0" y2="1">
          <stop stopColor="#191e30" /><stop offset=".48" stopColor="#4a6269" />
          <stop offset=".86" stopColor="#a3b9b2" /><stop offset="1" stopColor="#e4d9ad" />
        </linearGradient>
        <radialGradient id="cat-bell" cx=".34" cy=".26" r=".76">
          <stop stopColor="#fff7fb" /><stop offset=".22" stopColor="#ff9cc9" />
          <stop offset=".62" stopColor="#dd4985" /><stop offset=".91" stopColor="#862e5a" /><stop offset="1" stopColor="#ed82a8" />
        </radialGradient>
        <linearGradient id="cat-collar">
          <stop stopColor="#0c1c3d" /><stop offset=".45" stopColor="#284e8a" /><stop offset="1" stopColor="#101f46" />
        </linearGradient>
        <g id="cat-print" fill="#b5d2e9" stroke="none">
          <path d="M-4 2Q0-5 4 2Q6 6 0 5Q-6 6-4 2" />
          <circle cx="-5" cy="-2" r="1.5" /><circle cx="5" cy="-2" r="1.5" />
          <circle cx="-2" cy="-4.5" r="1.5" /><circle cx="2" cy="-4.5" r="1.5" />
        </g>
        <path id="cat-star" d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10" />
        <path id="cat-face" d="M75 91Q79 55 110 38L104 36L122 32L117 28L145 29L141 25L156 28L164 22L163 27L180 24L177 28L199 29L195 32Q233 40 245 92L249 87L248 103L254 100L248 115L254 114Q243 132 224 137L230 138L205 145L208 148Q187 146 169 154L160 152L151 155L129 149L115 149L119 145L91 139L97 137Q78 133 66 114L73 116L66 101L72 103L71 87Z" />
      </defs>

      <ellipse cx="160" cy="184" rx="151" ry="18" fill="#f6dcb6" stroke="#b68e66" />
      <ellipse cx="160" cy="184" rx="143" ry="15" fill="none" stroke="#d5ab80" strokeDasharray="4 3" />
      <ellipse cx="160" cy="186" rx="129" ry="13" fill="#483451" opacity=".2" stroke="none" />
      <g fill="#ffcf75" stroke="none">
        <use href="#cat-star" x="48" y="76" /><use href="#cat-star" x="277" y="108" />
        <circle cx="57" cy="61" r="2.5" /><circle cx="263" cy="119" r="2" />
      </g>
      <g className="cat-tail">
        <path fill="url(#cat-fur)" d="M212 180Q247 177 262 146L263 151C268 119 304 112 302 141L305 136Q306 151 294 159L299 158Q284 185 254 185L259 187L220 191Z" />
        <path fill="#fff" stroke="none" d="M269 147Q279 119 297 132Q286 130 283 139L291 136L277 147L279 141Z" />
      </g>
      <path fill="url(#cat-fur)" d="M89 169Q87 147 103 133L98 134L112 111H208L222 134L217 133Q233 147 231 169Z" />
      <path fill="url(#cat-collar)" stroke="#14233d" d="M109 113Q159 127 210 112L207 134Q156 149 113 135Z" />
      <path fill="#456d89" stroke="#233e59" d="M196 121Q195 143 214 162L229 153Q208 140 209 116Z" />
      <path stroke="#ffddb0" d="M211 156L224 149" />
      {[123, 142, 179, 198].map(x => (
        <use key={x} href="#cat-print" transform={`translate(${x} ${x < 130 || x > 190 ? 129 : 132}) rotate(${x < 160 ? 18 : -18})`} />
      ))}

      <g transform="translate(32 2) scale(.8 .81)">
        <g className="cat-head">
          {[false, true].map(right => (
            <g key={String(right)} transform={right ? 'translate(320 0) scale(-1 1)' : undefined}>
              <g className="cat-ear">
                <path fill="url(#cat-fur)" d="M82 79C67 55 65 7 74 6Q93 3 132 39Z" />
                <path fill="url(#cat-ear)" stroke="none" d="M86 68Q72 32 77 14Q96 18 119 44Z" />
                <path fill="#fffdf9" stroke="none" d="M85 68L78 37L90 51L83 27L100 48L97 37L114 48Z" />
                <path stroke="#fff5eb" strokeWidth="1.5" d="M94 53L77 28M95 51L92 25M98 52L81 22" />
              </g>
            </g>
          ))}
          <use href="#cat-face" fill="url(#cat-fur)" />
          <path fill="#fff" stroke="none" d="M101 58Q128 28 150 34L146 30L163 34L170 29L171 34L189 32Q171 37 159 51L162 44L144 57L148 45Z" />
          {[false, true].map(right => (
            <g key={String(right)} transform={right ? 'translate(320 0) scale(-1 1)' : undefined}>
              <g stroke="none">
                <path fill="#cbc8ce" opacity=".4" d="M96 86Q111 62 137 72L142 70L138 78Q117 70 96 86" />
                <path fill="#fffdf8" d="M75 102L88 108L83 99Q106 119 132 105L142 123L112 131L117 135Q89 132 80 119L89 120Z" />
                <ellipse cx="102" cy="111" rx="13" ry="5" fill="#ffb9b8" opacity=".45" />
                <ellipse cx="143" cy="117" rx="21" ry="16" fill="url(#cat-fur)" />
              </g>
              <path stroke="#93909e" strokeWidth="1.2" d="M133 113Q86 99 39 108M132 118Q81 110 44 129M134 122Q95 121 63 143" />
              <path stroke="#fff" strokeWidth="1.5" d="M133 112Q86 98 39 107M132 117Q81 109 44 128M134 121Q95 120 63 142" />
              {sleeping || happy ? (
                <path strokeWidth="4.5" d={happy ? 'M106 98Q121 78 136 98' : 'M106 99Q119 112 136 99'} />
              ) : (
                <g className="cat-eye" transform={reading ? 'translate(0 13) scale(1 .91)' : undefined}>
                  <ellipse cx="122" cy="91" rx="18" ry="17" fill="url(#cat-eye)" />
                  <path strokeWidth="4" d="M102 82Q119 65 137 82" />
                  <ellipse className="cat-pupil" cx="124" cy="88" rx="9" ry="13" fill="#171924" stroke="none" />
                  <g stroke="none" fill="white">
                    <circle cx={right ? 129 : 115} cy="81" r="4.7" />
                    <circle cx={right ? 113 : 131} cy="96" r="2" />
                    <use href="#cat-star" transform="translate(119 103) scale(.38)" fill="#d2fbff" />
                  </g>
                  <path stroke="#d1e8de" strokeWidth="2" d="M113 104Q122 111 131 104" />
                </g>
              )}
            </g>
          ))}
          <path fill="#e6798f" stroke="#90475d" strokeWidth="1.6" d="M150 104Q150 97 160 98Q170 97 170 104Q166 105 160 111Q154 105 150 104Z" />
          <path stroke="#fff4e8" strokeWidth="2" d="M155 101L159 100" />
          <path d="M160 110V114" />
          {(pose === 'talk' || happy) && (
            <g className="cat-mouth" style={{ animationDuration: `${1.8 / speechRate}s` }}>
              <path fill="#a0445d" d="M151 116Q153 136 160 135Q169 135 169 116Z" />
              <path fill="#ff9caa" stroke="none" d="M155 127Q161 121 166 127Q161 140 155 127Z" />
            </g>
          )}
          <path d="M147 116Q153 120 160 113Q167 120 173 116" />
        </g>
      </g>

      <g fill="#7498df">
        <path d="M55 177L65 144Q120 139 160 157Q200 139 255 144L265 177Q213 176 166 194H154Q107 176 55 177Z" />
        <path fill="#e7c8ae" d="M62 172L69 142L160 155L251 142L258 172Q205 170 160 189Q115 170 62 172Z" />
        <path fill="#fff6dc" strokeWidth="2" d="M66 167L73 137Q118 130 160 154Q202 130 247 137L254 167Q204 162 160 184Q116 162 66 167Z" />
        <path stroke="#ba9385" strokeWidth="2" d="M160 155V182M124 151L148 158M127 159L149 166M172 158L195 151M171 166L188 161" />
        <path fill="#fb859c" strokeWidth="2" d="M187 170L192 194L198 188L206 190L199 166Z" />
      </g>
      {[false, true].map(right => (
        <g key={String(right)} transform={right ? 'translate(320 0) scale(-1 1)' : undefined}>
          <path fill="url(#cat-fur)" d="M82 150C78 125 115 127 118 148Q121 162 102 161Q84 162 82 150Z" />
          <path strokeWidth="2" d="M94 159L93 153M105 160L104 154" />
        </g>
      ))}
      <g transform="translate(160 135)">
        <g className="cat-bell">
          <circle cy="3" r="5" stroke="#747480" strokeWidth="3" />
          <circle cy="3" r="5" stroke="#f7eddb" strokeWidth="1.2" />
          <circle cy="16" r="10" fill="url(#cat-bell)" stroke="#803450" strokeWidth="1.5" />
          <path d="M-10 15Q0 18 10 15" stroke="#8b325e" strokeWidth="1.5" />
          <circle cy="21" r="1.8" fill="#56243e" stroke="none" />
          <path d="M0 22V26" stroke="#56243e" strokeWidth="1.5" />
        </g>
      </g>
      <g className="cat-reaction" key={pose}>
        {sleeping ? (
          <path stroke="#91bbff" strokeWidth="4" d="M244 48H254L244 59H255M259 24H274L259 39H275" />
        ) : pose === 'quiz' ? (
          <path stroke="#edaa52" strokeWidth="5" d="M263 38C263 24 286 26 281 39Q279 43 272 46V49M272 58v1" />
        ) : (happy || pose === 'recap' || pose === 'explain') && (
          <path fill="#ff96ae" strokeWidth="2" d="M267 34C251 20 242 39 266 53C291 41 284 21 267 34Z" />
        )}
      </g>
    </svg>
  )
}
