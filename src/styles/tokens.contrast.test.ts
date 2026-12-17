import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255)
  const linear = channels.map((channel) => channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4)
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

function contrast(a: string, b: string): number {
  const high = luminance(a)
  const low = luminance(b)
  return (Math.max(high, low) + 0.05) / (Math.min(high, low) + 0.05)
}

function resolvePair(css: string, name: string): [string, string] {
  const match = css.match(new RegExp(`--${name}: light-dark\\((#[0-F]{6}), (#[0-F]{6})\\);`, 'i'))
  if (!match) throw new Error(`Missing hex light-dark pair: --${name}`)
  return [match[1].toUpperCase(), match[2].toUpperCase()]
}

describe('design token contrast', () => {
  const css = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8')
  const surfaces = {
    light: ['bg-canvas', 'bg-surface', 'bg-rail', 'bg-subtle'].map((name) => resolvePair(css, name)[0]),
    dark: ['bg-canvas', 'bg-surface', 'bg-rail', 'bg-subtle'].map((name) => resolvePair(css, name)[1]),
  }
  const textTokens = ['ink-primary', 'ink-secondary', 'ink-muted', 'accent-text', 'sage-text', 'ochre-text']

  it('keeps text tokens above 5.8:1 on every themed surface', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const token of textTokens) {
        const foreground = resolvePair(css, token)[theme === 'light' ? 0 : 1]
        for (const background of surfaces[theme]) {
          expect(contrast(foreground, background), `${token} on ${theme} surface`).toBeGreaterThanOrEqual(5.8)
        }
      }
    }
  })

  it('keeps accent fill text above 5.8:1', () => {
    for (const index of [0, 1]) {
      const fill = resolvePair(css, 'accent-fill')[index]
      const ink = resolvePair(css, 'accent-on-fill')[index]
      expect(contrast(ink, fill)).toBeGreaterThanOrEqual(5.8)
    }
  })

  it('keeps every paired page tint above 5.8:1', () => {
    const pairs = [
      ['#F4EFE6', '#241F1C'],
      ['#FAF7F2', '#241F1C'],
      ['#191614', '#EFEAE2'],
    ]
    for (const [background, ink] of pairs) {
      expect(contrast(ink, background)).toBeGreaterThanOrEqual(5.8)
    }
  })
})
