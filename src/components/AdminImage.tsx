import { useEffect, useRef, useState } from 'react'
import { adminApi } from '../lib/api'
import type { PhotoVariant } from '../lib/shared'

/** Object URL for an admin-only photo (fetched with the auth header; cache cleared on logout). */
function useAdminImageUrl(id: string, variant: PhotoVariant, enabled: boolean) {
  const [url, setUrl] = useState(() => adminApi.cachedPhotoUrl(id, variant))
  useEffect(() => {
    if (!enabled) return
    let alive = true
    adminApi
      .photoUrl(id, variant)
      .then((u) => alive && setUrl(u))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [id, variant, enabled])
  return url
}

/** `lazy`: only fetch once the image is near the screen (long lists, where most rows are never seen). */
export function AdminImage({
  id,
  variant = 'thumb',
  className = '',
  alt = '',
  lazy = false,
}: {
  id: string
  variant?: PhotoVariant
  className?: string
  alt?: string
  lazy?: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(!lazy)
  useEffect(() => {
    const el = box.current
    if (near || !el) return
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), {
      rootMargin: '300px',
    })
    io.observe(el)
    return () => io.disconnect()
  }, [near])
  const url = useAdminImageUrl(id, variant, near)
  return url ? (
    <img src={url} alt={alt} className={className} draggable={false} />
  ) : (
    <div ref={box} className={`animate-pulse bg-quiet ${className}`} />
  )
}
