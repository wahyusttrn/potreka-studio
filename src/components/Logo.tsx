import { useId } from 'react'

// The Potreka logo: three fanned pages (a flipbook) + the lowercase wordmark. Same shapes as public/favicon.svg.
// Each page has the brand's subtle gradient (lighter top-left). Without the wordmark the front page carries a "p"
// (brand guide), outlined from Bricolage Grotesque ExtraBold so it doesn't depend on a font.

const P_PATH =
  'M5.357 95.114V34.893H16.762L16.934 47.853L18.49 48.026Q19.267 43.187 21.254 39.99Q23.242 36.794 26.395 35.238Q29.549 33.683 33.61 33.683Q39.658 33.683 44.021 36.621Q48.384 39.558 50.717 45.002Q53.05 50.445 53.05 58.048Q53.05 64.787 51.019 70.144Q48.989 75.501 44.885 78.611Q40.781 81.722 34.474 81.722Q30.24 81.722 27.302 80.21Q24.365 78.698 22.334 75.76Q20.304 72.822 18.922 68.416H17.28Q17.798 70.749 18.23 73.168Q18.662 75.587 18.965 77.834Q19.267 80.08 19.267 82.154V95.114ZM29.376 70.749Q32.227 70.749 34.258 69.194Q36.288 67.638 37.411 64.787Q38.534 61.936 38.534 58.134Q38.534 54.074 37.368 51.179Q36.202 48.285 34.042 46.686Q31.882 45.088 29.03 45.088Q26.352 45.088 24.494 46.254Q22.637 47.421 21.47 49.278Q20.304 51.136 19.786 53.21Q19.267 55.283 19.267 57.098V58.998Q19.267 60.64 19.699 62.282Q20.131 63.923 20.995 65.435Q21.859 66.947 23.069 68.157Q24.278 69.366 25.877 70.058Q27.475 70.749 29.376 70.749Z'

const STOPS = {
  ink: ['#2E2E2E', '#0B0B0B'],
  cobalt: ['#2E4FD0', '#1A33A3'],
  tomato: ['#EC5634', '#D53A20'],
  paper: ['#FFFFFF', '#E4E4DE'],
} as const

/**
 * The three pages. `onColor`: for a cobalt background (back page turns paper, middle page ink).
 * `p`: the "p" on the front page, for every use without the wordmark.
 */
export function Mark({ className = 'h-7 w-auto', onColor = false, p = false }: { className?: string; onColor?: boolean; p?: boolean }) {
  // Gradient ids must be unique per copy on the page, or a hidden copy (e.g. a closed menu) can blank the others
  const id = 'pm' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const pages = [onColor ? 'paper' : 'ink', onColor ? 'ink' : 'cobalt', 'tomato'] as const
  return (
    <svg viewBox="0 0 124 120" className={className} aria-hidden="true">
      <defs>
        {pages.map((c, i) => (
          <linearGradient key={i} id={`${id}${i}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={STOPS[c][0]} />
            <stop offset="1" stopColor={STOPS[c][1]} />
          </linearGradient>
        ))}
      </defs>
      <rect x="16" y="12" width="72" height="96" rx="8" fill={`url(#${id}0)`} transform="rotate(-14 52 60)" />
      <rect x="28" y="8" width="72" height="96" rx="8" fill={`url(#${id}1)`} transform="rotate(-4 64 56)" />
      <rect x="40" y="12" width="72" height="96" rx="8" fill={`url(#${id}2)`} transform="rotate(8 76 60)" />
      {p && <path d={P_PATH} fill="#F6F6F3" transform="rotate(8 76 60) translate(47.377 -2.181)" />}
    </svg>
  )
}

/** Mark + wordmark. `lg`: the login screen (40 px wordmark, as in the mockup). */
export function Logo({ className = '', size = 'md' }: { className?: string; size?: 'md' | 'lg' }) {
  const lg = size === 'lg'
  return (
    <span className={`inline-flex items-center ${lg ? 'gap-2.5' : 'gap-2'} ${className}`}>
      <Mark className={lg ? 'h-[50px] w-auto' : 'h-7 w-auto'} />
      <span
        className={`font-display leading-none font-extrabold text-ink ${lg ? 'text-[40px] tracking-[-0.025em]' : 'text-2xl tracking-[-0.04em]'}`}
      >
        potreka
      </span>
    </span>
  )
}
