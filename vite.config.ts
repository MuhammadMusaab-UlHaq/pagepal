import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    // Chrome 123 is the first with light-dark(). For older targets the CSS minifier rewrites it to follow the
    // system setting, and then the Dark mode switch does nothing. PagePal is for desktop Chrome anyway.
    cssTarget: 'chrome123',
  },
  // The Whisper worker (src/voice/whisperWorker.ts) loads Transformers.js, which splits into chunks; only
  // module workers can do that.
  worker: { format: 'es' },
  // Bundled when the dev server starts. Found only when the student first presses Speak, it would make Vite
  // reload the page in the middle of a session.
  optimizeDeps: { include: ['@huggingface/transformers'] },
})
