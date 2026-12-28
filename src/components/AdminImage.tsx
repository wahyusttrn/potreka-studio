import { useEffect, useState } from 'react'
import { adminApi } from '../lib/api'
import type { PhotoVariant } from '../lib/shared'

/** Object URL for an admin-only photo (fetched with the auth header; cache cleared on logout). */
function useAdminImageUrl(id: string, variant: PhotoVariant) {
  const [url, setUrl] = useState(() => adminApi.cachedPhotoUrl(id, variant))
  useEffect(() => {
    let alive = true
    adminApi
      .photoUrl(id, variant)
      .then((u) => alive && setUrl(u))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [id, variant])
  return url
}

export function AdminImage({
  id,
  variant = 'thumb',
  className = '',
  alt = '',
}: {
  id: string
  variant?: PhotoVariant
  className?: string
  alt?: string
}) {
  const url = useAdminImageUrl(id, variant)
  return url ? (
    <img src={url} alt={alt} className={className} draggable={false} />
  ) : (
    <div className={`animate-pulse bg-stone-200 ${className}`} />
  )
}
