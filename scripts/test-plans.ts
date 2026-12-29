// pnpm test:plans: the plan rules in src/lib/plans.ts, with no database or network. Every account status,
// limits with and without a deal, prices, the 04:00 Jakarta dates and the paid period a payment covers.
import {
  accountStatus,
  addMonths,
  at4am,
  canCreate,
  canSignIn,
  currentPrice,
  jakartaDay,
  monthStart,
  paymentPeriod,
  planLimits,
  planSummary,
  type Subscription,
} from '../src/lib/plans.ts'

let passed = 0
const failures: string[] = []
function check(name: string, ok: boolean, detail = '') {
  if (ok) passed++
  else failures.push(`${name}${detail ? ` (${detail})` : ''}`)
}

const DAY = 86_400_000
const now = Date.parse('2027-03-10T05:00:00Z') // 12:00 in Jakarta
const iso = (ms: number) => new Date(ms).toISOString()
const base: Subscription = {
  studio_id: 'x', plan: 'studio', cycle: 'month', price_idr: 299_000, trial_ends_at: null, paid_until: null,
  paused_at: null, pause_until: null, suspended_at: null, cancelled_at: null, overrides: {}, note: null, created_at: iso(now - 30 * DAY),
}
const sub = (patch: Partial<Subscription>): Subscription => ({ ...base, ...patch })

// ── Status from dates ──
const cases: [string, Partial<Subscription>, string][] = [
  ['trial running', { trial_ends_at: iso(now + DAY) }, 'trial'],
  ['trial over, never paid', { trial_ends_at: iso(now - DAY) }, 'view_only'],
  ['paid', { paid_until: iso(now + 10 * DAY) }, 'active'],
  ['paid during the trial', { trial_ends_at: iso(now + 3 * DAY), paid_until: iso(now + 30 * DAY) }, 'active'],
  ['1 day after the paid date', { paid_until: iso(now - DAY) }, 'due'],
  ['6 days after the paid date', { paid_until: iso(now - 6 * DAY) }, 'due'],
  ['8 days after the paid date', { paid_until: iso(now - 8 * DAY) }, 'view_only'],
  ['paused', { paid_until: iso(now + 40 * DAY), paused_at: iso(now - DAY), pause_until: iso(now + 20 * DAY) }, 'paused'],
  ['pause ended by its date', { paid_until: iso(now + 40 * DAY), paused_at: iso(now - 30 * DAY), pause_until: iso(now - DAY) }, 'active'],
  ['suspended beats paid', { paid_until: iso(now + 10 * DAY), suspended_at: iso(now - DAY) }, 'suspended'],
  ['closed beats everything', { paid_until: iso(now + 10 * DAY), suspended_at: iso(now - DAY), cancelled_at: iso(now - DAY) }, 'closed'],
  ['closing later still works today', { paid_until: iso(now + 10 * DAY), cancelled_at: iso(now + DAY) }, 'active'],
  ['nothing set', {}, 'view_only'],
]
for (const [name, patch, want] of cases) {
  const got = accountStatus(sub(patch), now)
  check(`status: ${name} → ${want}`, got === want, got)
}
check('trial, active and due can create', ['trial', 'active', 'due'].every((s) => canCreate(s as never)))
check('view only and paused can’t create', !canCreate('view_only') && !canCreate('paused'))
check('closed and suspended can’t sign in, others can', !canSignIn('closed') && !canSignIn('suspended') && canSignIn('view_only') && canSignIn('paused'))

// ── Limits and deals ──
const starter = sub({ plan: 'starter', price_idr: 149_000, paid_until: iso(now + 10 * DAY) })
const sl = planLimits(starter, now)
check('Starter: 40 sessions, 3 frames, 10 days, no flipbook/colour', sl.sessions === 40 && sl.ownFrames === 3 && sl.linkDays === 10 && !sl.flipbook && !sl.accent && !sl.removeBrand)
const pl = planLimits(sub({ plan: 'pro', paid_until: iso(now + 10 * DAY) }), now)
check('Pro: 500 sessions, no frame limit, 90 days, can hide the brand', pl.sessions === 500 && pl.ownFrames === null && pl.linkDays === 90 && pl.removeBrand)
const trialStarter = sub({ plan: 'starter', trial_ends_at: iso(now + DAY) })
check('a trial gets the Studio plan’s limits', planLimits(trialStarter, now).flipbook && planSummary(trialStarter, { sessions_month: 0, own_frames: 0 }, now).plan_name === 'Studio')
const founder = sub({ paid_until: iso(now + 10 * DAY), overrides: { price_idr: 200_000, label: 'harga founder' } })
check('founder deal: Rp200,000 while it runs', currentPrice(founder, now) === 200_000)
check('a deal shows on the summary', planSummary(founder, { sessions_month: 0, own_frames: 0 }, now).deal?.label === 'harga founder')
const ended = sub({ paid_until: iso(now + 10 * DAY), overrides: { price_idr: 200_000, sessions: 999, until: iso(now - DAY) } })
check('an ended deal: normal price and limits again', currentPrice(ended, now) === 299_000 && planLimits(ended, now).sessions === 150)
const custom = sub({ plan: 'starter', paid_until: iso(now + 10 * DAY), overrides: { flipbook: true, ownFrames: null, sessions: 60 } })
const cl = planLimits(custom, now)
check('a deal switches single limits and features', cl.flipbook && cl.ownFrames === null && cl.sessions === 60 && !cl.accent && cl.linkDays === 10)

// ── Dates at 04:00 Jakarta ──
check('04:00 Jakarta = 21:00 UTC the day before', at4am('2027-03-11') === '2027-03-10T21:00:00.000Z')
check('Jakarta day at 23:30 UTC is the next day', jakartaDay(Date.parse('2027-03-10T23:30:00Z')) === '2027-03-11')
check('31 Jan + 1 month = 28 Feb', addMonths('2027-01-31', 1) === '2027-02-28')
check('+12 months', addMonths('2027-03-10', 12) === '2028-03-10')
check('month start in Jakarta', monthStart(now) === '2027-02-28T17:00:00.000Z')

// ── The paid period a payment covers ──
const paid = sub({ paid_until: at4am('2027-03-20') })
const p1 = paymentPeriod(paid, 1, now)
check('paid: continues from the paid date', p1.from === at4am('2027-03-20') && p1.to === at4am('2027-04-20'))
const due = sub({ paid_until: at4am('2027-03-07') })
check('due: continues from the missed date', paymentPeriod(due, 1, now).from === at4am('2027-03-07'))
const lapsed = sub({ paid_until: at4am('2027-01-01') })
check('long unpaid: starts today', paymentPeriod(lapsed, 1, now).from === at4am('2027-03-10'))
const inTrial = sub({ trial_ends_at: at4am('2027-03-15') })
check('during a trial: starts when the trial ends', paymentPeriod(inTrial, 1, now).from === at4am('2027-03-15'))
const yearly = sub({ cycle: 'year', paid_until: at4am('2027-03-20') })
check('yearly: a period is 12 months', paymentPeriod(yearly, 1, now).to === at4am('2028-03-20'))
check('3 monthly periods', paymentPeriod(paid, 3, now).to === at4am('2027-06-20'))

console.log(`plans: ${passed} passed, ${failures.length} failed`)
for (const f of failures) console.log(`  ✗ ${f}`)
process.exit(failures.length ? 1 : 0)
