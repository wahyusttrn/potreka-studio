import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { LoginMessage } from '../components/LoginMessage'
import { SubscriptionPanel } from '../components/SubscriptionPanel'
import { link as linkClass } from '../components/styles'
import { Button, ErrorText, Spinner } from '../components/ui'
import { platformApi } from '../lib/api'
import { appLink, formatDate, formatDateTime, formatDayShort } from '../lib/format'
import type { PlatformStudio as Studio } from '../lib/plans'
import { randomSlug } from '../lib/shared'
import { t } from '../lib/text'

/** Platform admin: one studio, its login (reset a forgotten password) and its usage. */
export function PlatformStudio() {
  const { id } = useParams() as { id: string }
  const [studio, setStudio] = useState<Studio | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    platformApi.studio(id).then(
      (s) => alive && setStudio(s),
      (e) => alive && setError(e),
    )
    return () => {
      alive = false
    }
  }, [id])

  if (!studio) return error ? <ErrorText error={error} /> : <Spinner />

  async function rename() {
    if (!studio) return
    const name = window.prompt(t.platform.renamePrompt, studio.name)
    if (name === null || !name.trim()) return
    try {
      setStudio(await platformApi.renameStudio(studio.id, name.trim()))
    } catch (e) {
      setError(e)
    }
  }

  async function reset() {
    if (!studio?.login || !window.confirm(t.platform.confirmReset(studio.name))) return
    const password = randomSlug(10)
    setBusy(true)
    setError(null)
    try {
      const updated = await platformApi.resetPassword(studio.id, password)
      setStudio(updated)
      setMessage(t.platform.resetMessage(updated.name, appLink('/login'), updated.login?.email ?? '', password))
    } catch (e) {
      setError(e)
    }
    setBusy(false)
  }

  const u = studio.usage
  const numbers: [string, number][] = [
    [t.platform.usageMonth, u.sessions_month],
    [t.platform.usageOpen, u.sessions_open],
    [t.platform.usageTotal, u.sessions_total],
    [t.platform.usageFrames, u.own_frames],
  ]

  return (
    <div className="mx-auto max-w-[1040px]">
      <div className="-mt-2 flex items-center gap-5 text-[15px] leading-[18px] font-semibold">
        <Link to="/platform" className={`${linkClass} mr-auto`}>
          {t.platform.back}
        </Link>
        <button type="button" onClick={rename} className="text-muted hover:text-ink">
          {t.platform.rename}
        </button>
      </div>
      <h1 className="font-display mt-3.5 text-[36px] leading-[42px] font-extrabold tracking-tight break-words sm:text-5xl sm:leading-[58px]">
        {studio.name}
      </h1>
      <p className="mt-1 leading-[19px] text-muted">{t.platform.meta(formatDate(studio.created_at), studio.session_days)}</p>

      <div className="mt-4">
        <ErrorText error={error} />
      </div>

      <div className="mt-6 grid gap-5 md:grid-cols-2">
        <section className="space-y-3 rounded-xl bg-white p-5 ring-1 ring-line ring-inset sm:p-6">
          <h2 className="font-display text-xl leading-6 font-bold">{t.platform.login}</h2>
          {studio.login ? (
            <>
              <p className="truncate text-lg leading-[22px] font-semibold">{studio.login.email}</p>
              <p className="text-[15px] leading-5 text-muted">
                {studio.login.last_sign_in_at ? t.platform.lastSignIn(formatDateTime(studio.login.last_sign_in_at)) : t.platform.neverSignedIn}
              </p>
              {studio.login.must_change_password && (
                <p className="text-[15px] leading-5 font-semibold text-cobalt">{t.platform.waitingPasswordLong}</p>
              )}
              <Button variant="secondary" onClick={reset} disabled={busy}>
                {busy ? t.common.saving : t.platform.reset}
              </Button>
            </>
          ) : (
            <p className="text-muted">{t.platform.noLogin}</p>
          )}
        </section>

        <section className="space-y-4 rounded-xl bg-white p-5 ring-1 ring-line ring-inset sm:p-6">
          <h2 className="font-display text-xl leading-6 font-bold">{t.platform.usage}</h2>
          <dl className="grid grid-cols-2 gap-4">
            {numbers.map(([label, n]) => (
              <div key={label}>
                <dt className="text-sm text-muted">{label}</dt>
                <dd className="font-display text-[28px] leading-[34px] font-extrabold">{n}</dd>
              </div>
            ))}
          </dl>
          <p className="text-[15px] leading-5 text-muted">
            {u.last_session_at ? t.platform.lastSession(formatDayShort(u.last_session_at)) : t.platform.noSessions}
          </p>
        </section>
      </div>

      {message && (
        <div className="mt-5">
          <LoginMessage title={t.platform.reset} message={message} />
        </div>
      )}

      <h2 className="font-display mt-9 mb-3.5 text-[28px] leading-[34px] font-extrabold">{t.platform.actions}</h2>
      <SubscriptionPanel studio={studio} onChange={setStudio} />
    </div>
  )
}
