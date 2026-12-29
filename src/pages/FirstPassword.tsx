import { useState, type FormEvent } from 'react'
import { Logo } from '../components/Logo'
import { field } from '../components/styles'
import { Button, ErrorText, Field } from '../components/ui'
import { meApi } from '../lib/api'
import { PASSWORD_MIN } from '../lib/shared'
import { supabase } from '../lib/supabase'
import { t } from '../lib/text'

/**
 * First sign-in with a temporary password from the platform admin (or after a reset): the studio picks its
 * own before anything else. The API refuses studio routes until then, so this isn't only a screen rule.
 */
export function FirstPassword({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (password.length < PASSWORD_MIN) return setError(t.studio.passwordShort)
    if (password !== repeat) return setError(t.firstPassword.mismatch)
    setBusy(true)
    try {
      await meApi.changePassword(password)
      onDone()
    } catch (err) {
      setError(err)
      setBusy(false)
    }
  }

  // Same look as the login page: it's the second half of signing in
  return (
    <div className="relative min-h-dvh overflow-hidden pb-48">
      <div className="mx-auto max-w-[390px] px-6 pt-[91px]">
        <Logo size="lg" />
        <h1 className="mt-[52px] font-display text-[34px] leading-10 font-extrabold tracking-[-0.018em]">{t.firstPassword.title}</h1>
        <p className="mt-2 text-base leading-6 text-muted">{t.firstPassword.lead}</p>
        <form onSubmit={submit} className="mt-6 space-y-2">
          <Field label={t.firstPassword.password} hint={t.studio.passwordHint}>
            <input
              type="password"
              required
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={field}
            />
          </Field>
          <Field label={t.firstPassword.repeat}>
            <input
              type="password"
              required
              autoComplete="new-password"
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
              className={field}
            />
          </Field>
          <div className="space-y-3 pt-1">
            <ErrorText error={error} />
            <Button type="submit" disabled={busy} className="w-full">
              {busy ? t.common.saving : t.firstPassword.submit}
            </Button>
          </div>
        </form>
        <button type="button" onClick={() => supabase.auth.signOut()} className="mt-5 text-sm leading-5 font-semibold text-muted hover:text-ink">
          {t.firstPassword.logout}
        </button>
      </div>
      <div aria-hidden="true">
        <div className="absolute right-1 -bottom-9 h-[190px] w-[150px] -rotate-12 rounded-xl bg-cobalt-gradient" />
        <div className="absolute -right-[30px] -bottom-[22px] h-[190px] w-[150px] rotate-6 rounded-xl bg-tomato-gradient" />
      </div>
    </div>
  )
}
