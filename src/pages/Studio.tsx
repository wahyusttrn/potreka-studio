import { useState, type CSSProperties, type FormEvent } from 'react'
import { Mark } from '../components/Logo'
import { field } from '../components/styles'
import { Button, Card, ErrorText, Field, Spinner } from '../components/ui'
import { useStudio } from '../components/useStudio'
import { adminApi, meApi } from '../lib/api'
import { accentVars } from '../lib/color'
import { DAY_MS, formatDayMonth } from '../lib/format'
import { decode, toBlob } from '../lib/image'
import {
  DEFAULT_ACCENT,
  LOGO_MAX_EDGE,
  PASSWORD_MIN,
  SESSION_DAYS_RANGE,
  isHexColor,
  normalizeWhatsapp,
  studioLogoUrl,
} from '../lib/shared'
import { t } from '../lib/text'

/** Logo as a PNG at most LOGO_MAX_EDGE wide/tall (keeps transparency; JPEG/WebP end up the same). */
async function logoPng(file: File): Promise<Blob> {
  const bmp = await decode(file)
  const k = Math.min(1, LOGO_MAX_EDGE / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * k)
  c.height = Math.round(bmp.height * k)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  return toBlob(c, 'image/png')
}

export function Studio() {
  const { studio, setStudio, plan } = useStudio()
  const accentAllowed = plan.limits.accent
  const maxDays = Math.min(SESSION_DAYS_RANGE.max, plan.limits.linkDays)
  const [name, setName] = useState(studio.name)
  const [accent, setAccent] = useState(studio.accent ?? '')
  const [whatsapp, setWhatsapp] = useState(studio.whatsapp ?? '')
  const [days, setDays] = useState(String(studio.session_days))
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [logoBusy, setLogoBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const accentOk = accent === '' || isHexColor(accent)
  const wa = normalizeWhatsapp(whatsapp)
  const daysNum = Number(days)
  const daysOk = Number.isInteger(daysNum) && daysNum >= SESSION_DAYS_RANGE.min && daysNum <= maxDays

  async function save(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!name.trim()) return setError(t.studio.nameRequired)
    if (!accentOk) return setError(t.studio.accentInvalid)
    if (wa === undefined) return setError(t.studio.whatsappInvalid)
    if (!daysOk) return setError(`${t.studio.sessionDays}: ${SESSION_DAYS_RANGE.min}–${maxDays} ${t.studio.days}`)
    setSaving(true)
    try {
      const updated = await adminApi.updateStudio({
        name: name.trim(),
        // Without the plan's own colour the saved one is kept as it is (used again after an upgrade)
        ...(accentAllowed ? { accent: accent ? accent.toLowerCase() : null } : {}),
        whatsapp: wa,
        session_days: daysNum,
      })
      setStudio(updated)
      setName(updated.name)
      setWhatsapp(updated.whatsapp ?? '')
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (e) {
      setError(e)
    } finally {
      setSaving(false)
    }
  }

  async function changeLogo(file: File | null) {
    setError(null)
    setLogoBusy(true)
    try {
      setStudio(await adminApi.setStudioLogo(file ? await logoPng(file) : null))
    } catch (e) {
      setError(e)
    } finally {
      setLogoBusy(false)
    }
  }

  const logo = studioLogoUrl(studio.id, studio.logo_key)
  const previewAccent = accentAllowed && accentOk && accent ? accent : null

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="font-display text-[40px] leading-[44px] font-extrabold tracking-tight sm:text-5xl sm:leading-[52px]">
          {t.studio.title}
        </h1>
        <p className="text-muted">{t.studio.subtitle}</p>
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-6">
          <Card className="space-y-6">
            <div className="flex flex-col gap-2">
              <span className="text-sm font-semibold">{t.studio.logo}</span>
              <div className="flex flex-wrap items-center gap-4">
                <div className="checker grid h-16 w-28 shrink-0 place-items-center overflow-hidden rounded-lg ring-1 ring-line">
                  {logoBusy ? <Spinner /> : logo ? <img src={logo} alt="" className="max-h-14 max-w-24 object-contain" /> : null}
                </div>
                <label className="inline-flex min-h-10 cursor-pointer items-center rounded-full bg-white px-4 py-2 text-sm font-bold ring-1 ring-field ring-inset hover:bg-hover focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-cobalt">
                  {logo ? t.studio.changeLogo : t.studio.chooseLogo}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    hidden
                    disabled={logoBusy}
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) changeLogo(f)
                      e.target.value = ''
                    }}
                  />
                </label>
                {logo && (
                  <Button variant="danger" size="sm" onClick={() => changeLogo(null)} disabled={logoBusy}>
                    {t.studio.removeLogo}
                  </Button>
                )}
              </div>
              <span className="text-[13px] leading-[18px] text-muted">{t.studio.logoHint}</span>
            </div>

            <form onSubmit={save} className="space-y-6">
              <Field label={t.studio.name}>
                <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required className={field} />
              </Field>

              <Field label={t.studio.accent} hint={!accentAllowed ? t.plan.noAccent : accentOk ? t.studio.accentHint : t.studio.accentInvalid}>
                <span className="flex gap-2">
                  <input
                    type="color"
                    value={previewAccent ?? DEFAULT_ACCENT}
                    onChange={(e) => setAccent(e.target.value)}
                    disabled={!accentAllowed}
                    aria-label={t.studio.accent}
                    className="h-12 w-14 shrink-0 cursor-pointer rounded-xl border border-field bg-white p-1"
                  />
                  <input
                    value={accent}
                    onChange={(e) => setAccent(e.target.value.trim())}
                    placeholder={DEFAULT_ACCENT}
                    maxLength={7}
                    disabled={!accentAllowed}
                    className={`${field} font-mono`}
                    aria-invalid={!accentOk}
                  />
                </span>
              </Field>
              {accent && accentAllowed && (
                <Button variant="ghost" size="sm" onClick={() => setAccent('')} className="-mt-4 -ml-4">
                  {t.studio.accentDefault}
                </Button>
              )}

              <Field label={t.studio.whatsapp} hint={wa === undefined ? t.studio.whatsappInvalid : t.studio.whatsappHint}>
                <input
                  type="tel"
                  inputMode="tel"
                  value={whatsapp}
                  onChange={(e) => setWhatsapp(e.target.value)}
                  placeholder={t.studio.whatsappPlaceholder}
                  className={field}
                  aria-invalid={wa === undefined}
                />
              </Field>

              <Field label={t.studio.sessionDays} hint={t.studio.sessionDaysHint}>
                <span className="flex w-40 items-center gap-3">
                  <input
                    type="number"
                    min={SESSION_DAYS_RANGE.min}
                    max={maxDays}
                    value={days}
                    onChange={(e) => setDays(e.target.value)}
                    className={`${field} tabular-nums`}
                  />
                  <span className="text-muted">{t.studio.days}</span>
                </span>
              </Field>

              <ErrorText error={error} />
              <Button type="submit" disabled={saving}>
                {saving ? t.common.saving : saved ? t.studio.saved : t.studio.save}
              </Button>
            </form>
          </Card>

          <PasswordCard />
        </div>

        <GalleryPreview
          name={name.trim() || studio.name}
          logo={logo}
          accent={previewAccent}
          days={daysOk ? daysNum : Math.min(studio.session_days, maxDays)}
          brand={!plan.limits.removeBrand}
        />
      </div>
    </div>
  )
}

function PasswordCard() {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<unknown>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setDone(false)
    if (password.length < PASSWORD_MIN) return setError(t.studio.passwordShort)
    setBusy(true)
    try {
      // Through the API: it also signs out every other device that knew the old password
      await meApi.changePassword(password)
      setPassword('')
      setDone(true)
    } catch (err) {
      setError(err)
    }
    setBusy(false)
  }

  return (
    <Card>
      <form onSubmit={submit} className="space-y-5">
        <h2 className="font-display text-2xl leading-[30px] font-bold">{t.studio.password}</h2>
        <Field label={t.studio.newPassword} hint={t.studio.passwordHint}>
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={field}
          />
        </Field>
        <ErrorText error={error} />
        {done && <p className="rounded-xl bg-cobalt-tint px-4 py-3 text-sm text-cobalt">{t.studio.passwordChanged}</p>}
        <Button type="submit" variant="secondary" disabled={busy || !password}>
          {busy ? t.common.saving : t.studio.changePassword}
        </Button>
      </form>
    </Card>
  )
}

/** A small copy of the customer gallery, redrawn while typing */
function GalleryPreview({ name, logo, accent, days, brand }: { name: string; logo: string | null; accent: string | null; days: number; brand: boolean }) {
  // Captured once: the preview only needs today's date
  const [today] = useState(() => Date.now())
  const style = accentVars(accent) as CSSProperties
  return (
    <aside className="space-y-3 lg:sticky lg:top-24 lg:self-start">
      <p className="text-sm font-semibold text-muted">{t.studio.preview}</p>
      <div className="mx-auto w-full max-w-[360px] overflow-hidden rounded-[28px] bg-paper p-5 ring-1 ring-line" style={style}>
        {logo ? (
          <img src={logo} alt={name} className="h-10 w-auto max-w-[160px] object-contain object-left" />
        ) : (
          <p className="font-display truncate font-bold text-(--accent-text)">{name}</p>
        )}
        <p className="font-display mt-4 text-[26px] leading-[30px] font-extrabold tracking-tight">{t.studio.previewSession}</p>
        <p className="mt-2 text-sm text-muted">{t.gallery.saveBefore(formatDayMonth(new Date(today + days * DAY_MS).toISOString()))}</p>
        <div className="relative mt-5">
          <div className="absolute inset-0 translate-x-2 rotate-3 rounded-lg bg-page-gradient" aria-hidden="true" />
          <div className="relative aspect-video rounded-lg bg-quiet ring-1 ring-line" />
        </div>
        <span className="mt-5 inline-flex min-h-10 items-center rounded-full bg-accent-gradient px-5 text-sm font-bold text-(--on-accent)">
          {t.gallery.saveVideo}
        </span>
        <div className="mt-5 grid grid-cols-3 gap-1.5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="aspect-square rounded-md bg-quiet" />
          ))}
        </div>
        {brand && (
          <p className="mt-5 flex items-center justify-center gap-1.5 text-xs text-muted">
            <Mark className="h-3 w-auto" />
            {t.brand.madeWith}
          </p>
        )}
      </div>
    </aside>
  )
}
