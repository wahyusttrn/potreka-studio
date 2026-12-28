import { useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router'
import { supabase } from '../lib/supabase'
import { Button, Card, ErrorText, Spinner } from './ui'

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-lg px-3 py-1.5 text-sm font-medium ${isActive ? 'bg-stone-900 text-white' : 'text-stone-600 hover:bg-stone-200/70'}`

export function AdminLayout() {
  // undefined = loading, null = this login has no studio (the database only shows a login its own studio)
  const [studio, setStudio] = useState<{ id: string } | null | undefined>(undefined)
  const [error, setError] = useState<unknown>(null)
  useEffect(() => {
    let alive = true
    supabase
      .from('studios')
      .select('id')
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

  if (studio === null) {
    return (
      <div className="grid min-h-dvh place-items-center px-4">
        <Card className="max-w-sm space-y-3 p-6 text-center">
          <p className="font-display text-xl">No studio for this login</p>
          <p className="text-sm text-stone-600">This login isn't linked to a studio, so there is nothing to show.</p>
          <Button variant="secondary" onClick={() => supabase.auth.signOut()}>
            Log out
          </Button>
        </Card>
      </div>
    )
  }

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-stone-200 bg-stone-50/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-3">
          <span className="font-display mr-3 text-xl">Flipbook</span>
          <NavLink to="/admin" end className={linkClass}>
            Sessions
          </NavLink>
          <NavLink to="/admin/templates" className={linkClass}>
            Frames
          </NavLink>
          <Button variant="ghost" className="ml-auto" onClick={() => supabase.auth.signOut()}>
            Log out
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        {error ? <ErrorText error={error} /> : studio === undefined ? <Spinner /> : <Outlet />}
      </main>
    </div>
  )
}
