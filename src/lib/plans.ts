// Plans, limits and account status, shared by the app AND the API (no imports, no browser APIs).
// The API enforces them; the screens only explain them. Prices and limits are the plan's proposals
// (docs/potreka-v1.1-plan.md §6): change them here. A studio's own price is saved on its subscription, so
// changing a price here doesn't change what existing studios pay.

export type PlanId = 'starter' | 'studio' | 'pro'
export type Cycle = 'month' | 'year'

export interface PlanLimits {
  /** Sessions a month (Jakarta calendar month). A note at 80 %, new sessions stop at SESSION_BLOCK_AT × this */
  sessions: number
  /** Own frames and flipbook designs; null = no limit */
  ownFrames: number | null
  /** Longest gallery link for a new session, in days */
  linkDays: number
  flipbook: boolean
  accent: boolean
  /** Hide "Dibuat dengan Potreka" on the gallery */
  removeBrand: boolean
}

export interface Plan extends PlanLimits {
  name: string
  /** Rupiah. A year is 10 months' price */
  price: Record<Cycle, number>
}

export const PLAN_IDS: PlanId[] = ['starter', 'studio', 'pro']

export const PLANS: Record<PlanId, Plan> = {
  starter: {
    name: 'Starter',
    price: { month: 149_000, year: 1_490_000 },
    sessions: 40,
    ownFrames: 3,
    linkDays: 10,
    flipbook: false,
    accent: false,
    removeBrand: false,
  },
  studio: {
    name: 'Studio',
    price: { month: 299_000, year: 2_990_000 },
    sessions: 150,
    ownFrames: null,
    linkDays: 30,
    flipbook: true,
    accent: true,
    removeBrand: false,
  },
  pro: {
    name: 'Pro',
    price: { month: 499_000, year: 4_990_000 },
    sessions: 500,
    ownFrames: null,
    linkDays: 90,
    flipbook: true,
    accent: true,
    removeBrand: true,
  },
}

export const TRIAL_DAYS = 14
export const TRIAL_PLAN: PlanId = 'studio'
/** Days after the paid date when everything still works, with a reminder */
export const DUE_DAYS = 7
export const PAUSE_DAYS = { min: 14, max: 90, perYear: 90 }
export const SESSION_NOTE_AT = 0.8
export const SESSION_BLOCK_AT = 2
export const PAYMENT_METHODS = ['qris', 'transfer', 'cash', 'other'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

/** A custom deal on top of the plan: only these switches, never special code for one studio. */
export interface Deal extends Partial<PlanLimits> {
  price_idr?: number
  /** Shown to the studio, e.g. "harga founder" */
  label?: string
  /** After this time the plan's normal price and limits apply again; null/absent = no end */
  until?: string | null
}

export interface Subscription {
  studio_id: string
  plan: PlanId
  cycle: Cycle
  price_idr: number
  trial_ends_at: string | null
  paid_until: string | null
  paused_at: string | null
  pause_until: string | null
  suspended_at: string | null
  cancelled_at: string | null
  overrides: Deal
  note: string | null
  created_at: string
}

/**
 * trial: first 14 days · active: paid · due: up to 7 days after the paid date (works, with a reminder) ·
 * view_only: unpaid after that, or trial over · paused: by Potreka, at the studio's request · suspended: emergency
 * brake (no sign-in, galleries closed) · closed: cancelled (no sign-in, galleries stay until their own date)
 */
export type AccountStatus = 'trial' | 'active' | 'due' | 'view_only' | 'paused' | 'suspended' | 'closed'

const DAY = 86_400_000
const t = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN)

export function accountStatus(sub: Subscription, now = Date.now()): AccountStatus {
  if (t(sub.cancelled_at) <= now) return 'closed'
  if (sub.suspended_at) return 'suspended'
  if (t(sub.paused_at) <= now && now < t(sub.pause_until)) return 'paused'
  if (now < t(sub.paid_until)) return 'active'
  if (now < t(sub.paid_until) + DUE_DAYS * DAY) return 'due'
  if (now < t(sub.trial_ends_at)) return 'trial'
  return 'view_only'
}

/** New sessions, uploads, flipbooks and frames */
export const canCreate = (s: AccountStatus) => s === 'trial' || s === 'active' || s === 'due'
/** Closed and suspended studios can't use their login at all */
export const canSignIn = (s: AccountStatus) => s !== 'closed' && s !== 'suspended'

export function dealActive(sub: Subscription, now = Date.now()) {
  const d = sub.overrides ?? {}
  if (!Object.keys(d).length) return false
  return !d.until || now < t(d.until)
}

/** The plan's limits with a running deal on top. A trial gets the trial plan's limits. */
export function planLimits(sub: Subscription, now = Date.now()): PlanLimits {
  const status = accountStatus(sub, now)
  const base = PLANS[status === 'trial' && !(now < t(sub.paid_until)) ? TRIAL_PLAN : sub.plan] ?? PLANS.studio
  const limits: PlanLimits = {
    sessions: base.sessions,
    ownFrames: base.ownFrames,
    linkDays: base.linkDays,
    flipbook: base.flipbook,
    accent: base.accent,
    removeBrand: base.removeBrand,
  }
  if (dealActive(sub, now)) {
    const d = sub.overrides
    for (const k of Object.keys(limits) as (keyof PlanLimits)[]) {
      if (d[k] !== undefined) (limits as unknown as Record<string, unknown>)[k] = d[k]
    }
  }
  return limits
}

/** What the studio pays per cycle now: the deal's price while it runs, else its saved price */
export function currentPrice(sub: Subscription, now = Date.now()) {
  return dealActive(sub, now) && sub.overrides.price_idr !== undefined ? sub.overrides.price_idr : sub.price_idr
}

// ── Dates: status changes happen at 04:00 Jakarta time, never during opening hours ──

const JAKARTA = 7 * 3_600_000

/** 'YYYY-MM-DD' of a moment, in Jakarta */
export function jakartaDay(ms = Date.now()) {
  return new Date(ms + JAKARTA).toISOString().slice(0, 10)
}

/** 04:00 Jakarta on that day, as an ISO time */
export function at4am(day: string) {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, 4) - JAKARTA).toISOString()
}

/** Calendar months later; the 31st becomes the month's last day (31 Jan + 1 month = 28/29 Feb) */
export function addMonths(day: string, n: number) {
  const [y, m, d] = day.split('-').map(Number)
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10)
}

export const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s))

/** Start of the current month in Jakarta, as an ISO time (sessions are counted per calendar month) */
export function monthStart(now = Date.now()) {
  const d = new Date(now + JAKARTA)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - JAKARTA).toISOString()
}

/**
 * The paid period a payment of `periods` cycles covers. It continues the paid date while that is recent
 * (paid, or due), starts after a running trial, and otherwise starts today.
 */
export function paymentPeriod(sub: Subscription, periods: number, now = Date.now()) {
  const paid = t(sub.paid_until)
  const trial = t(sub.trial_ends_at)
  let from: string
  if (paid >= now - DUE_DAYS * DAY) from = sub.paid_until!
  else if (!(paid > 0) && trial > now) from = sub.trial_ends_at!
  else from = at4am(jakartaDay(now))
  const months = (sub.cycle === 'year' ? 12 : 1) * periods
  return { from, to: at4am(addMonths(jakartaDay(Date.parse(from)), months)) }
}

/** Whole days between two moments, rounded up */
export const daysBetween = (fromMs: number, toMs: number) => Math.ceil((toMs - fromMs) / DAY)

/** What the studio sees about its plan (no prices: the login is shared by everyone at the studio) */
export interface PlanSummary {
  plan: PlanId
  plan_name: string
  status: AccountStatus
  trial_ends_at: string | null
  paid_until: string | null
  pause_until: string | null
  deal: { label: string | null; until: string | null } | null
  limits: PlanLimits
  usage: { sessions_month: number; own_frames: number }
}

export function planSummary(sub: Subscription, usage: PlanSummary['usage'], now = Date.now()): PlanSummary {
  const status = accountStatus(sub, now)
  const shownPlan = status === 'trial' && !(now < t(sub.paid_until)) ? TRIAL_PLAN : sub.plan
  return {
    plan: shownPlan,
    plan_name: PLANS[shownPlan].name,
    status,
    trial_ends_at: sub.trial_ends_at,
    paid_until: sub.paid_until,
    pause_until: status === 'paused' ? sub.pause_until : null,
    deal: dealActive(sub, now) ? { label: sub.overrides.label ?? null, until: sub.overrides.until ?? null } : null,
    limits: planLimits(sub, now),
    usage,
  }
}

export interface Payment {
  id: string
  amount_idr: number
  method: PaymentMethod
  reference: string | null
  period_from: string
  period_to: string
  paid_at: string
  recorded_by: string
}

export interface SubscriptionEvent {
  id: string
  action: string
  details: Record<string, unknown>
  actor: string
  created_at: string
}

/** A studio as the platform admin sees it */
export interface PlatformStudio {
  id: string
  name: string
  logo: string | null
  whatsapp: string | null
  session_days: number
  created_at: string
  login: { email: string; last_sign_in_at: string | null; must_change_password: boolean } | null
  usage: {
    sessions_month: number
    sessions_total: number
    /** Galleries still open */
    sessions_open: number
    last_session_at: string | null
    own_frames: number
  }
  subscription: Subscription
  status: AccountStatus
  limits: PlanLimits
  /** What it pays per cycle now (a running deal's price, else its saved price) */
  price_now: number
  /** Only on the single-studio page */
  payments?: Payment[]
  events?: SubscriptionEvent[]
  /** Pause days used in the last 12 months */
  pause_days_used?: number
}
