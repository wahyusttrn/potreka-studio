export const DAY_MS = 86_400_000

export function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

export function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function daysLeft(iso: string, now = Date.now()) {
  return Math.ceil((new Date(iso).getTime() - now) / DAY_MS)
}

/**
 * The customer's gallery link (also in the QR code). VITE_PUBLIC_URL fixes the address, so a link made on a
 * preview or old address still points at the live site; without it, the address the admin is open on.
 */
export function publicLink(slug: string) {
  const base = (import.meta.env.VITE_PUBLIC_URL as string | undefined)?.trim().replace(/\/+$/, '') || window.location.origin
  return `${base}/s/${slug}`
}
