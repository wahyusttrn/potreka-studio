import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { AdminImage } from '../components/AdminImage'
import { SessionStatus } from '../components/SessionStatus'
import { field } from '../components/styles'
import { Button, ErrorText, Spinner } from '../components/ui'
import { useMedia } from '../components/useMedia'
import { useAllowed, useStudio } from '../components/useStudio'
import { adminApi } from '../lib/api'
import { DAY_MS, daysLeft, formatDate, formatDayShort } from '../lib/format'
import { PURGE_GRACE_DAYS, SESSION_NAME_MAX, type Session } from '../lib/shared'
import { supabase } from '../lib/supabase'
import { t } from '../lib/text'

type Row = Session & { photos: { count: number }[]; takes: { count: number }[]; first: { id: string }[] }

// The search box only appears once the list gets long; the approved mockups have none
const SEARCH_FROM = 12

export function Sessions() {
  const navigate = useNavigate()
  const { studio, plan, reloadPlan } = useStudio()
  const allowed = useAllowed()
  const linkDays = Math.min(studio.session_days, plan.limits.linkDays)
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  const [filter, setFilter] = useState('')
  const wide = useMedia('(min-width: 640px)')

  useEffect(() => {
    supabase
      .from('sessions')
      // first = one raw photo per session, for the row's thumbnail
      .select('*, photos(count), takes(count), first:photos(id)')
      .eq('first.kind', 'raw')
      .order('created_at', { referencedTable: 'first' })
      .limit(1, { referencedTable: 'first' })
      .order('created_at', { ascending: false })
      .limit(200)
      .then(({ data, error }) => {
        if (error) setError(error)
        else setRows(data as Row[])
      })
  }, [])

  async function create(e: FormEvent) {
    e.preventDefault()
    setCreating(true)
    setError(null)
    try {
      // Through the API: it applies the plan (status, monthly sessions, longest link)
      const session = await adminApi.createSession(name.trim())
      reloadPlan()
      navigate(`/admin/sessions/${session.id}`)
    } catch (err) {
      setError(err)
      setCreating(false)
    }
  }

  const q = filter.trim().toLowerCase()
  const visible = rows?.filter((r) => !q || r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q))

  // Layout from the approved mockups (Sessions · desktop / phone)
  return (
    <div className="mx-auto max-w-[1040px]">
      <h1 className="font-display text-[40px] leading-[48px] font-extrabold tracking-tight sm:text-5xl sm:leading-[58px]">
        {t.sessions.title}
      </h1>
      <p className="mt-1 hidden leading-[19px] text-muted sm:block">{t.sessions.subtitle(linkDays)}</p>

      <form onSubmit={create} className="mt-5 flex flex-col gap-3 sm:mt-[27px] sm:flex-row sm:gap-5 sm:rounded-xl sm:bg-white sm:p-5 sm:ring-1 sm:ring-line sm:ring-inset">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label={t.sessions.newLabel}
          maxLength={SESSION_NAME_MAX}
          disabled={!allowed.session}
          placeholder={wide ? t.sessions.newPlaceholder : t.sessions.newPlaceholderShort}
          className={`${field} min-w-0 sm:flex-1`}
        />
        <Button type="submit" disabled={creating || !allowed.session} className="sm:w-40">
          {creating ? t.sessions.creating : t.sessions.create}
        </Button>
      </form>
      {!allowed.session && <p className="mt-3 text-[15px] leading-5 text-muted">{allowed.create ? t.plan.sessionLimit : t.plan.cantCreate}</p>}

      <div className="mt-8 space-y-4">
        <ErrorText error={error} />
        {(rows?.length ?? 0) >= SEARCH_FROM && (
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t.sessions.search}
            aria-label={t.sessions.search}
            className={`${field} sm:max-w-xs`}
          />
        )}

        {!visible ? (
          <Spinner />
        ) : visible.length === 0 ? (
          <p className="text-muted">{rows?.length ? t.sessions.noMatch : t.sessions.empty}</p>
        ) : (
          <ul className="space-y-3 sm:space-y-0 sm:divide-y sm:divide-line sm:overflow-hidden sm:rounded-xl sm:bg-white sm:ring-1 sm:ring-line sm:ring-inset">
            {visible.map((s) => (
              <li key={s.id}>
                <Link
                  to={`/admin/sessions/${s.id}`}
                  className="flex items-center gap-3.5 rounded-xl bg-white p-3.5 hover:bg-hover sm:gap-5 sm:rounded-none sm:bg-transparent sm:py-5 sm:pr-9 sm:pl-5"
                >
                  {s.first[0] ? (
                    <AdminImage id={s.first[0].id} lazy className="size-15 shrink-0 rounded-lg object-cover" />
                  ) : (
                    <div className="size-15 shrink-0 rounded-lg bg-quiet" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-display truncate text-lg leading-[22px] font-bold sm:text-xl sm:leading-6">
                      {s.name || <span className="text-muted">{t.common.untitled}</span>}
                    </p>
                    <p className="mt-2 truncate text-sm text-muted sm:hidden">{metaPhone(s)}</p>
                    <p className="mt-1.5 hidden truncate text-sm text-muted sm:block">{metaDesktop(s)}</p>
                  </div>
                  <span className="hidden sm:block">
                    <SessionStatus session={s} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

const counts = (s: Row) => {
  const takes = s.takes[0]?.count ?? 0
  return [t.sessions.photos(s.photos[0]?.count ?? 0), ...(takes ? [t.sessions.takes(takes)] : [])]
}

const ended = (s: Row) => !!s.purged_at || daysLeft(s.expires_at) <= 0

/** Desktop row: "28 Des 2026 · 8 foto · 1 flipbook", plus when the files go for an ended session */
function metaDesktop(s: Row) {
  const parts = [formatDate(s.created_at), ...counts(s)]
  if (s.purged_at) parts.push(t.sessions.filesGone)
  else if (ended(s)) parts.push(t.sessions.filesGoneOn(formatDayShort(new Date(new Date(s.expires_at).getTime() + PURGE_GRACE_DAYS * DAY_MS).toISOString())))
  return parts.join(' · ')
}

/** Phone row: "8 foto · 1 flipbook · 9 hari lagi" (no badge column on a narrow screen) */
function metaPhone(s: Row) {
  const d = daysLeft(s.expires_at)
  return [...counts(s), ended(s) ? t.sessions.expired : t.status.daysLeft(d)].join(' · ')
}
