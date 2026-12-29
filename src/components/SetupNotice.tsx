import { t } from '../lib/text'
import { Logo } from './Logo'

export function SetupNotice() {
  return (
    <div className="mx-auto max-w-xl space-y-4 px-4 py-16">
      <Logo />
      <h1 className="font-display text-[40px] leading-[44px] font-extrabold tracking-tight">{t.setup.title}</h1>
      <p className="text-muted">{t.setup.body}</p>
    </div>
  )
}
