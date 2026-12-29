import { daysLeft } from '../lib/format'
import type { Session } from '../lib/shared'
import { t } from '../lib/text'
import { Badge } from './ui'

export function SessionStatus({ session }: { session: Pick<Session, 'expires_at' | 'purged_at'> }) {
  if (session.purged_at) return <Badge tone="expired">{t.status.filesDeleted}</Badge>
  const d = daysLeft(session.expires_at)
  if (d <= 0) return <Badge tone="expired">{t.status.expired}</Badge>
  if (d <= 2) return <Badge tone="soon">{d === 1 ? t.status.lastDay : t.status.daysLeft(d)}</Badge>
  return <Badge tone="active">{t.status.daysLeft(d)}</Badge>
}
