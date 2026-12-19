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

// Camera: gaze, calibrated each time the camera check shows. RealEye WebcamETLight (MediaPipe FaceLandmarker +
// 40x20 eye crops + 22 blendshapes + 9x augmented ridge regression) matched to RealEye's demo defaults,
// with light normalized [0..1] One Euro smoothing.
export const GAZE_SAMPLES_PER_DOT = 1     // 17 dots x 1 crisp frame = 17 samples (153 after 9x spatial augmentation)
export const GAZE_SAMPLE_GAP_MS = 150     // gap if capturing multiple frames per dot
export const GAZE_CHECK_S = 2             // looking at each accuracy-check dot
export const GAZE_MAX_ERROR_PX = 150      // a median error above this is too rough to tell paragraphs apart
export const GAZE_WINDOW_MS = 1000        // the gaze paragraph is the one most of this last stretch of frames agree on
export const GAZE_TRANSITION_MS = 200    // sustained consecutive hits on a new paragraph switch early without waiting for the 1 s window to clear
export const GAZE_MIN_SAMPLES = 3         // frames needed to decide at all: in that stretch, on a paragraph, and per check dot
export const GAZE_MIN_HIT_SHARE = 0.25    // share of those frames that must be on a paragraph, else the eyes are likely elsewhere
export const GAZE_AGREE_SHARE = 0.6       // share of the frames on a paragraph that must agree, else the gaze paragraph is unsure
export const GAZE_ON_SCREEN_SHARE = 0.5   // share of those frames inside the window for the gaze to count as on the screen
export const GAZE_MARGIN_Y_PX = 48        // vertical tolerance when matching a gaze point to the nearest visible paragraph
export const GAZE_SINGLE_COL_MARGIN_X_PX = 240 // wide horizontal tolerance in single-column / Text view
export const GAZE_MULTI_COL_MARGIN_X_PX = 36   // tighter horizontal tolerance to keep two PDF columns apart
export const GAZE_REREAD_SETTLE_S = 3     // eyes back on an earlier paragraph this long count as one reread
export const GAZE_BLINK_MAX_SCORE = 0.72  // only skip full eye closure so downward gaze on keyboard cameras never drops
export const GAZE_POST_BLINK_HOLD_MS = 100 // brief hold while eyelids finish reopening
// Light One Euro filter on normalized [0..1] viewport coordinates (~150-200 ms smooth feel matching RealEye's demo).
export const GAZE_ONE_EURO_MIN_CUTOFF_HZ = 1.2
export const GAZE_ONE_EURO_MIN_CUTOFF_Y_HZ = 1.0
export const GAZE_ONE_EURO_BETA = 0.8
export const GAZE_ONE_EURO_BETA_Y = 0.8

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