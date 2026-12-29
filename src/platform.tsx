import { Navigate } from 'react-router'
import { PlatformLayout } from './components/PlatformLayout'
import { RequireAuth } from './components/RequireAuth'
import { ErrorText, Spinner } from './components/ui'
import { useAuth } from './components/useAuth'
import { useMe } from './components/useMe'

// The platform admin (Potreka staff). Its own lazy chunk: studio logins and customers never download it,
// and the API refuses its routes to anyone not in PLATFORM_ADMIN_EMAILS anyway.
export function PlatformRoot() {
  return (
    <RequireAuth>
      <PlatformGate />
    </RequireAuth>
  )
}

function PlatformGate() {
  const session = useAuth()
  const [state] = useMe(session?.user.id)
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
  if (!state.me.platform) return <Navigate to="/admin" replace />
  return <PlatformLayout />
}
