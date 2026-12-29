import { NavLink, Outlet } from 'react-router'
import { supabase } from '../lib/supabase'
import { t } from '../lib/text'
import { Logo, Mark } from './Logo'

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `relative flex h-full items-center px-1 text-base transition-colors ${
    isActive
      ? 'font-bold text-cobalt after:absolute after:inset-x-0 after:bottom-0 after:h-1 after:rounded-t after:bg-cobalt'
      : 'font-semibold text-muted hover:text-ink'
  }`

/** Same header as the studio screens, with "Platform" in place of the studio name. Two links fit on a phone. */
export function PlatformLayout() {
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-line bg-white">
        <div className="flex h-14 items-center gap-3 px-5 sm:h-[68px] sm:gap-4 sm:px-9">
          <Mark className="h-6 w-auto shrink-0 sm:hidden" p />
          <span className="hidden shrink-0 sm:block">
            <Logo />
          </span>
          <span className="hidden h-6 w-px shrink-0 bg-line sm:block" aria-hidden="true" />
          <span className="truncate text-base font-bold text-ink sm:font-semibold">{t.platform.label}</span>
          <nav className="ml-auto flex h-full items-stretch gap-5 sm:gap-10">
            <NavLink to="/platform" className={linkClass}>
              {t.platform.studios}
            </NavLink>
            <button type="button" onClick={() => supabase.auth.signOut()} className="px-1 text-base font-semibold text-muted hover:text-ink">
              {t.nav.logout}
            </button>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 pt-7 pb-10 sm:px-6 sm:pt-10">
        <Outlet />
      </main>
    </div>
  )
}
