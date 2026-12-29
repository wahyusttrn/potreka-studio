import { apiError } from './publicApi'
import { supabase } from './supabase'
import type { FlipbookCover, Photo, PhotoKind, PhotoVariant, Slot, Studio, Take, Template, TemplateKind } from './shared'

export { ApiError, publicApi } from './publicApi'

async function request<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  const headers = new Headers(init.headers)
  if (auth) {
    const { data } = await supabase.auth.getSession()
    if (data.session) headers.set('authorization', `Bearer ${data.session.access_token}`)
  }
  const res = await fetch(path, { ...init, headers })
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw apiError(res.status, body)
  }
  const type = res.headers.get('content-type') ?? ''
  return (type.includes('application/json') ? res.json() : res.blob()) as Promise<T>
}

// ── Admin ─────────────────────────────────────────────────────────────────

export interface UploadPhotoInput {
  sessionId: string
  kind: PhotoKind
  full: Blob
  thumb: Blob
  width: number
  height: number
  templateId?: string
  /** kind 'frame' only */
  takeId?: string
  frameIndex?: number
}

export const adminApi = {
  uploadPhoto(input: UploadPhotoInput) {
    const form = new FormData()
    form.set('kind', input.kind)
    form.set('full', input.full, 'full.jpg')
    form.set('thumb', input.thumb, 'thumb.jpg')
    form.set('width', String(input.width))
    form.set('height', String(input.height))
    if (input.templateId) form.set('template_id', input.templateId)
    if (input.takeId) form.set('take_id', input.takeId)
    if (input.frameIndex !== undefined) form.set('frame_index', String(input.frameIndex))
    return request<Photo>(`/api/admin/sessions/${input.sessionId}/photos`, { method: 'POST', body: form })
  },
  createTake: (sessionId: string, fps: number, sourceName: string) =>
    request<Take>(`/api/admin/sessions/${sessionId}/takes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fps, source_name: sourceName }),
    }),
  deleteTake: (id: string) => request<{ ok: true }>(`/api/admin/takes/${id}`, { method: 'DELETE' }),
  /** Change design/cover. Removes the old video; render + upload a new one afterwards. */
  updateTake: (id: string, patch: { design_template_id?: string | null; cover?: FlipbookCover | null }) =>
    request<Take>(`/api/admin/takes/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  uploadTakeVideo(id: string, video: Blob) {
    const form = new FormData()
    form.set('video', video, 'flipbook.mp4')
    return request<Take>(`/api/admin/takes/${id}/video`, { method: 'POST', body: form })
  },
  takeVideoBlob: (id: string) => request<Blob>(`/api/admin/takes/${id}/video`),
  deletePhoto: (id: string) => request<{ ok: true }>(`/api/admin/photos/${id}`, { method: 'DELETE' }),
  deleteSession: (id: string) => request<{ ok: true }>(`/api/admin/sessions/${id}`, { method: 'DELETE' }),
  createTemplate(input: { name: string; kind: TemplateKind; overlay: Blob; width: number; height: number; slots: Slot[] }) {
    const form = new FormData()
    form.set('name', input.name)
    form.set('kind', input.kind)
    form.set('overlay', input.overlay, 'overlay.png')
    form.set('width', String(input.width))
    form.set('height', String(input.height))
    form.set('slots', JSON.stringify(input.slots))
    return request<Template>('/api/admin/templates', { method: 'POST', body: form })
  },
  deleteTemplate: (id: string) => request<{ ok: true }>(`/api/admin/templates/${id}`, { method: 'DELETE' }),
  purgeNow: () => request<{ purged: number }>('/api/admin/purge', { method: 'POST' }),

  /** The login's own studio (the server takes the studio from the login) */
  updateStudio: (patch: Partial<Pick<Studio, 'name' | 'accent' | 'whatsapp' | 'session_days'>>) =>
    request<Studio>('/api/admin/studio', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    }),
  setStudioLogo(png: Blob | null) {
    if (!png) return request<Studio>('/api/admin/studio/logo', { method: 'DELETE' })
    const form = new FormData()
    form.set('logo', png, 'logo.png')
    return request<Studio>('/api/admin/studio/logo', { method: 'PUT', body: form })
  },

  /** Admin photos need the auth header, so they're fetched as blobs (cached until the login changes). */
  photoBlob(id: string, variant: PhotoVariant): Promise<Blob> {
    const k = `${id}/${variant}`
    let p = blobCache.get(k)
    if (!p) {
      p = request<Blob>(`/api/admin/photos/${k}`)
      p.catch(() => blobCache.delete(k))
      blobCache.set(k, p)
    }
    return p
  },
  /** Object URL for <img>, made once per photo and revoked when the login changes. */
  async photoUrl(id: string, variant: PhotoVariant): Promise<string> {
    const k = `${id}/${variant}`
    const owner = cacheOwner
    const blob = await adminApi.photoBlob(id, variant)
    let url = urlCache.get(k)
    if (!url) {
      url = URL.createObjectURL(blob)
      if (owner === cacheOwner) urlCache.set(k, url) // a logout while loading: don't keep it
    }
    return url
  },
  cachedPhotoUrl: (id: string, variant: PhotoVariant) => urlCache.get(`${id}/${variant}`) ?? null,
}

const blobCache = new Map<string, Promise<Blob>>()
const urlCache = new Map<string, string>()

// A studio PC can be shared, and logins can switch in the same tab: the previous login's photos
// must not stay in memory (or be shown from it) after a logout or a different login.
let cacheOwner: string | null | undefined
supabase.auth.onAuthStateChange((_event, session) => {
  const owner = session?.user.id ?? null
  if (owner === cacheOwner) return
  cacheOwner = owner
  blobCache.clear()
  for (const url of urlCache.values()) URL.revokeObjectURL(url)
  urlCache.clear()
})
