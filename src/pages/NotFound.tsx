import { Link } from 'react-router'
import { Mark } from '../components/Logo'
import { link } from '../components/styles'
import { t } from '../lib/text'

export function NotFound() {
  return (
    <div className="grid min-h-dvh place-items-center px-4 text-center">
      <div className="space-y-4">
        <Mark className="mx-auto h-12 w-auto" p />
        <h1 className="font-display text-[40px] leading-[44px] font-extrabold tracking-tight">{t.notFound.title}</h1>
        <Link to="/" className={link}>
          {t.notFound.home}
        </Link>
      </div>
    </div>
  )
}
