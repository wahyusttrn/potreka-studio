import { useState, type FormEvent, type ReactNode } from 'react'
import { platformApi } from '../lib/api'
import { DAY_MS, formatDate, formatDateTime, formatRupiah } from '../lib/format'
import {
  PAUSE_DAYS,
  PAYMENT_METHODS,
  PLAN_IDS,
  PLANS,
  jakartaDay,
  paymentPeriod,
  type Cycle,
  type Deal,
  type PaymentMethod,
  type PlanId,
  type PlatformStudio,
} from '../lib/plans'
import { t } from '../lib/text'
import { statusTone } from './statusTone'
import { field, fieldSm } from './styles'
import { Badge, Button, ErrorText, Field } from './ui'

type Panel = 'payment' | 'plan' | 'deal' | 'pause' | 'trial' | null
type Studio = PlatformStudio

const card = 'space-y-4 rounded-xl bg-white p-5 ring-1 ring-line ring-inset sm:p-6'
const h2 = 'font-display text-xl leading-6 font-bold'

/**
 * Platform admin: the studio's plan, payments (recorded by hand), custom deal, pause, trial, suspend and close.
 * Every action goes through the API, which applies the plan's rules and writes the history.
 */
export function SubscriptionPanel({ studio, onChange }: { studio: Studio; onChange: (s: Studio) => void }) {
  const [open, setOpen] = useState<Panel>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const sub = studio.subscription
  const plan = PLANS[sub.plan]

  async function run(work: () => Promise<Studio>) {
    setBusy(true)
    setError(null)
    try {
      onChange(await work())
      setOpen(null)
    } catch (e) {
      setError(e)
    }
    setBusy(false)
  }

  const toggle = (p: Panel) => setOpen((o) => (o === p ? null : p))
  const dateLine =
    studio.status === 'paused' && sub.pause_until
      ? t.plan.pausedUntil(formatDate(sub.pause_until))
      : studio.status === 'trial' && sub.trial_ends_at
        ? t.plan.trialUntil(formatDate(sub.trial_ends_at))
        : sub.paid_until
          ? t.plan.paidUntil(formatDate(sub.paid_until))
          : null
  const deal = studio.price_now !== sub.price_idr || Object.keys(sub.overrides).length > 0

  return (
    <div className="space-y-5">
      <section className={card}>
        <div className="flex flex-wrap items-start gap-3">
          <div className="mr-auto min-w-0">
            <h2 className={h2}>{t.plan.name(plan.name)}</h2>
            <p className="mt-1 text-[15px] leading-5 text-muted">
              {t.platform.price(formatRupiah(studio.price_now), sub.cycle)}
              {deal && sub.overrides.label ? ` · ${sub.overrides.label}` : ''}
              {sub.overrides.until ? ` · ${t.plan.deal(null, formatDate(sub.overrides.until))}` : ''}
            </p>
            {dateLine && <p className="text-[15px] leading-5 text-muted">{dateLine}</p>}
            <p className="text-[15px] leading-5 text-muted">{t.platform.sessionsOf(studio.usage.sessions_month, studio.limits.sessions)}</p>
          </div>
          <Badge tone={statusTone[studio.status]}>{t.plan.status[studio.status]}</Badge>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => toggle('payment')}>
            {t.platform.recordPayment}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => toggle('plan')}>
            {t.platform.changePlan}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => toggle('deal')}>
            {t.platform.deal}
          </Button>
          {studio.status === 'paused' ? (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(() => platformApi.action(studio.id, 'resume'))}>
              {t.platform.resume}
            </Button>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => toggle('pause')}>
              {t.platform.pause}
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={() => toggle('trial')}>
            {t.platform.extendTrial}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              sub.suspended_at
                ? run(() => platformApi.action(studio.id, 'unsuspend'))
                : window.confirm(t.platform.confirmSuspend(studio.name)) && run(() => platformApi.action(studio.id, 'suspend'))
            }
          >
            {sub.suspended_at ? t.platform.unsuspend : t.platform.suspend}
          </Button>
          <Button
            size="sm"
            variant={studio.status === 'closed' ? 'ghost' : 'danger'}
            disabled={busy}
            onClick={() =>
              studio.status === 'closed'
                ? run(() => platformApi.action(studio.id, 'reopen'))
                : window.confirm(t.platform.confirmClose(studio.name)) && run(() => platformApi.action(studio.id, 'close'))
            }
          >
            {studio.status === 'closed' ? t.platform.reopen : t.platform.close}
          </Button>
        </div>

        <ErrorText error={error} />
        {open === 'payment' && <PaymentForm studio={studio} busy={busy} run={run} />}
        {open === 'plan' && <PlanForm studio={studio} busy={busy} run={run} />}
        {open === 'deal' && <DealForm studio={studio} busy={busy} run={run} />}
        {open === 'pause' && <PauseForm studio={studio} busy={busy} run={run} />}
        {open === 'trial' && <TrialForm studio={studio} busy={busy} run={run} />}

        <NoteForm studio={studio} busy={busy} run={run} />
      </section>

      <section className={card}>
        <h2 className={h2}>{t.platform.payments}</h2>
        {!studio.payments?.length ? (
          <p className="text-muted">{t.platform.noPayments}</p>
        ) : (
          <ul className="divide-y divide-line">
            {studio.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3 text-[15px] leading-5">
                <span className="font-semibold">
                  {formatRupiah(p.amount_idr)} · {t.platform.methods[p.method]}
                </span>
                <span className="text-muted">{t.platform.paidPeriod(formatDate(p.period_from), formatDate(p.period_to))}</span>
                <span className="w-full text-sm text-muted">
                  {formatDateTime(p.paid_at)}
                  {p.reference ? ` · ${p.reference}` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {!!studio.events?.length && (
        <section className={card}>
          <h2 className={h2}>{t.platform.history}</h2>
          <ul className="space-y-2 text-[15px] leading-5">
            {studio.events.map((e) => (
              <li key={e.id} className="flex flex-wrap gap-x-3">
                <span className="text-muted tabular-nums">{formatDateTime(e.created_at)}</span>
                <span className="font-semibold">{t.platform.events[e.action] ?? e.action}</span>
                <span className="text-muted">{e.actor}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

type FormProps = { studio: Studio; busy: boolean; run: (work: () => Promise<Studio>) => void }

function SubForm({ onSubmit, busy, children, extra }: { onSubmit: () => void; busy: boolean; children: ReactNode; extra?: ReactNode }) {
  function submit(e: FormEvent) {
    e.preventDefault()
    onSubmit()
  }
  return (
    <form onSubmit={submit} className="grid gap-4 rounded-xl bg-paper p-4 sm:grid-cols-2">
      {children}
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? t.common.saving : t.common.save}
        </Button>
        {extra}
      </div>
    </form>
  )
}

function PaymentForm({ studio, busy, run }: FormProps) {
  const [periods, setPeriods] = useState(1)
  const [amount, setAmount] = useState(String(studio.price_now))
  const [method, setMethod] = useState<PaymentMethod>('qris')
  const [reference, setReference] = useState('')
  const { from, to } = paymentPeriod(studio.subscription, periods)
  return (
    <SubForm
      busy={busy}
      onSubmit={() => run(() => platformApi.recordPayment(studio.id, { amount_idr: Number(amount), method, reference, periods }))}
    >
      <Field label={t.platform.periods} hint={t.platform.paidPeriod(formatDate(from), formatDate(to))}>
        <select
          value={periods}
          onChange={(e) => {
            const n = Number(e.target.value)
            setPeriods(n)
            setAmount(String(studio.price_now * n))
          }}
          className={field}
        >
          {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {t.platform.periodLabel(n, studio.subscription.cycle)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t.platform.amount}>
        <input type="number" min={0} required value={amount} onChange={(e) => setAmount(e.target.value)} className={`${field} tabular-nums`} />
      </Field>
      <Field label={t.platform.method}>
        <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} className={field}>
          {PAYMENT_METHODS.map((m) => (
            <option key={m} value={m}>
              {t.platform.methods[m]}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t.platform.reference} hint={t.platform.referenceHint}>
        <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} className={field} />
      </Field>
    </SubForm>
  )
}

function PlanForm({ studio, busy, run }: FormProps) {
  const sub = studio.subscription
  const [plan, setPlan] = useState<PlanId>(sub.plan)
  const [cycle, setCycle] = useState<Cycle>(sub.cycle)
  const [price, setPrice] = useState('')
  return (
    <SubForm
      busy={busy}
      onSubmit={() =>
        run(() => platformApi.updateSubscription(studio.id, { plan, cycle, ...(price.trim() ? { price_idr: Number(price) } : {}) }))
      }
    >
      <Field label={t.platform.planField}>
        <select value={plan} onChange={(e) => setPlan(e.target.value as PlanId)} className={field}>
          {PLAN_IDS.map((id) => (
            <option key={id} value={id}>
              {PLANS[id].name} · {formatRupiah(PLANS[id].price[cycle])}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t.platform.cycle}>
        <select value={cycle} onChange={(e) => setCycle(e.target.value as Cycle)} className={field}>
          {(['month', 'year'] as const).map((c) => (
            <option key={c} value={c}>
              {t.platform.cycles[c]}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t.platform.priceField} hint={t.platform.priceHint}>
        <input
          type="number"
          min={0}
          value={price}
          placeholder={String(PLANS[plan].price[cycle])}
          onChange={(e) => setPrice(e.target.value)}
          className={`${field} tabular-nums`}
        />
      </Field>
    </SubForm>
  )
}

type Tri = '' | 'on' | 'off'
const tri = (v: boolean | undefined): Tri => (v === undefined ? '' : v ? 'on' : 'off')
const num = (s: string) => (s.trim() === '' ? undefined : Number(s))

function DealForm({ studio, busy, run }: FormProps) {
  const d = studio.subscription.overrides
  const [label, setLabel] = useState(d.label ?? '')
  const [price, setPrice] = useState(d.price_idr?.toString() ?? '')
  const [sessions, setSessions] = useState(d.sessions?.toString() ?? '')
  const [unlimitedFrames, setUnlimitedFrames] = useState(d.ownFrames === null)
  const [frames, setFrames] = useState(typeof d.ownFrames === 'number' ? String(d.ownFrames) : '')
  const [linkDays, setLinkDays] = useState(d.linkDays?.toString() ?? '')
  const [features, setFeatures] = useState({ flipbook: tri(d.flipbook), accent: tri(d.accent), removeBrand: tri(d.removeBrand) })
  const [until, setUntil] = useState(d.until ? jakartaDay(Date.parse(d.until)) : '')

  function save() {
    const deal: Omit<Deal, 'until'> & { until?: string | null } = {
      label: label.trim() || undefined,
      price_idr: num(price),
      sessions: num(sessions),
      ownFrames: unlimitedFrames ? null : num(frames),
      linkDays: num(linkDays),
      until: until || undefined,
    }
    for (const [k, v] of Object.entries(features)) if (v) (deal as Record<string, unknown>)[k] = v === 'on'
    const clean = Object.fromEntries(Object.entries(deal).filter(([, v]) => v !== undefined))
    run(() => platformApi.updateSubscription(studio.id, { overrides: clean as Deal }))
  }

  return (
    <SubForm
      busy={busy}
      onSubmit={save}
      extra={
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => run(() => platformApi.updateSubscription(studio.id, { overrides: {} }))}>
          {t.platform.clearDeal}
        </Button>
      }
    >
      <p className="text-[15px] leading-5 text-muted sm:col-span-2">{t.platform.dealHint}</p>
      <Field label={t.platform.dealLabel} hint={t.platform.dealLabelHint}>
        <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} className={field} />
      </Field>
      <Field label={t.platform.dealPrice}>
        <input type="number" min={0} value={price} onChange={(e) => setPrice(e.target.value)} className={`${field} tabular-nums`} />
      </Field>
      <Field label={t.platform.dealSessions}>
        <input type="number" min={1} value={sessions} placeholder={String(PLANS[studio.subscription.plan].sessions)} onChange={(e) => setSessions(e.target.value)} className={`${field} tabular-nums`} />
      </Field>
      <Field label={t.platform.dealFrames} hint={t.platform.dealFramesHint}>
        <span className="flex flex-wrap items-center gap-3">
          <input
            type="number"
            min={0}
            value={frames}
            disabled={unlimitedFrames}
            onChange={(e) => setFrames(e.target.value)}
            className={`${fieldSm} w-24 tabular-nums`}
          />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={unlimitedFrames} onChange={(e) => setUnlimitedFrames(e.target.checked)} className="size-4 accent-cobalt" />
            {t.platform.dealUnlimitedFrames}
          </label>
        </span>
      </Field>
      <Field label={t.platform.dealLinkDays}>
        <input type="number" min={1} max={90} value={linkDays} onChange={(e) => setLinkDays(e.target.value)} className={`${field} tabular-nums`} />
      </Field>
      <Field label={t.platform.dealUntil} hint={t.platform.dealUntilHint}>
        <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={field} />
      </Field>
      {(['flipbook', 'accent', 'removeBrand'] as const).map((k) => (
        <Field key={k} label={t.platform.feature[k]}>
          <select value={features[k]} onChange={(e) => setFeatures({ ...features, [k]: e.target.value as Tri })} className={field}>
            <option value="">{t.platform.followPlan}</option>
            <option value="on">{t.platform.on}</option>
            <option value="off">{t.platform.off}</option>
          </select>
        </Field>
      ))}
    </SubForm>
  )
}

function PauseForm({ studio, busy, run }: FormProps) {
  // Captured once: the date limits only need today
  const [now] = useState(() => Date.now())
  const [until, setUntil] = useState(() => jakartaDay(now + 30 * DAY_MS))
  if (studio.status !== 'active') return <p className="rounded-xl bg-paper p-4 text-[15px] leading-5 text-muted">{t.platform.pauseOnlyActive}</p>
  return (
    <SubForm busy={busy} onSubmit={() => run(() => platformApi.action(studio.id, 'pause', { until }))}>
      <Field label={t.platform.pauseUntil} hint={t.platform.pauseRules(studio.pause_days_used ?? 0)}>
        <input
          type="date"
          required
          value={until}
          min={jakartaDay(now + PAUSE_DAYS.min * DAY_MS)}
          max={jakartaDay(now + PAUSE_DAYS.max * DAY_MS)}
          onChange={(e) => setUntil(e.target.value)}
          className={field}
        />
      </Field>
      <ul className="space-y-1 text-[15px] leading-5">
        {t.platform.pauseKeeps.map((line) => (
          <li key={line}>✓ {line}</li>
        ))}
        <li className="text-muted">✗ {t.platform.pauseBlocks}</li>
      </ul>
    </SubForm>
  )
}

function TrialForm({ studio, busy, run }: FormProps) {
  const current = studio.subscription.trial_ends_at
  const [until, setUntil] = useState(() => jakartaDay(Math.max(Date.now(), current ? Date.parse(current) : 0) + 7 * DAY_MS))
  return (
    <SubForm busy={busy} onSubmit={() => run(() => platformApi.updateSubscription(studio.id, { trial_ends_at: until }))}>
      <Field label={t.platform.trialUntilField}>
        <input type="date" required value={until} onChange={(e) => setUntil(e.target.value)} className={field} />
      </Field>
    </SubForm>
  )
}

function NoteForm({ studio, busy, run }: FormProps) {
  const saved = studio.subscription.note ?? ''
  const [note, setNote] = useState(saved)
  return (
    <div className="space-y-2">
      <Field label={t.platform.note}>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} className={`${field} h-auto py-3`} />
      </Field>
      {note !== saved && (
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(() => platformApi.updateSubscription(studio.id, { note }))}>
          {t.platform.saveNote}
        </Button>
      )}
    </div>
  )
}
