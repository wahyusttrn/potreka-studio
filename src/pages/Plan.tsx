import type { ReactNode } from 'react'
import { statusTone } from '../components/statusTone'
import { Badge } from '../components/ui'
import { useStudio } from '../components/useStudio'
import { formatDate } from '../lib/format'
import { PLAN_IDS, PLANS, type PlanLimits } from '../lib/plans'
import { t } from '../lib/text'

/** The cheapest plan that has a feature, for "Ada di Paket Studio" (shown, not hidden, so the studio knows it exists) */
const planWith = (k: 'flipbook' | 'accent' | 'removeBrand') => PLANS[PLAN_IDS.find((id) => PLANS[id][k])!].name

/**
 * The studio's plan, view only. No prices or payments: the login is shared by everyone at the studio, and
 * money is between the owner and Potreka on WhatsApp.
 */
export function Plan() {
  const { plan } = useStudio()
  const { limits, usage } = plan
  const dateLine =
    plan.status === 'paused' && plan.pause_until
      ? t.plan.pausedUntil(formatDate(plan.pause_until))
      : plan.status === 'trial' && plan.trial_ends_at
        ? t.plan.trialUntil(formatDate(plan.trial_ends_at))
        : plan.paid_until
          ? t.plan.paidUntil(formatDate(plan.paid_until))
          : null
  const share = Math.min(1, usage.sessions_month / limits.sessions)

  return (
    <div className="mx-auto max-w-[640px]">
      <h1 className="font-display text-[40px] leading-[48px] font-extrabold tracking-tight sm:text-5xl sm:leading-[58px]">{t.plan.title}</h1>
      <section className="relative mt-6">
        <div className="absolute inset-0 translate-x-2 rotate-3 rounded-xl bg-tomato-gradient" aria-hidden="true" />
        <div className="relative space-y-6 rounded-xl bg-white p-5 ring-1 ring-line ring-inset sm:p-7">
          <div className="flex flex-wrap items-start gap-3">
            <div className="mr-auto min-w-0">
              <h2 className="font-display text-[28px] leading-[34px] font-extrabold">{t.plan.name(plan.plan_name)}</h2>
              {dateLine && <p className="mt-1 text-muted">{dateLine}</p>}
              {plan.deal && (
                <p className="mt-1 font-semibold text-cobalt">
                  {t.plan.deal(plan.deal.label, plan.deal.until ? formatDate(plan.deal.until) : null)}
                </p>
              )}
            </div>
            <Badge tone={statusTone[plan.status]}>{t.plan.status[plan.status]}</Badge>
          </div>

          <dl className="divide-y divide-line border-y border-line">
            <Row label={t.plan.sessions}>
              <span className="flex items-center gap-3">
                {t.plan.ofLimit(usage.sessions_month, limits.sessions)}
                <span className="h-2 w-20 overflow-hidden rounded-full bg-line" aria-hidden="true">
                  <span className="block h-full rounded-full bg-cobalt" style={{ width: `${share * 100}%` }} />
                </span>
              </span>
            </Row>
            <Row label={t.plan.ownFrames}>
              {limits.ownFrames === null ? t.plan.unlimited : t.plan.ofLimit(usage.own_frames, limits.ownFrames)}
            </Row>
            <Row label={t.plan.linkDays}>{t.plan.upToDays(limits.linkDays)}</Row>
            <Feature label={t.plan.flipbook} limits={limits} k="flipbook" />
            <Feature label={t.plan.accent} limits={limits} k="accent" />
            <Row label={t.plan.brand}>
              {limits.removeBrand ? t.plan.brandHidden : <Muted>{`${t.plan.brandShown} · ${t.plan.inPlan(planWith('removeBrand'))}`}</Muted>}
            </Row>
          </dl>

          <p className="text-[15px] leading-5 text-muted">{t.plan.contact}</p>
        </div>
      </section>
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3.5">
      <dt className="text-muted">{label}</dt>
      <dd className="font-semibold">{children}</dd>
    </div>
  )
}

const Muted = ({ children }: { children: ReactNode }) => <span className="font-normal text-muted">{children}</span>

function Feature({ label, limits, k }: { label: string; limits: PlanLimits; k: 'flipbook' | 'accent' }) {
  return <Row label={label}>{limits[k] ? t.plan.included : <Muted>{t.plan.inPlan(planWith(k))}</Muted>}</Row>
}
