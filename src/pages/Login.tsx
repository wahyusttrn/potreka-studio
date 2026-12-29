import { useState, type FormEvent } from 'react'
import { Navigate, useLocation } from 'react-router'
import { Logo } from '../components/Logo'
import { SetupNotice } from '../components/SetupNotice'
import { field } from '../components/styles'
import { Button, ErrorText, Field } from '../components/ui'
import { useAuth } from '../components/useAuth'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { t } from '../lib/text'

export function Login() {
  const session = useAuth()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  if (!isSupabaseConfigured) return <SetupNotice />
  if (session) return <Navigate to={(location.state as { from?: string } | null)?.from ?? '/admin'} replace />

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    // Supabase answers in English; a wrong email or password is the one staff will actually see
    if (error) setError(error.status === 400 ? t.login.failed : error)
    setBusy(false)
  }

  // Layout from the approved mockup (Login · phone): no card, the form sits on the page, two tilted pages bleed off the
  // bottom-right corner. pb-48 keeps them below the form on short screens.
  return (
    <div className="relative min-h-dvh overflow-hidden pb-48">
      <div className="mx-auto max-w-[390px] px-6 pt-[91px]">
        <Logo size="lg" />
        <h1 className="mt-[52px] font-display text-[34px] leading-10 font-extrabold tracking-[-0.018em]">{t.login.title}</h1>
        <p className="mt-2 text-base leading-6 text-muted">{t.login.lead}</p>
        <form onSubmit={submit} className="mt-6 space-y-2">
          <Field label={t.login.email}>
            <input
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={field}
            />
          </Field>
          <Field label={t.login.password}>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={field}
            />
          </Field>
          <div className="space-y-3 pt-1">
            <ErrorText error={error} />
            <Button type="submit" disabled={busy} className="w-full">
              {busy ? t.login.submitting : t.login.submit}
            </Button>
          </div>
        </form>
        <p className="mt-5 text-sm leading-5 text-muted">{t.login.forgot}</p>
      </div>
      {/* The flipbook motif: two loose pages in the corner (cobalt behind, tomato in front) */}
      <div aria-hidden="true">
        <div className="absolute right-1 -bottom-9 h-[190px] w-[150px] -rotate-12 rounded-xl bg-cobalt-gradient" />
        <div className="absolute -right-[30px] -bottom-[22px] h-[190px] w-[150px] rotate-6 rounded-xl bg-tomato-gradient" />
      </div>
    </div>
  )
}
