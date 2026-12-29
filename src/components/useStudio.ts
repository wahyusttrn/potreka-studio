import { useOutletContext } from 'react-router'
import { SESSION_BLOCK_AT, canCreate, type PlanSummary } from '../lib/plans'
import type { Studio } from '../lib/shared'

/** The signed-in login's studio and plan, loaded once by AdminLayout and shared with every admin screen. */
export interface StudioContext {
  studio: Studio
  setStudio: (s: Studio) => void
  plan: PlanSummary
  /** After something that changes usage (a new session or frame) */
  reloadPlan: () => void
}

export const useStudio = () => useOutletContext<StudioContext>()

/** What the plan allows right now, for screens that explain it (the API enforces the same rules) */
export function useAllowed() {
  const { plan } = useStudio()
  const create = canCreate(plan.status)
  const { limits, usage } = plan
  return {
    create,
    flipbook: create && limits.flipbook,
    frame: create && (limits.ownFrames === null || usage.own_frames < limits.ownFrames),
    session: create && usage.sessions_month < limits.sessions * SESSION_BLOCK_AT,
  }
}
