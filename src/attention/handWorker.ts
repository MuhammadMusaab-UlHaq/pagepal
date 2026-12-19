import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'
import { features } from './handCommands.ts'
import { measureHand } from './handIntent.ts'

async function load() {
  const files = await FilesetResolver.forVisionTasks('/mediapipe/wasm', true)
  const options = {
    runningMode: 'VIDEO' as const,
    numHands: 2,
    minHandDetectionConfidence: 0.65,
    minTrackingConfidence: 0.6,
  }
  let detector: HandLandmarker
  try {
    detector = await HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: '/mediapipe/models/hand_landmarker.task', delegate: 'GPU' },
      ...options,
    })
  } catch {
    detector = await HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: '/mediapipe/models/hand_landmarker.task' },
      ...options,
    })
  }
  self.onmessage = ({
    data,
  }: MessageEvent<{ preview: boolean; bitmap: ImageBitmap; at: number; generation: number }>) => {
    const { bitmap, at, generation } = data
    try {
      const result = detector.detectForVideo(bitmap, at)
      const hand =
        result.landmarks.length === 1
          ? measureHand(
              result.landmarks[0],
              bitmap.width,
              bitmap.height,
              result.handedness[0][0].categoryName,
            )
          : null
      const extra = hand ? features(result.landmarks[0], bitmap.width, bitmap.height, hand.side) : null
      const message = { hand, at, generation, count: result.landmarks.length, extra }
      if (data.preview) {
        self.postMessage({ ...message, frame: { bitmap, points: result.landmarks } }, { transfer: [bitmap] })
      } else self.postMessage(message)
    } finally {
      bitmap.close()
    }
  }
  self.postMessage('ready')
}

void load().catch(() => self.postMessage('failed'))
