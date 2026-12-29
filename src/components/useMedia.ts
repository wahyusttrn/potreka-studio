import { useSyncExternalStore } from 'react'

/** True while the CSS media query matches (e.g. '(min-width: 640px)' = Tailwind's sm). */
export function useMedia(query: string) {
  return useSyncExternalStore(
    (onChange) => {
      const m = window.matchMedia(query)
      m.addEventListener('change', onChange)
      return () => m.removeEventListener('change', onChange)
    },
    () => window.matchMedia(query).matches,
  )
}
