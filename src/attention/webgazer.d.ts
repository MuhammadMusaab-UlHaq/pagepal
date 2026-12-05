// The parts of WebGazer's prebuilt bundle that camera.ts uses. WebGazer has no types of its own.
declare module 'webgazer/dist/webgazer.commonjs2.js' {
  export interface FaceTracker {
    getPositions(): number[][] | null // [x, y, z] for each face landmark, from the last frame that found a face
    positionsArray: number[][] | null
  }

  export interface Regression {
    init(): void // forgets every calibration sample, in memory only
  }

  export interface WebGazer {
    params: { faceMeshSolutionPath: string }
    saveDataAcrossSessions(save: boolean): WebGazer
    showVideoPreview(show: boolean): WebGazer
    showPredictionPoints(show: boolean): WebGazer
    begin(): Promise<WebGazer>
    end(): WebGazer
    removeMouseEventListeners(): WebGazer
    // Called once for each frame it processes, with where it predicts the gaze in client pixels; null with no face
    // or before any calibration sample.
    setGazeListener(listener: (prediction: { x: number; y: number } | null) => void): WebGazer
    clearGazeListener(): WebGazer
    getTracker(): FaceTracker
    // Adds a calibration sample from the current frame's eyes; 'click' samples are the ones kept for good.
    recordScreenPosition(x: number, y: number, eventType: 'click' | 'move'): WebGazer
    getRegression(): Regression[]
  }

  // Vite's development server hands over the bundle's exports as the default export; a build, as named exports.
  const bundle: { webgazer?: WebGazer } | undefined
  export default bundle
  export const webgazer: WebGazer | undefined
}
