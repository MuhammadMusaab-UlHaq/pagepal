import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/atkinson-hyperlegible/latin-400.css'
import '@fontsource/atkinson-hyperlegible/latin-700.css'
import './styles/fonts.css'
import './styles/tokens.css'
import './index.css'
import './styles/material.css'
import App from './App.tsx'
import { applySavedTheme } from './theme.ts'

applySavedTheme()

const root = createRoot(document.getElementById('root')!)

if (import.meta.env.DEV && window.location.pathname === '/dev/gaze-benchmark') {
  void import('./dev/GazeBenchmarkPage.tsx').then(({ GazeBenchmarkPage }) => {
    root.render(
      <StrictMode>
        <GazeBenchmarkPage />
      </StrictMode>,
    )
  })
} else if (import.meta.env.DEV && window.location.pathname === '/dev/gesture-benchmark') {
  void import('./dev/GestureBenchmarkPage.tsx').then(({ GestureBenchmarkPage }) => {
    root.render(
      <StrictMode>
        <GestureBenchmarkPage />
      </StrictMode>,
    )
  })
} else {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
