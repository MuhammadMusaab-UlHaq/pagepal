// PagePal's own line icons, drawn on a 24 × 24 grid. Each one sits next to a visible label, or in a button
// that has its own label, so screen readers skip it.
import type { ReactNode } from 'react'

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

/** Books on a shelf */
export function LibraryIcon() {
  return (
    <Icon>
      <rect x="3" y="4" width="4" height="16" rx="1" />
      <rect x="9" y="4" width="4" height="16" rx="1" />
      <path d="M15 6.2 18.9 5.2 22 19 18.1 20z" />
    </Icon>
  )
}

/** An open book */
export function ReadingIcon() {
  return (
    <Icon>
      <path d="M12 7c-1.7-1.6-4.3-2.3-9-2.3V19c4.7 0 7.3.7 9 2.3 1.7-1.6 4.3-2.3 9-2.3V4.7c-4.7 0-7.3.7-9 2.3z" />
      <path d="M12 7v14.3" />
    </Icon>
  )
}

/** A crescent moon */
export function MoonIcon() {
  return (
    <Icon>
      <path d="M11.9 4.6A8.5 8.5 0 1 0 20.4 13.1 7 7 0 0 1 11.9 4.6z" />
    </Icon>
  )
}

export function PagePalMark() {
  return (
    <svg width="38" height="38" viewBox="0 0 40 40" aria-hidden="true">
      <path fill="currentColor" d="M3 7Q11 4 20 9Q29 4 37 7V31Q29 28 20 34Q11 28 3 31Z" />
      <g fill="none" stroke="var(--on-accent)" strokeWidth="2.5" strokeLinecap="round">
        <path d="M13 16v3m14-3v3m-11 4q4 4 8 0" />
      </g>
    </svg>
  )
}

export function PagePalWelcome() {
  return (
    <svg className="pagepal-welcome" viewBox="0 0 180 108" aria-hidden="true">
      <ellipse cx="89" cy="99" rx="43" ry="4" fill="currentColor" opacity=".13" />
      <g fill="currentColor">
        <path d="m26 28 2 7 7 2-7 2-2 7-2-7-7-2 7-2zm126 26 2 6 6 2-6 2-2 6-2-6-6-2 6-2z" />
        <circle cx="142" cy="22" r="3" />
        <circle cx="33" cy="71" r="2" />
      </g>
      <g transform="rotate(-6 90 52)">
        <path fill="#4275bd" d="M43 25Q65 22 90 34Q115 22 137 25V86Q114 81 90 92Q66 81 43 86Z" />
        <path fill="#e1efff" d="M49 20Q72 18 90 31Q108 18 131 20V77Q110 77 90 87Q70 77 49 77Z" />
        <path fill="#a5cdff" d="M49 23Q72 21 90 34V87Q70 77 49 77Z" />
        <path fill="#c2deff" d="M90 34Q108 21 131 23V77Q110 77 90 87Z" />
        <path fill="#4575bd" d="M111 21q5-2 10-2v20l-5-4-5 5z" />
        <g fill="none" stroke="#183965" strokeWidth="4" strokeLinecap="round">
          <path d="M73 48v5m34-5v5M84 59q6 7 12 0" />
        </g>
        <path stroke="#6d9ee1" strokeWidth="4" strokeLinecap="round" d="M64 57h5m42 0h5" />
      </g>
    </svg>
  )
}

export function SettingsIcon() {
  return (
    <Icon>
      <path d="M3 7h4m4 0h10M3 17h10m4 0h4" />
      <circle cx="9" cy="7" r="2" />
      <circle cx="15" cy="17" r="2" />
    </Icon>
  )
}

export function AccountIcon() {
  return (
    <Icon>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 7 0 0 1 16 0" />
    </Icon>
  )
}

/** A page with a folded corner, for a PDF without a picture of its first page */
export function DocumentIcon() {
  return (
    <Icon>
      <path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7z" />
      <path d="M14 3v4h4" />
    </Icon>
  )
}

/** A chevron pointing left */
export function PreviousIcon() {
  return (
    <Icon>
      <path d="m15 18-6-6 6-6" />
    </Icon>
  )
}

/** A chevron pointing right */
export function NextIcon() {
  return (
    <Icon>
      <path d="m9 18 6-6-6-6" />
    </Icon>
  )
}

/** An arrow curving back over the top to the left, as in ↶ */
export function BackIcon() {
  return (
    <Icon>
      <path d="M4 6v5h5" />
      <path d="M4 11a9 9 0 0 1 16 6" />
    </Icon>
  )
}

/** A chevron pointing up */
export function UpIcon() {
  return (
    <Icon>
      <path d="m18 15-6-6-6 6" />
    </Icon>
  )
}

/** A chevron pointing down */
export function DownIcon() {
  return (
    <Icon>
      <path d="m6 9 6 6 6-6" />
    </Icon>
  )
}

/** A minus sign */
export function ZoomOutIcon() {
  return (
    <Icon>
      <path d="M5 12h14" />
    </Icon>
  )
}

/** A plus sign */
export function ZoomInIcon() {
  return (
    <Icon>
      <path d="M5 12h14" />
      <path d="M12 5v14" />
    </Icon>
  )
}

/** Two arrows pointing out to two upright lines */
export function FitWidthIcon() {
  return (
    <Icon>
      <path d="M3 5v14" />
      <path d="M21 5v14" />
      <path d="M7 12h10" />
      <path d="m10 9-3 3 3 3" />
      <path d="m14 9 3 3-3 3" />
    </Icon>
  )
}

/** A cross */
export function CloseIcon() {
  return (
    <Icon>
      <path d="m6 6 12 12" />
      <path d="M18 6 6 18" />
    </Icon>
  )
}

/** A video camera */
export function CameraIcon() {
  return (
    <Icon>
      <rect x="2" y="7" width="13" height="10" rx="2" />
      <path d="m15 12 6-4v8z" />
    </Icon>
  )
}

/** A video camera, struck through */
export function CameraOffIcon() {
  return (
    <Icon>
      <rect x="2" y="7" width="13" height="10" rx="2" />
      <path d="m15 12 6-4v8z" />
      <path d="m3 3 18 18" />
    </Icon>
  )
}
