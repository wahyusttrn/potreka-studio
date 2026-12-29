// Public (no-login) API used by the customer gallery. Kept free of Supabase
// imports so the gallery bundle stays small on phones.
import type { PhotoVariant, PublicSession } from './shared'
import { t } from './text'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/**
 * The error to show for a failed API call: Indonesian for the statuses staff and customers can actually
 * run into, else the server's own message (400s are about invalid input the screens already prevent).
 */
export function apiError(status: number, body: { error?: string } | null) {
  return new ApiError(status, t.common.status[status] ?? body?.error ?? t.common.requestFailed(status))
}

export const publicApi = {
  async session(slug: string): Promise<PublicSession> {
    const res = await fetch(`/api/public/sessions/${encodeURIComponent(slug)}`)
    const body = await res.json().catch(() => null)
    if (!res.ok) throw apiError(res.status, body)
    return body
  },
  photoUrl: (id: string, variant: PhotoVariant, download = false) =>
    `/api/public/photos/${id}/${variant}${download ? '?download=1' : ''}`,
  overlayUrl: (templateId: string) => `/api/templates/${templateId}/overlay`,
  takeVideoUrl: (takeId: string, download = false) => `/api/public/takes/${takeId}/video${download ? '?download=1' : ''}`,
}
