// The parts of WebGazer's prebuilt bundle that camera.ts uses. WebGazer has no types of its own.
declare module 'webgazer/dist/webgazer.commonjs2.js' {
  export interface FaceTracker {
    getPositions(): number[][] | null // [x, y, z] for each face landmark, from the last frame that found a face
    positionsArray: number[][] | null
  }

  export interface WebGazer {
    params: { faceMeshSolutionPath: string }
    saveDataAcrossSessions(save: boolean): WebGazer
    showVideoPreview(show: boolean): WebGazer
    showPredictionPoints(show: boolean): WebGazer
    begin(): Promise<WebGazer>
    end(): WebGazer
    removeMouseEventListeners(): WebGazer
    setGazeListener(listener: () => void): WebGazer // called once for each frame it processes
    clearGazeListener(): WebGazer
    getTracker(): FaceTracker
  }

  // Vite's development server hands over the bundle's exports as the default export; a build, as named exports.
  const bundle: { webgazer?: WebGazer } | undefined
  export default bundle
  export const webgazer: WebGazer | undefined
}
