import type { AccountStatus } from '../lib/plans'

/** Badge colour per account status (studio Plan page and platform pages) */
export const statusTone: Record<AccountStatus, 'active' | 'soon' | 'expired'> = {
  trial: 'soon',
  active: 'active',
  due: 'soon',
  view_only: 'expired',
  paused: 'expired',
  suspended: 'expired',
  closed: 'expired',
}
