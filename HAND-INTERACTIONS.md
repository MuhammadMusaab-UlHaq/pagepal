# Hand interactions for PagePal

**Design proposal · hand-interactions-v1 · baseline b35034a**

The student can move through a paper with one hand resting near the desk, then ask about a passage without losing their place. Start with pinch and drag. If students have to hold their arm up, or the laptop camera cannot see a comfortable resting position, change the interaction before adding more gestures.

Musaab chose multimodal interaction on 17 December 2026. The scope includes reading controls, gaze-assisted selection, buddy responses and optional cat interaction. The mappings and timing below are hypotheses to test. This document changes no runtime behavior.

## Prototype status

Phases 0 and 1 use the existing MediaPipe package with a local [Hand Landmarker model](vendor/mediapipe/hand_landmarker.md). Pinch and swipe need only geometry, so the worker skips pose classification. The worker also uses hand geometry for the phase 2–4 prototypes. It reserves two hands for PDF zoom. Point uses the central 70% of the camera frame mapped to the window, without individual calibration. Voice stays independent.

In development, press Ctrl+Shift+G with gestures enabled to see a mirrored preview. Pink marks the thumb and index tips. The preview uses the same frame as detection, stays in memory and stops when debug mode closes.

In the reader, select a paragraph in Text view or use calibrated gaze. Hold a pinch still for 500 ms to preview an explanation or show a V to preview a bookmark. Relax your hand, then give a thumbs-up to confirm or thumbs-down to cancel. With a visible buddy offer, thumbs-up previews acceptance and thumbs-down dismisses. For pointing, choose Point, aim with one index finger and then pinch, or stroke across the kitten. In PDF view show two open hands, pinch both, and change the distance between them.

Start a session with the camera, finish the camera check, choose **Gestures**, then practice on the sample. Pick any of the 12 gestures for instructions. The checklist counts distinct actions and Reset clears it. The preview mirrors your hands and shows landmark dots, the current pose, pinch ratio, processing delay and measured / target sample rate. Choose **Practice** to return from live controls. Gaze calibration is optional. Wait for **Ready for gestures** before pinching. **Enable gestures** switches from the sample to the document. Pausing or turning off the camera clears hand opt-in. Choose **Gestures** again after resuming.

The browser checks used a simulated camera for model startup and synthetic hand observations for navigation. Before a study, check relaxed hand visibility, reaction time, face tracking throughput and accidental turns with participants on the target laptop.

## What the student sees

1. Start a camera-enabled study session. Hand controls start **off**. A separate Gestures button beside camera status explains local processing and offers a short practice mode. Choosing camera alone never enables hands.
2. Practice with either hand. A mirrored preview and a label show whether PagePal sees the hand. Pinching moves a sample strip only. Offer **Enable gestures** and **Cancel**. Keep the **Gestures** toggle available in focus mode.
3. Pinch thumb and index finger, then move up to pull the page up. Release to stop immediately. A small label changes from **Ready for gestures** to **Scrolling**. No permanent cursor, video tile or moving hand skeleton.
4. To ask for help, look at a paragraph and hold a stationary pinch. PagePal outlines one passage and shows its first line, **Explain**, **Cancel**, and “Explain sends this paragraph to Groq.” Release, then give a deliberate thumbs-up or press Explain. The outline stays fixed while the student looks at the controls.
5. If the wrong passage lights up, cancel or select a paragraph manually. When gaze is uncertain, PagePal offers manual selection. No guessed paragraph goes to the service.

Keep equivalent keyboard and button actions. Escape cancels a hand preview before reader shortcuts run. Announce changes of mode and errors once through a polite status region. Never move keyboard focus on detection. Respect reduced motion and use a label alongside any accent colour.

## System boundaries

```mermaid
flowchart TD
  S["Session and consent"] --> C["camera.ts · one webcam stream"]
  C --> F["Existing face pass and RealEye gaze"]
  C -->|sample only when enabled| W["Local hand worker"]
  F --> G["GazeTracker and viewport locator"]
  G --> A["Existing attention rules"]
  G -->|fresh paragraph candidate| I["Intent controller"]
  W -->|pose and relative movement| I
  S -->|run ID and cancellation| I
  R["Reader context · view, focus, visible IDs, offer"] --> I
  I -->|preview or permitted command| D["Reader dispatcher"]
  D --> V["PDF or Text view"]
  D --> B["Buddy and cat"]
  D -->|explicit confirmation only| E["Existing explanation API"]
  V -->|normal reading signals| A
```

| Owner | Integration contract |
| --- | --- |
| [Session](src/attention/session.ts) | Own session-only opt-in and a generation number. Start hands only for the active reader's running session with camera on. Stop on camera failure, skip, pause, end, logout or reader unmount. Resume requires a fresh neutral hand. Clear consent on session end. |
| [Camera](src/attention/camera.ts) | Keep the existing getUserMedia owner and native face pass. After face processing, sample a smaller frame from the same video when the worker is free. Never start a second camera or transfer the face calibration buffer. |
| Proposed src/attention/handWorker.ts | Load a locally packaged MediaPipe GestureRecognizer in VIDEO mode. One result includes poses and landmarks. Derive pinch distance, hand centre, fingertip and movement here. Close the transferred bitmap in a finally block. No raw frame or landmark array leaves sensing. |
| Proposed src/attention/handIntent.ts | Plain TypeScript reducer. Combine time-stamped hand observations, a validated paragraph candidate and reader context. Emit only preview, cancel or typed reader commands. No DOM, network, React state or synthetic clicks. |
| [Gaze](src/attention/gaze.ts) and [session](src/attention/session.ts) | Derive a candidate inside sensing. Require usable calibration, a fresh valid on-screen hit agreeing with the stable paragraph, and current visible geometry. The existing gaze signal fires on change, so refresh sample validity per frame independently. Never expose raw gaze to the reader. |
| [ReaderScreen](src/screens/ReaderScreen.tsx) | Supply active view, visible IDs and whether input is blocked. Recheck scope at dispatch. Use pagesRef or textViewRef for scrolling, existing navigation for page turns and PdfControls for PDF zoom. Keep position saving and Back behavior. |
| [ReadingTools](src/reader/ReadingTools.tsx) and [StudyCat](src/reader/StudyCat.tsx) | Share existing bookmark persistence with the button. Pass a short local reaction cue to the cat. Its animation cannot issue a command or change focus classification. |

The installed [MediaPipe vision package](package.json) exposes recognizeForVideo. The [Gesture Recognizer guide](https://ai.google.dev/edge/mediapipe/solutions/vision/gesture_recognizer/web_js) lists the built-in poses and landmark output. Swipes and pinches require temporal and geometric rules. Verify the model licence, checksum, local WASM paths and worker startup in a production Chrome build before bundling. No new server route, database table, trained classifier or second hand detector is needed for the first trial.

## Recognition and arbitration

Use monotonic milliseconds for movement, timeouts and worker timestamps. Keep existing epoch times for attention events. Tag every observation with a camera generation and frame sequence. Scope each pending command to session, document, view and interaction generation. Include an offer or paragraph ID when relevant. Discard stale, duplicate and out-of-order results.

| State | Entry and exit |
| --- | --- |
| Off | No sampling. Explicit opt-in starts the worker. Show **Preparing hands** while it loads. Failure returns control to ordinary reading. |
| Waiting | Require a visible neutral hand for 250 ms before arming. A hand already pinched when the camera starts cannot act. |
| Ready | A stable pinch enters Pending. A discrete pose must start after the relevant action becomes available. |
| Pending | Lock the hand identity and starting point. Vertical travel wins over a stationary hold. Ambiguous diagonal movement cancels. Release before a threshold does nothing. |
| Dragging | Apply relative deltas only. Never reinterpret this pinch as a selection. Release, open palm or lost tracking stops with no inertia. |
| Preview | Freeze the target and action for up to 5 seconds. Require release and neutral before confirmation. Cancel on timeout, layout change, scroll, target loss, conflicting input or Escape. |
| Cooldown | Consume the action once. Require 400 ms and a neutral hand before Ready. A held sign cannot repeat. |

**Starting values for a pilot.** Divide thumb-to-index distance by palm width between index and little finger knuckles, in pixels. Reject tiny or unreliable palms. Enter pinch at 0.40 or less and release at 0.53 or more. Wait 120 ms before dragging. A vertical move of 4% of frame height with twice the horizontal displacement starts a drag. A 500 ms hold within 7.5% of normalized fingertip travel permits a preview. Hold discrete signs for 350 ms. Measure continuity by elapsed time, never by counting frames. Put tunable values in named constants with units.

**Priority.** A stop or safety gate wins over everything. Physical keyboard, pointer and wheel input take over immediately. A visible confirmation owns thumbs gestures exclusively, then a visible buddy offer, then navigation. A modal, editable field, open menu, calibration, hidden tab or blurred window blocks gesture commands. Invalidate the current generation on a block and require neutral on return. Never bind a gesture to delete, sign out, camera permission, microphone activation or ending a session.

## Mapping and fallbacks

| Intent | Recognition | Effect and limit |
| --- | --- | --- |
| Scroll | Pinch and move vertically | Translate hand travel to viewport-relative movement. Cap at one viewport per second. Apply at most once per animation frame. Stop at document edges. |
| Turn | Open hand travels horizontally across 20% of frame width within 500 ms | Mirror horizontal coordinates once. Swipe left advances one PDF page or 85% of a text viewport. Swipe right reverses. A stationary palm only stops. |
| Explain | Stationary pinch with a validated target | Preview only. After release, a fresh thumbs-up or Explain confirms. Thumbs-down cancels. No target means no request. |
| Respond to an offer | Fresh thumbs-down or thumbs-up while the offer is visible | Down uses Not now. Up previews the existing acceptance and disclosure. Require a second fresh confirmation before calling acceptOffer. Bind to the original intervention ID. |
| Bookmark | Victory sign over a selected paragraph in Text view | Show the passage first. On confirmation add a bookmark without overwriting its highlight or note. Existing bookmarks stay saved. Report save failure and keep retry available. |
| Point | Explicit pointing mode with visible index fingertip | Map mirrored hand position to a calibrated interaction area, then use visible paragraph rectangles. Preview only. Fall back to clicking text if the mapping drifts. |
| Zoom | Two stable pinches move apart or together | Later PDF-only trial. Use one existing zoom step per threshold crossing. Require both hands neutral first. Text keeps its font controls. |
| Pet the cat | Point at the visible cat and make a short stroke in its bounds | Later local-only trial. Play one brief reaction. Skip when the cat is collapsed, speaking or presenting help. No reading or session side effects. |

The first prototype accepts one hand. Reject ambiguous identity changes. Test two-hand zoom separately before enabling it alongside dragging. Single-hand controls remain available.

## Data, safety and workload

- Start at 12 samples per second with a 480-pixel-wide image preserving aspect ratio. Keep at most one capture or inference in flight. Drop work while busy. Use a 200 ms watchdog to stop motion even if the worker never replies. Close late bitmaps, terminate failed workers and discard buffered movement.
- Compare face tracking with hands off and on. If face throughput falls more than 10% over matched 10-second windows, try 8 samples per second. Stay at 8 Hz under load and return to 12 Hz when throughput recovers to 97% of baseline. Never lower face capture resolution or interrupt gaze calibration to keep gestures running.
- On blur or camera check suspend hand sampling and cancel previews. On shutdown abort pending work and dispose the model. Turning hands off leaves the camera running only if the existing session still uses it. Keep camera status distinct from hand status.
- Never record, upload or persist frames, hand features, gaze traces or gesture histories. Keep practice feedback in memory. Use synthetic observations for automated tests. No passive hand motion counts as attention. Real scroll events already reach [sensors](src/attention/sensors.ts). A committed non-scroll action may emit one existing activity signal. Preserve existing state, cooldown and intervention rules.
- Before any explanation, verify the frozen ID is still visible in the same document and clear the pending token synchronously. Use [getExplanation](src/api.ts) with one paragraph ID and the current document ID. The [server](server/buddy.ts) resolves the passage. Never route a hand selection through general chat context. Cancel outstanding work when leaving. A canceled preview sends nothing. A failed request requires a deliberate retry.
- The hand path must never turn on speech recognition. Existing voice and button paths remain independent. If read-aloud is following a passage, pause narration on deliberate manual navigation so the next spoken paragraph cannot pull the reader back.

## Build and evaluation plan

The numbers below are proposed acceptance targets. No webcam performance or usability results have been collected.

| Phase | Deliverable | Check before expanding |
| --- | --- | --- |
| 0. Camera feasibility | Practice mode and local worker behind opt-in | On a laptop, compare matched runs with the kitten visible. Check relaxed hand visibility, local model loading, camera light, CPU, face throughput and worker cleanup. Stop if comfortable framing fails. |
| 1. Navigation | Pinch drag, release and page turns | Replay synthetic traces with jitter, frame gaps, crossed hands and held poses. Test a two-column PDF, PDF Text view and EPUB. Target p95 motion latency under 150 ms after activation and stop within 200 ms of last valid input. |
| 2. Targeting | Gaze preview, cancel, explicit explanation and bookmarks | Verify calibration off, too rough, stale layout, empty page and wrong paragraph. Spy on requests. Zero requests for previews or cancellations. Exactly one request for a valid confirmation. |
| 3. Buddy | Offer response and optional cat reaction | Replace the offer between preview and confirmation. Expect no answer. Test reading aloud, keyboard takeover, collapsed buddy, pause, end and logout. |
| 4. Spatial trials | Pointing and two-hand zoom | Compare against buttons. Keep only gestures students can use comfortably without degrading reading. |

**Study protocol.** Counterbalance mouse/keyboard first versus hands first. Use comparable passages. Ask each student to advance, reverse, find and bookmark a passage, correct a wrong target and request one explanation. Then have them read normally for ten minutes, including natural movements like adjusting glasses. Record task completion, time, wrong targets, unintended actions per reading hour, corrections and self-rated arm discomfort from 0 to 10. Use anonymous task counts with consent. Keep cameras local and unrecorded.

**Release gates.** Require zero unintended external requests or cross-document actions in all trials. Aim for at least 90% successful navigation tasks and fewer than one unintended navigation per 30 minutes across pooled quiet-reading time. Report raw counts and total exposure. A short pilot cannot establish a reliable rare-error rate. If gaze targeting performs poorly, retain navigation and manual targeting independently.
