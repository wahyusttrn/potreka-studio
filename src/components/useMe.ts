import { useEffect, useState } from 'react'
import { meApi } from '../lib/api'
import type { Me } from '../lib/shared'

type MeState = { key: string; me: Me | null; error: unknown }

/** Who the signed-in login is (platform admin, studio, temporary password). `reload` after changing it. */
export function useMe(userId: string | undefined) {
  const [state, setState] = useState<MeState | null>(null)
  const [version, setVersion] = useState(0)
  const key = `${userId}|${version}`
  useEffect(() => {
    if (!userId) return
    let alive = true
    meApi.me().then(
      (me) => alive && setState({ key, me, error: null }),
      (error) => alive && setState({ key, me: null, error }),
    )
    return () => {
      alive = false
    }
  }, [userId, key])
  return [state?.key === key ? state : null, () => setVersion((v) => v + 1)] as const
}
