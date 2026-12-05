// Every number the context layer and the session use, as starting values. Kept in one place so they can move
// to settings or per-user tuning later.

// On another tab or app
export const SIGNAL_PERSIST_S = 10   // being elsewhere must last this long to count as drifted, so a glance doesn't count
export const AWAY_AFTER_S = 120
export const RECAP_AFTER_AWAY_S = 30

// Camera: head pose. The same SIGNAL_PERSIST_S and AWAY_AFTER_S apply to looking away and to leaving the camera's
// view. These are first guesses, to be tuned live on the team's own laptops.
export const POSE_BASELINE_S = 3     // the neutral pose is the median over the first frames with a face this long after the camera starts
export const HEAD_TURN_YAW_DEG = 30  // turned further than this left or right of the neutral pose counts as turned away
export const HEAD_TILT_PITCH_DEG = 25 // tilted further than this up or down from the neutral pose counts as turned away
export const POSE_HOLD_MS = 1000     // a new pose counts only once it has held this long, so a blink or a hand passing changes nothing

// Idle: no key, pointer, wheel or scroll while the page is visible and focused
export const IDLE_CHECK_S = 180

// Rereading: scroll back and settle
export const REREAD_SETTLE_S = 5     // a scroll-back counts only once its paragraph stays current this long
export const REREAD_COUNT = 3
export const REREAD_WINDOW_S = 120
export const REREAD_SPOT_PARAGRAPHS = 1 // rereads count as the same spot when their paragraphs are at most this far apart in reading order

// End of section
export const QUIZ_MIN_SECTION_S = 120
export const QUIZ_MIN_PARAGRAPHS = 1

// Offers
export const OFFER_GAP_S = 180
export const NOT_NOW_QUIET_S = 600   // "Not now" quiets that kind of offer this long
export const RECAP_PARAGRAPHS = 3    // the current paragraph and the 2 before it

// Session
export const SESSION_PAUSE_LIMIT_S = 3600
export const LOG_SEND_INTERVAL_S = 5
export const ACTIVITY_THROTTLE_MS = 1000
export const TICK_MS = 1000
// Timers stop while the laptop sleeps, so a gap this long between ticks is counted as a pause. Only checked
// while the page is visible: Chrome runs a hidden tab's timers about once a minute after a while.
export const SLEEP_TICK_GAP_S = 60
// Chrome's own find bar takes focus from the page just after its key is pressed (see session.ts).
export const BROWSER_FIND_BLUR_WAIT_MS = 1000
// Chrome refuses keepalive request bodies over 64 KiB, so the log sent as the page closes is split below that.
export const KEEPALIVE_MAX_BODY_BYTES = 60_000
