import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'
import { measureHand } from './handIntent.ts'

async function load() {
  const files = await FilesetResolver.forVisionTasks('/mediapipe/wasm', true)
  const detector = await HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: '/mediapipe/models/hand_landmarker.task' },
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: 0.65,
    minTrackingConfidence: 0.6,
  })
  self.onmessage = ({ data }: MessageEvent<{ bitmap: ImageBitmap; at: number; generation: number }>) => {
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
      self.postMessage({ hand, at, generation, count: result.landmarks.length })
    } finally {
      bitmap.close()
    }
  }
  self.postMessage('ready')
}

void load().catch(() => self.postMessage('failed'))
