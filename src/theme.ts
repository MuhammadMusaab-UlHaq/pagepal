// Light or dark, chosen for this browser. An inline color-scheme on <html> picks the light-dark() colours
// in index.css. It is always set: pdf.js's stylesheet has `:root { color-scheme: light dark }`, which
// would otherwise switch the app to the system's setting while a PDF is open.
export type Theme = 'light' | 'dark'

const THEME_STORAGE_KEY = 'pagepal-theme'

export function currentTheme(): Theme {
  return document.documentElement.style.colorScheme === 'dark' ? 'dark' : 'light'
}

/** Applies the theme and remembers it in this browser. */
export function setTheme(theme: Theme): void {
  document.documentElement.style.colorScheme = theme
  localStorage.setItem(THEME_STORAGE_KEY, theme)
}

/** The saved choice, otherwise the system's setting when PagePal loads. Called before the first render. */
export function applySavedTheme(): void {
  const saved = localStorage.getItem(THEME_STORAGE_KEY)
  const systemDark = matchMedia('(prefers-color-scheme: dark)').matches
  document.documentElement.style.colorScheme = saved === 'light' || saved === 'dark' ? saved : systemDark ? 'dark' : 'light'
}
