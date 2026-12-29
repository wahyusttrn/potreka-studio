// Contrast and gradient helpers for the studio's accent colour in the gallery (no imports: gallery bundle).

const INK = '#151515'
const WHITE = '#ffffff'
const PAPER = '#f6f6f3'

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// Potreka's own gradients (brand guide): the default when a studio has no colour
const COBALT = { hex: '#2140b8', from: '#2e4fd0', to: '#1a33a3' }
const TOMATO = { from: '#ec5634', to: '#d53a20' }

function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return [0, 0, l]
  const s = d / (1 - Math.abs(2 * l - 1))
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}

function fromHsl(h: number, s: number, l: number) {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))
  return '#' + [0, 8, 4].map((n) => Math.round(f(n) * 255).toString(16).padStart(2, '0')).join('')
}

/** The two stops of the subtle gradient for a colour: a little lighter top-left, a little darker bottom-right. */
export function gradientStops(hex: string) {
  if (hex.toLowerCase() === COBALT.hex) return { from: COBALT.from, to: COBALT.to }
  const [h, s, l] = toHsl(hex)
  return { from: fromHsl(h, s, Math.min(1, l + 0.07)), to: fromHsl(h, s, Math.max(0, l - 0.06)) }
}

/** Text colour for a button filled with `accent`'s gradient: white or ink, whichever stays more readable on its worst end. */
export function textOn(accent: string) {
  const { from, to } = gradientStops(accent)
  return contrast(from, WHITE) >= contrast(to, INK) ? WHITE : INK
}

/** The accent for text on the paper background, or ink when the accent is too light to read. */
export const accentText = (accent: string) => (contrast(accent, PAPER) >= 4.5 ? accent : INK)

/** CSS variables for the studio's look (gallery and its preview): button gradient, its text, tinted text, tilted page. */
export function accentVars(accent: string | null) {
  const main = accent ?? COBALT.hex
  const button = gradientStops(main)
  const page = accent ? button : TOMATO
  return {
    '--accent-from': button.from,
    '--accent-to': button.to,
    '--on-accent': textOn(main),
    '--accent-text': accentText(main),
    '--page-from': page.from,
    '--page-to': page.to,
  }
}
