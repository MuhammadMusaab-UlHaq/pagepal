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

/** An arrow leaving through a door */
export function SignOutIcon() {
  return (
    <Icon>
      <path d="M9 20H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h4" />
      <path d="m16 8 4 4-4 4" />
      <path d="M20 12H10" />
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
