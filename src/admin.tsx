import { Navigate } from 'react-router'
import { AdminLayout } from './components/AdminLayout'
import { RequireAuth } from './components/RequireAuth'
import { Logo } from './components/Logo'
import { Button, Card, ErrorText, Spinner } from './components/ui'
import { useAuth } from './components/useAuth'
import { useMe } from './components/useMe'
import { FirstPassword } from './pages/FirstPassword'
import { supabase } from './lib/supabase'
import { t } from './lib/text'

export function AdminRoot() {
  return (
    <RequireAuth>
      <AdminGate />
    </RequireAuth>
  )
}

/** Platform admin → /platform; a temporary password → choose your own first; else the studio screens. */
function AdminGate() {
  const session = useAuth()
  const [state, reload] = useMe(session?.user.id)
  if (!state) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <Spinner />
      </div>
    )
  }
  if (!state.me) {
    return (
      <div className="grid min-h-dvh place-items-center px-6">
        <ErrorText error={state.error} />
      </div>
    )
  }
  if (state.me.platform) return <Navigate to="/platform" replace />
  if (state.me.blocked) return <Blocked kind={state.me.blocked} />
  if (state.me.must_change_password) return <FirstPassword onDone={reload} />
  return <AdminLayout />
}

/** A closed or suspended studio: the API refuses its routes, so say why instead of showing errors */
function Blocked({ kind }: { kind: 'closed' | 'suspended' }) {
  return (
    <div className="grid min-h-dvh place-items-center px-4">
      <Card className="max-w-sm space-y-4 text-center">
        <Logo className="justify-center" />
        <h1 className="font-display text-2xl font-extrabold">{kind === 'closed' ? t.blocked.closed : t.blocked.suspended}</h1>
        <p className="text-muted">{kind === 'closed' ? t.blocked.closedBody : t.blocked.suspendedBody}</p>
        <Button variant="secondary" onClick={() => supabase.auth.signOut()}>
          {t.nav.logout}
        </Button>
      </Card>
    </div>
  )
}
