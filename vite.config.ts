import { execSync } from 'node:child_process'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

function readGitCommit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim() || 'unknown'
  } catch {
    return 'unknown'
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  define: {
    __PAGEPAL_GIT_COMMIT__: JSON.stringify(readGitCommit()),
  },
  build: {
    // Chrome 123 is the first with light-dark(). For older targets the CSS minifier rewrites it to follow the
    // system setting, and then the Dark mode switch does nothing. PagePal is for desktop Chrome anyway.
    cssTarget: 'chrome123',
  },
  // The Whisper worker (src/voice/whisperWorker.ts) loads Transformers.js, which splits into chunks; only
  // module workers can do that.
  worker: { format: 'es' },
  // Discover worker dependencies at startup so opening Hands or Speak doesn't reload an active session.
  optimizeDeps: { include: ['@huggingface/transformers', '@mediapipe/tasks-vision'] },
})
