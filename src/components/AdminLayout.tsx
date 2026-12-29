import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { adminApi } from '../lib/api'
import type { PlanSummary } from '../lib/plans'
import type { Studio } from '../lib/shared'
import { supabase } from '../lib/supabase'
import { t } from '../lib/text'
import { Logo, Mark } from './Logo'
import { PlanBanner } from './PlanBanner'
import { Button, Card, ErrorText, Spinner } from './ui'
import type { StudioContext } from './useStudio'

const NAV = [
  { to: '/admin', end: true, label: t.nav.sessions },
  { to: '/admin/templates', end: false, label: t.nav.frames },
  { to: '/admin/studio', end: false, label: t.nav.studio },
  { to: '/admin/paket', end: false, label: t.nav.plan },
]

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `relative flex h-full items-center px-1 text-base transition-colors ${
    isActive
      ? 'font-bold text-cobalt after:absolute after:inset-x-0 after:bottom-0 after:h-1 after:rounded-t after:bg-cobalt'
      : 'font-semibold text-muted hover:text-ink'
  }`

const menuLinkClass = ({ isActive }: { isActive: boolean }) =>
  `block rounded-xl px-4 py-3 text-base font-semibold ${isActive ? 'bg-cobalt-tint text-cobalt' : 'text-ink hover:bg-hover'}`

export function AdminLayout() {
  // undefined = loading, null = this login has no studio (the database only shows a login its own studio)
  const [studio, setStudio] = useState<Studio | null | undefined>(undefined)
  const [plan, setPlan] = useState<PlanSummary | null>(null)
  const [planVersion, setPlanVersion] = useState(0)
  const [error, setError] = useState<unknown>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const { pathname } = useLocation()
  // Close the phone menu after navigating
  const [menuPath, setMenuPath] = useState(pathname)
  if (menuPath !== pathname) {
    setMenuPath(pathname)
    setMenuOpen(false)
  }

  useEffect(() => {
    let alive = true
    supabase
      .from('studios')
      .select('*')
      .maybeSingle()
      .then(({ data, error }) => {
        if (!alive) return
        if (error) setError(error)
        else setStudio(data)
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    let alive = true
    adminApi.plan().then(
      (p) => alive && setPlan(p),
      (e) => alive && setError(e),
    )
    return () => {
      alive = false
    }
  }, [planVersion])

  const logout = () => supabase.auth.signOut()
  // A session's own page belongs under "Sesi" (its route isn't nested under /admin's index)
  const inSessions = (to: string) => to === '/admin' && pathname.startsWith('/admin/sessions/')

  if (studio === null) {
    return (
      <div className="grid min-h-dvh place-items-center px-4">
        <Card className="max-w-sm space-y-4 text-center">
          <Logo className="justify-center" />
          <h1 className="font-display text-2xl font-extrabold">{t.noStudio.title}</h1>
          <p className="text-muted">{t.noStudio.body}</p>
          <Button variant="secondary" onClick={logout}>
            {t.nav.logout}
          </Button>
        </Card>
      </div>
    )
  }

  const context: StudioContext | null =
    studio && plan ? { studio, setStudio, plan, reloadPlan: () => setPlanVersion((v) => v + 1) } : null

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-line bg-white">
        {/* Full width, like the approved mockup: logo at the left edge, links at the right */}
        <div className="flex h-14 items-center gap-3 px-5 sm:h-[68px] sm:gap-4 sm:px-9">
          {/* Phones show the mark alone, so it carries the "p" (brand rule) */}
          <Mark className="h-6 w-auto shrink-0 sm:hidden" p />
          <span className="hidden shrink-0 sm:block">
            <Logo />
          </span>
          {studio && (
            <span className="flex min-w-0 items-center gap-4">
              <span className="hidden h-6 w-px shrink-0 bg-line sm:block" aria-hidden="true" />
              <span className="truncate text-base font-bold text-ink sm:font-semibold">{studio.name}</span>
            </span>
          )}
          <nav className="ml-auto hidden h-full items-stretch gap-10 sm:flex">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => linkClass({ isActive: isActive || inSessions(n.to) })}>
                {n.label}
              </NavLink>
            ))}
            <button type="button" onClick={logout} className="px-1 text-base font-semibold text-muted hover:text-ink">
              {t.nav.logout}
            </button>
          </nav>
          {/* Phones: the links move into one menu so the header fits at 390 px */}
          <Button
            variant="secondary"
            size="sm"
            className="ml-auto shrink-0 sm:hidden"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
          >
            {t.nav.menu}
          </Button>
        </div>
        {menuOpen && (
          <nav className="space-y-1 border-t border-line px-4 py-3 sm:hidden">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => menuLinkClass({ isActive: isActive || inSessions(n.to) })}>
                {n.label}
              </NavLink>
            ))}
            <button type="button" onClick={logout} className="block w-full rounded-xl px-4 py-3 text-left text-base font-semibold text-ink hover:bg-hover">
              {t.nav.logout}
            </button>
          </nav>
        )}
      </header>
      {context && <PlanBanner studio={studio!.name} plan={plan!} />}
      <main className="mx-auto max-w-6xl px-5 pt-7 pb-10 sm:px-6 sm:pt-10">
        {error ? <ErrorText error={error} /> : context ? <Outlet context={context} /> : <Spinner />}
      </main>
    </div>
  )
}
