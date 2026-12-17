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
  const pose = speakingKey !== null ? 'talk' : status === 'running' ? help ?? 'read' : status
  const sleeping = pose === 'paused'
  const happy = pose === 'ended'
  const reading = pose === 'read'

  return (
    <svg className="study-cat" data-pose={pose} viewBox="0 0 320 204" aria-hidden="true"
      fill="none" stroke="#513648" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <linearGradient id="cat-fur" x2="0" y2="1">
          <stop stopColor="#fffef7" />
          <stop offset=".72" stopColor="#fff6e6" />
          <stop offset="1" stopColor="#f4cbb9" />
        </linearGradient>
        <linearGradient id="cat-ginger" x2=".3" y2="1">
          <stop stopColor="#ffd597" /><stop offset="1" stopColor="#f39a64" />
        </linearGradient>
        <linearGradient id="cat-eye" x2="0" y2="1">
          <stop stopColor="#241e38" /><stop offset=".58" stopColor="#563148" />
          <stop offset="1" stopColor="#f6a05d" />
        </linearGradient>
        <radialGradient id="cat-blush">
          <stop stopColor="#ff8496" stopOpacity=".85" /><stop offset="1" stopColor="#ff98a1" stopOpacity="0" />
        </radialGradient>
        <path id="cat-star" d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10" />
        <path id="cat-face" d="M77 93Q75 66 101 45Q116 32 144 30L138 24Q151 23 159 28Q162 21 175 19L171 28Q193 24 199 32L190 34Q239 44 243 91L250 86Q252 99 246 106L254 104Q253 117 241 124L249 125Q235 142 210 146Q163 161 111 147Q82 143 71 126L80 125Q67 118 66 105L75 107Q68 100 71 87Z" />
        <clipPath id="cat-mask"><use href="#cat-face" /></clipPath>
      </defs>

      <ellipse cx="160" cy="186" rx="129" ry="13" fill="#483451" opacity=".2" stroke="none" />
      <g fill="#ffcf75" stroke="none">
        <use href="#cat-star" x="48" y="76" /><use href="#cat-star" x="277" y="108" />
        <circle cx="57" cy="61" r="2.5" /><circle cx="263" cy="119" r="2" />
      </g>
      <g className="cat-tail">
        <path fill="url(#cat-ginger)" d="M216 183Q263 175 271 144C281 110 308 131 296 155Q284 188 231 190Z" />
        <path stroke="#b4624b" strokeWidth="6" d="m272 151 10 4m-21 10 8 6" />
        <path fill="#fff6e9" d="M271 144C281 110 308 131 296 155L290 148L285 151L282 145L276 148Z" />
      </g>
      <path fill="url(#cat-fur)" d="M83 177Q89 131 138 123H181Q228 130 237 177Z" />

      <g className="cat-head">
        {[false, true].map(right => (
          <g key={String(right)} transform={right ? 'translate(320 0) scale(-1 1)' : undefined}>
            <g className="cat-ear">
              <path fill={right ? '#806077' : 'url(#cat-ginger)'} d="M77 85C69 66 69 9 81 7Q98 3 132 38L116 73Z" />
              <path fill="#ffafad" stroke="#ac5b65" strokeWidth="2" d="M84 66Q77 39 84 20Q97 24 115 44Z" />
              <path fill="#fff2e0" stroke="none" d="M83 70L80 46L89 53L88 39L105 54Z" />
              <path stroke="#fff6e6" strokeWidth="3" opacity=".8" d="M78 30Q78 19 82 13" />
            </g>
          </g>
        ))}
        <use href="#cat-face" fill="url(#cat-fur)" stroke="none" />
        <g clipPath="url(#cat-mask)" stroke="none">
          <path fill="url(#cat-ginger)" d="M63 28L162 16Q159 68 120 72Q91 73 74 97Z" />
          <path fill="#d77a51" d="M121 30Q113 50 127 54L137 27ZM142 28Q134 42 141 46L153 25Z" />
          <path fill="#806077" d="M181 23Q176 53 207 64Q229 73 249 99L243 35Z" />
          <path fill="#5b415b" d="M200 28Q211 38 207 51L190 28ZM216 34Q227 46 221 57L208 35Z" />
          <path fill="#fffdf3" d="M99 134Q124 129 131 109Q148 92 160 97Q190 97 196 124L225 140Q164 161 99 134Z" />
        </g>
        <use href="#cat-face" />
        {[false, true].map(right => (
          <g key={String(right)} transform={right ? 'translate(320 0) scale(-1 1)' : undefined}>
            <ellipse cx="104" cy="116" rx="25" ry="12" fill="url(#cat-blush)" stroke="none" />
            <path stroke="#ee8190" strokeWidth="2" d="m98 114-2 4m8-4-2 4m8-4-2 4" />
            <path strokeWidth="2.3" d="M86 111L59 107M85 119L62 125" />
            {sleeping || happy ? (
              <path strokeWidth="4.5" d={happy ? 'M106 98Q121 78 136 98' : 'M106 99Q119 112 136 99'} />
            ) : (
              <g className="cat-eye" transform={reading ? 'translate(0 13) scale(1 .91)' : undefined}>
                <ellipse cx="122" cy="91" rx="17.5" ry="20" fill="url(#cat-eye)" />
                <path strokeWidth="4" d="M101 78L107 82Q118 61 136 78" />
                <ellipse className="cat-pupil" cx="124" cy="88" rx="11" ry="14" fill="#271d32" stroke="none" />
                <g stroke="none" fill="white">
                  <circle cx={right ? 129 : 115} cy="81" r="6.2" />
                  <circle cx={right ? 113 : 131} cy="96" r="2.7" />
                  <use href="#cat-star" transform="translate(119 103) scale(.38)" fill="#fff2bb" />
                </g>
                <path stroke="#ffd68a" strokeWidth="2" d="M113 104Q122 111 131 104" />
              </g>
            )}
          </g>
        ))}
        <path fill="#f39996" strokeWidth="2" d="M154 106Q160 103 166 106Q165 110 160 111Q155 110 154 106Z" />
        {(pose === 'talk' || happy) && (
          <g className="cat-mouth" style={{ animationDuration: `${1.8 / speechRate}s` }}>
            <path fill="#a0445d" d="M151 116Q153 136 160 135Q169 135 169 116Z" />
            <path fill="#ff9caa" stroke="none" d="M155 127Q161 121 166 127Q161 140 155 127Z" />
          </g>
        )}
        <path d="M147 114Q152 122 160 112Q168 122 173 114" />
        <g transform="translate(216 54) rotate(19)">
          <g className="cat-bow">
            <path fill="#ff94ac" d="M0 0Q-23-20-19-3Q-24 17 0 5Q22 17 19 0Q22-18 0 0Z" />
            <path stroke="#fff0e2" strokeWidth="2" d="M-15-5L-10-3M11-4L15-6" />
            <path fill="#ffdb79" strokeWidth="2" d="M0-8L3-2L10-1L5 4L6 11L0 7L-6 11L-5 4L-10-1L-3-2Z" />
          </g>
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
