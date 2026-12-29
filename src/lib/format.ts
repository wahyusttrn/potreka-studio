export const DAY_MS = 86_400_000

// Dates are written the Indonesian way ("7 Jan 2027", "10 Des, 19.53"), whatever the device language.
const LOCALE = 'id-ID'

export function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' })
}

/** "7 Januari": for sentences addressed to customers */
export function formatDayMonth(iso: string) {
  return new Date(iso).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long' })
}

/** "25 Des": short, for list rows */
export function formatDayShort(iso: string) {
  return new Date(iso).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' })
}

export function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString(LOCALE, {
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
  return appLink(`/s/${slug}`)
}

/** An address in the app on the same base as gallery links (e.g. the login page in a message to a studio) */
export function appLink(path: string) {
  const base = (import.meta.env.VITE_PUBLIC_URL as string | undefined)?.trim().replace(/\/+$/, '') || window.location.origin
  return `${base}${path}`
}

/** "Rp200.000" */
export function formatRupiah(n: number) {
  return `Rp${n.toLocaleString('id-ID')}`
}
