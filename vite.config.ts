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
})
