import { DAY_MS, formatDayMonth } from '../lib/format'
import { DUE_DAYS, SESSION_NOTE_AT, type PlanSummary } from '../lib/plans'
import { t } from '../lib/text'

const TRIAL_NOTE_DAYS = 5

/** One line under the header when the account needs attention. Customers' galleries are never affected. */
export function PlanBanner({ studio, plan }: { studio: string; plan: PlanSummary }) {
  const message = bannerText(studio, plan)
  if (!message) return null
  const strong = plan.status === 'view_only' || plan.status === 'paused'
  return (
    <div className={`border-b px-5 py-3 text-[15px] leading-5 sm:px-9 ${strong ? 'border-tomato/30 bg-tomato/10 text-ink' : 'border-line bg-cobalt-tint text-ink'}`}>
      <p className="mx-auto max-w-[1040px]">{message}</p>
    </div>
  )
}

function bannerText(studio: string, p: PlanSummary): string | null {
  // Captured per render: the banner only needs today's date
  const now = Date.now()
  switch (p.status) {
    case 'paused':
      return t.plan.banner.paused(studio, formatDayMonth(p.pause_until!))
    case 'view_only':
      return t.plan.banner.viewOnly
    case 'due':
      return t.plan.banner.due(formatDayMonth(new Date(Date.parse(p.paid_until!) + DUE_DAYS * DAY_MS).toISOString()))
    case 'trial':
      if (Date.parse(p.trial_ends_at!) - now < TRIAL_NOTE_DAYS * DAY_MS) return t.plan.banner.trial(formatDayMonth(p.trial_ends_at!))
  }
  const { sessions_month: n } = p.usage
  const max = p.limits.sessions
  if (n >= max) return t.plan.banner.sessionsOver(n, max)
  if (n >= max * SESSION_NOTE_AT) return t.plan.banner.sessionsNote(n, max)
  return null
}
