import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { t } from '../lib/text'
import { label as labelClass } from './styles'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
type Size = 'md' | 'sm'

const variants: Record<Variant, string> = {
  primary: 'bg-cobalt-gradient text-white hover:bg-cobalt-gradient-dark',
  secondary: 'bg-white text-ink ring-1 ring-field ring-inset hover:bg-hover',
  ghost: 'text-cobalt hover:bg-cobalt-tint',
  danger: 'text-danger hover:bg-danger-tint',
}

const sizes: Record<Size, string> = {
  md: 'min-h-12 px-6 py-3 text-base',
  sm: 'min-h-10 px-4 py-2 text-sm',
}

/** Pill button. Primary = the one main action on a screen. */
export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-2 rounded-full font-bold whitespace-nowrap transition-colors outline-cobalt focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    />
  )
}

export function Spinner({ className = 'size-6' }: { className?: string }) {
  return (
    <svg className={`animate-spin text-muted ${className}`} viewBox="0 0 24 24" fill="none" aria-label={t.common.loading}>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-xl bg-white p-5 ring-1 ring-line ring-inset sm:p-6 ${className}`}>{children}</section>
}

/** Label above a field, with an optional hint under it */
export function Field({ label, hint, children, className = '' }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={`flex min-w-0 flex-col gap-2 ${className}`}>
      <span className={labelClass}>{label}</span>
      {children}
      {hint && <span className="text-[13px] leading-[18px] text-muted">{hint}</span>}
    </label>
  )
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null
  const msg = error instanceof Error ? error.message : String(error)
  return <p className="rounded-xl bg-danger-tint px-4 py-3 text-sm text-danger">{msg}</p>
}

const badgeTones = {
  active: 'bg-cobalt-tint text-cobalt',
  soon: 'bg-warn-tint text-warn',
  expired: 'bg-quiet text-muted',
}

export function Badge({ tone, children }: { tone: keyof typeof badgeTones; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-xl px-3 py-1 text-[13px] leading-[18px] font-semibold whitespace-nowrap ${badgeTones[tone]}`}>
      {children}
    </span>
  )
}
