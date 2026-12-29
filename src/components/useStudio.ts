import { useOutletContext } from 'react-router'
import type { Studio } from '../lib/shared'

/** The signed-in login's studio, loaded once by AdminLayout and shared with every admin screen. */
export interface StudioContext {
  studio: Studio
  setStudio: (s: Studio) => void
}

export const useStudio = () => useOutletContext<StudioContext>()
