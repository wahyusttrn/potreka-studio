import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { LoginMessage } from '../components/LoginMessage'
import { field } from '../components/styles'
import { statusTone } from '../components/statusTone'
import { Badge, Button, ErrorText, Field, Spinner } from '../components/ui'
import { platformApi } from '../lib/api'
import { appLink, formatDayShort } from '../lib/format'
import { DAY_MS, formatRupiah } from '../lib/format'
import { PLANS, type PlatformStudio } from '../lib/plans'
import { PASSWORD_MIN, randomSlug } from '../lib/shared'
import { t } from '../lib/text'

/** Platform admin: every studio with its login and usage, and creating a studio with its login. */
export function PlatformStudios() {
  const [studios, setStudios] = useState<PlatformStudio[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<{ studio: PlatformStudio; message: string } | null>(null)

  useEffect(() => {
    let alive = true
    platformApi.studios().then(
      (s) => alive && setStudios(s),
      (e) => alive && setError(e),
    )
    return () => {
      alive = false
    }
  }, [])

  return (
    <div className="mx-auto max-w-[1040px]">
      <div className="flex flex-wrap items-end gap-4">
        <div className="mr-auto">
          <h1 className="font-display text-[40px] leading-[48px] font-extrabold tracking-tight sm:text-5xl sm:leading-[58px]">
            {t.platform.title}
          </h1>
          <p className="mt-1 leading-[19px] text-muted">{t.platform.subtitle}</p>
        </div>
        {!creating && (
          <Button
            onClick={() => {
              setCreating(true)
              setCreated(null)
            }}
          >
            {t.platform.newStudio}
          </Button>
        )}
      </div>

      {creating && (
        <NewStudio
          onCancel={() => setCreating(false)}
          onCreated={(studio, password) => {
            setStudios((all) => [...(all ?? []), studio])
            setCreating(false)
            setCreated({ studio, message: t.platform.message(studio.name, appLink('/login'), studio.login?.email ?? '', password) })
          }}
        />
      )}

      {created && (
        <div className="mt-7 space-y-3">
          <LoginMessage title={t.platform.created(created.studio.name)} message={created.message} />
          <Link to={`/platform/studios/${created.studio.id}`} className="inline-block font-semibold text-cobalt hover:underline">
            {t.platform.openStudio}
          </Link>
        </div>
      )}

      {studios && <DueThisWeek studios={studios} />}

      <div className="mt-8">
        <ErrorText error={error} />
        {!studios ? (
          !error && <Spinner />
        ) : studios.length === 0 ? (
          <p className="text-muted">{t.platform.empty}</p>
        ) : (
          <ul className="space-y-3 sm:space-y-0 sm:divide-y sm:divide-line sm:overflow-hidden sm:rounded-xl sm:bg-white sm:ring-1 sm:ring-line sm:ring-inset">
            {studios.map((s) => (
              <li key={s.id}>
                <Link
                  to={`/platform/studios/${s.id}`}
                  className="flex items-center gap-4 rounded-xl bg-white p-4 hover:bg-hover sm:rounded-none sm:bg-transparent sm:px-5 sm:py-5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-display truncate text-lg leading-[22px] font-bold sm:text-xl sm:leading-6">{s.name}</p>
                    <p className="mt-1.5 text-sm text-muted sm:truncate">{meta(s)}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <Badge tone={statusTone[s.status]}>{t.plan.status[s.status]}</Badge>
                    {s.login?.must_change_password ? (
                      <Badge tone="soon">{t.platform.waitingPassword}</Badge>
                    ) : !s.login ? (
                      <Badge tone="expired">{t.platform.noLogin}</Badge>
                    ) : null}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/** "Studio · dibayar s/d 12 Jan · 36 dari 150 sesi · 3 galeri terbuka · senja@… · sesi terakhir 28 Des" */
function meta(s: PlatformStudio) {
  const parts: string[] = [PLANS[s.subscription.plan].name]
  const sub = s.subscription
  if (s.status === 'trial' && sub.trial_ends_at) parts.push(t.platform.trialEnds(formatDayShort(sub.trial_ends_at)))
  else if (sub.paid_until) parts.push(t.platform.paidTo(formatDayShort(sub.paid_until)))
  parts.push(t.platform.sessionsOf(s.usage.sessions_month, s.limits.sessions), t.platform.openGalleries(s.usage.sessions_open))
  if (s.login) parts.push(s.login.email)
  if (s.usage.last_session_at) parts.push(t.platform.lastActive(formatDayShort(s.usage.last_session_at)))
  else if (s.login && !s.login.last_sign_in_at) parts.push(t.platform.neverSignedIn)
  return parts.join(' · ')
}

function NewStudio({ onCancel, onCreated }: { onCancel: () => void; onCreated: (s: PlatformStudio, password: string) => void }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState(() => randomSlug(10))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (password.length < PASSWORD_MIN) return setError(t.studio.passwordShort)
    setBusy(true)
    try {
      onCreated(await platformApi.createStudio({ name: name.trim(), email: email.trim(), password }), password)
    } catch (err) {
      setError(err)
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="mt-7 grid gap-4 rounded-xl bg-white p-5 ring-1 ring-line ring-inset sm:grid-cols-2 sm:p-6">
      <Field label={t.platform.name}>
        <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} className={field} />
      </Field>
      <Field label={t.platform.email} hint={t.platform.emailHint}>
        <input type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
      </Field>
      <Field label={t.platform.tempPassword} hint={t.platform.tempHint}>
        <span className="flex gap-2">
          <input required autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} className={`${field} font-mono`} />
          <Button type="button" variant="secondary" onClick={() => setPassword(randomSlug(10))} className="shrink-0">
            {t.platform.generate}
          </Button>
        </span>
      </Field>
      <div className="space-y-3 sm:col-span-2">
        <ErrorText error={error} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>
            {busy ? t.platform.creating : t.platform.create}
          </Button>
          <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
            {t.common.cancel}
          </Button>
        </div>
      </div>
    </form>
  )
}

/**
 * Studios to remind this week: paid date within 7 days or already past it (due), or a trial ending within 7 days.
 * Payments are recorded by hand, so this list plus a ready WhatsApp message is the whole billing run.
 */
function DueThisWeek({ studios }: { studios: PlatformStudio[] }) {
  // Captured once per mount: the list only needs today's date
  const [now] = useState(() => Date.now())
  const soon = now + 7 * DAY_MS
  const due = studios.filter((s) => {
    const sub = s.subscription
    if (s.status === 'due') return true
    if (s.status === 'active') return Date.parse(sub.paid_until!) < soon
    if (s.status === 'trial') return Date.parse(sub.trial_ends_at!) < soon
    return false
  })
  return (
    <section className="mt-8 space-y-3">
      <h2 className="font-display text-2xl leading-[30px] font-bold">{t.platform.dueThisWeek}</h2>
      {due.length === 0 ? (
        <p className="text-muted">{t.platform.dueNone}</p>
      ) : (
        <ul className="space-y-2">
          {due.map((s) => {
            const sub = s.subscription
            const trial = s.status === 'trial'
            const date = formatDayShort(trial ? sub.trial_ends_at! : sub.paid_until!)
            const message = trial
              ? t.platform.trialMessage(s.name, date)
              : t.platform.remindMessage(s.name, date, formatRupiah(s.price_now))
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-white p-4 ring-1 ring-line ring-inset">
                <div className="mr-auto min-w-0">
                  <Link to={`/platform/studios/${s.id}`} className="font-bold hover:underline">
                    {s.name}
                  </Link>
                  <p className="text-sm text-muted">
                    {trial ? t.platform.trialEnds(date) : t.platform.paidTo(date)} · {formatRupiah(s.price_now)}
                  </p>
                </div>
                {s.whatsapp ? (
                  <a
                    href={`https://wa.me/${s.whatsapp}?text=${encodeURIComponent(message)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-10 items-center rounded-full bg-white px-5 text-sm font-bold text-ink ring-1 ring-field ring-inset hover:bg-hover"
                  >
                    {t.platform.remind}
                  </a>
                ) : (
                  <span className="text-sm text-muted">{t.platform.noWhatsapp}</span>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
