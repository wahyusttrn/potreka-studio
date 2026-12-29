// The server side of the app, host-agnostic (Web Request → Response).
// Used by the Vercel function (api/index.ts) and by `pnpm dev` (Vite middleware in vite.config.ts).
//  - keeps the files private (photos are only served while a session is not expired);
//    they live in Cloudflare R2 or Supabase Storage, see server/storage.ts
//  - holds the Supabase service-role key (DB) and the storage keys
//  - runs the daily cleanup of expired sessions (Vercel Cron → /api/cron/purge)
//
// Public:  GET  /api/health
//          GET  /api/public/sessions/:slug
//          GET  /api/public/photos/:id/:variant[?download=1]
//          GET  /api/templates/:id/overlay
// Admin routes need a studio login (Bearer <Supabase access token>) and only ever touch that studio's
// items: the router loads the item with the login's own token first (database rules apply), 404 if not theirs.
// Admin:   GET    /api/admin/photos/:id/:variant
//          POST   /api/admin/sessions/:id/photos   (multipart: full, thumb, kind, width, height, template_id?,
//                                                    take_id + frame_index when kind = 'frame')
//          POST   /api/admin/sessions/:id/takes    (JSON: fps, source_name) → take row
//          DELETE /api/admin/takes/:id             (take + all its frames + video)
//          PATCH  /api/admin/takes/:id             (JSON: design_template_id?, cover?) → clears the old video
//          POST   /api/admin/takes/:id/video       (multipart: video = rendered MP4)
//          GET    /api/admin/takes/:id/video
// Public:  GET    /api/public/takes/:id/video[?download=1]   (Range requests supported: iOS needs them)
//          DELETE /api/admin/photos/:id
//          DELETE /api/admin/sessions/:id
//          POST   /api/admin/templates             (multipart: overlay, name, width, height, slots)
//          DELETE /api/admin/templates/:id
//          PATCH  /api/admin/studio                (JSON: name?, accent?, whatsapp?, session_days?) → studio row
//          PUT    /api/admin/studio/logo           (multipart: logo = PNG made in the browser) → studio row
//          DELETE /api/admin/studio/logo           → studio row
// Public:  GET    /api/public/studios/:id/logo
//          POST   /api/admin/purge                 (run the cleanup now; platform admin only)
// Cron:    GET    /api/cron/purge                  (Authorization: Bearer $CRON_SECRET, sent by Vercel Cron)

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  MAX_TAKE_FRAMES,
  MAX_UPLOAD_BYTES,
  isExpired,
  isHexColor,
  normalizeWhatsapp,
  PURGE_GRACE_DAYS,
  SESSION_DAYS_RANGE,
  STORAGE_BUCKET,
  studioLogoUrl,
  storageKeys,
  type FlipbookCover,
  type PhotoKind,
  type PublicSession,
  type PublicStudio,
  type PublicTake,
  type Slot,
  type TemplateKind,
} from '../src/lib/shared.js'
import { createStorage, storageConfigError, type Storage, type StorageEnv } from './storage.js'

/** Server env (process.env on Vercel, .env via Vite's loadEnv in dev). */
export interface ServerEnv extends StorageEnv {
  SUPABASE_URL?: string
  SUPABASE_SERVICE_ROLE_KEY?: string
  /** Publishable key: the API uses it with a login's own token, so the database rules apply */
  VITE_SUPABASE_ANON_KEY?: string
  /** Comma-separated platform admin logins (Potreka staff, no studio). Empty = no platform admin */
  PLATFORM_ADMIN_EMAILS?: string
  /** Days after expiry before files are deleted (default 3) */
  PURGE_GRACE_DAYS?: string
  /** Vercel sends it as `Authorization: Bearer …` on cron requests */
  CRON_SECRET?: string
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'cache-control': 'no-store' } })

function configError(env: ServerEnv): string | null {
  const missing = (['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'VITE_SUPABASE_ANON_KEY'] as const).filter((k) => {
    const v = env[k]
    return !v || v.includes('YOUR-PROJECT') || v.startsWith('your-')
  })
  if (missing.length) return `Missing env: ${missing.join(', ')} (see .env.example)`
  return storageConfigError(env)
}

function db(env: ServerEnv): SupabaseClient {
  return createClient(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

/** Supabase client acting as the signed-in login: the database rules (RLS) decide what it sees. */
function asLogin(env: ServerEnv, token: string): SupabaseClient {
  return createClient(env.SUPABASE_URL!, env.VITE_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  })
}

async function signedIn(req: Request, sb: SupabaseClient) {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  if (!token) throw new HttpError(401, 'Not logged in')
  const { data, error } = await sb.auth.getUser(token)
  if (error || !data.user) throw new HttpError(401, 'Invalid session')
  return { user: data.user, token }
}

/** The studio a login belongs to. The platform admin and stray logins have none. */
async function loginStudio(sb: SupabaseClient, userId: string): Promise<string> {
  const { data, error } = await sb.from('studio_logins').select('studio_id').eq('user_id', userId).maybeSingle()
  if (error) throw error
  if (!data) throw new HttpError(403, 'This login is not linked to a studio')
  return data.studio_id
}

function requirePlatformAdmin(env: ServerEnv, email: string | undefined) {
  const allow = (env.PLATFORM_ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
  if (!email || !allow.includes(email.toLowerCase())) throw new HttpError(403, 'Platform admin only')
}

const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)

type Owned = 'sessions' | 'takes' | 'photos' | 'templates'
const ownedLabel: Record<Owned, string> = { sessions: 'Session', takes: 'Take', photos: 'Photo', templates: 'Template' }

/** 404 (not 403) when the login can't see the item, so another studio's IDs reveal nothing. */
async function checkOwned(asUser: SupabaseClient, table: Owned, id: string) {
  if (!isUuid(id)) throw new HttpError(404, `${ownedLabel[table]} not found`)
  const { data, error } = await asUser.from(table).select('id').eq('id', id).maybeSingle()
  if (error) throw error
  if (!data) throw new HttpError(404, `${ownedLabel[table]} not found`)
}

/** A frame the login may use: its studio's own or a Potreka frame, of the right kind. */
async function checkFrame(asUser: SupabaseClient, id: unknown, kind: TemplateKind) {
  const label = kind === 'flipbook' ? 'design_template_id' : 'template_id'
  if (typeof id !== 'string' || !isUuid(id)) throw new HttpError(400, `Invalid "${label}"`)
  const { data, error } = await asUser.from('templates').select('kind').eq('id', id).maybeSingle()
  if (error) throw error
  if (!data) throw new HttpError(400, `Unknown "${label}"`)
  if (data.kind !== kind) {
    throw new HttpError(400, kind === 'flipbook' ? 'Design must be a flipbook page template' : 'Frame must be a photo frame')
  }
}

// ── Storage (server/storage.ts: Cloudflare R2 or Supabase Storage) ─────────

async function serveObject(store: Storage, key: string, downloadName?: string, range?: string | null) {
  const res = await store.get(key, range)
  if (!res) throw new HttpError(404, 'File not found')
  res.headers.set('cache-control', 'private, max-age=3600')
  res.headers.set('accept-ranges', 'bytes') // iOS won't play a <video> without byte ranges
  if (downloadName) res.headers.set('content-disposition', `attachment; filename="${downloadName}"`)
  return res
}

/** Delete every file of a session (all kinds, plus take videos). */
async function deleteSessionFiles(store: Storage, sessionId: string) {
  await store.remove(await store.list(`sessions/${sessionId}/`))
}

function fileField(form: FormData, name: string, types: string[]): File {
  const v = form.get(name)
  if (!(v instanceof File)) throw new HttpError(400, `Missing file "${name}"`)
  if (!types.includes(v.type)) throw new HttpError(415, `"${name}" must be ${types.join(' or ')}`)
  if (v.size > MAX_UPLOAD_BYTES) throw new HttpError(413, `"${name}" is too large`)
  return v
}

function intField(form: FormData, name: string): number {
  const n = Number(form.get(name))
  if (!Number.isInteger(n) || n <= 0 || n > 20000) throw new HttpError(400, `Invalid "${name}"`)
  return n
}

function safeFilename(s: string) {
  return s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 40) || 'photo'
}

// ── Handlers ──────────────────────────────────────────────────────────────

type StudioLook = { id: string; name: string; logo_key: string | null; accent: string | null; whatsapp: string | null }

const publicStudio = (st: StudioLook): PublicStudio => ({
  name: st.name,
  accent: st.accent,
  whatsapp: st.whatsapp,
  logo: studioLogoUrl(st.id, st.logo_key),
})

async function getPublicSession(sb: SupabaseClient, slug: string): Promise<Response> {
  const { data: s, error } = await sb
    .from('sessions')
    .select('id, name, expires_at, purged_at, studio:studios!inner(id, name, logo_key, accent, whatsapp)')
    .eq('slug', slug)
    .maybeSingle()
  if (error) throw error
  if (!s) throw new HttpError(404, 'Session not found')
  const studio = publicStudio(s.studio as unknown as StudioLook)

  if (isExpired(s)) {
    return json({ status: 'expired', name: s.name, expires_at: s.expires_at, studio } satisfies PublicSession)
  }
  const [{ data: photos, error: pErr }, { data: takes, error: tErr }] = await Promise.all([
    sb
      .from('photos')
      .select('id, kind, width, height, take_id, frame_index')
      .eq('session_id', s.id)
      .order('created_at')
      .order('frame_index', { nullsFirst: true }),
    sb
      .from('takes')
      .select('id, fps, cover, video_key, design:templates(id, width, height, slots)')
      .eq('session_id', s.id)
      .order('created_at'),
  ])
  if (pErr) throw pErr
  if (tErr) throw tErr
  const publicTakes: PublicTake[] = (takes ?? []).map((t) => ({
    id: t.id,
    fps: Number(t.fps),
    cover: t.cover as FlipbookCover | null,
    design: (t.design as unknown as PublicTake['design']) ?? null,
    has_video: !!t.video_key,
  }))
  return json({ status: 'ok', name: s.name, expires_at: s.expires_at, studio, photos, takes: publicTakes } satisfies PublicSession)
}

async function loadPhoto(sb: SupabaseClient, id: string) {
  const { data, error } = await sb
    .from('photos')
    .select('id, kind, storage_key, thumb_key, sessions!inner(name, expires_at, purged_at)')
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new HttpError(404, 'Photo not found')
  const session = data.sessions as unknown as { name: string; expires_at: string; purged_at: string | null }
  return { ...data, session }
}

async function servePhoto(sb: SupabaseClient, store: Storage, id: string, variant: string, url: URL, publicAccess: boolean) {
  const photo = await loadPhoto(sb, id)
  if (publicAccess && isExpired(photo.session)) throw new HttpError(410, 'This session has expired')
  const key = variant === 'thumb' ? photo.thumb_key : photo.storage_key
  const download = url.searchParams.has('download')
    ? `${safeFilename(photo.session.name)}-${photo.kind}-${photo.id.slice(0, 8)}.jpg`
    : undefined
  return serveObject(store, key, download)
}

async function uploadPhoto(req: Request, sb: SupabaseClient, asUser: SupabaseClient, store: Storage, sessionId: string) {
  const { data: s, error } = await sb.from('sessions').select('id, purged_at').eq('id', sessionId).maybeSingle()
  if (error) throw error
  if (!s) throw new HttpError(404, 'Session not found')
  if (s.purged_at) throw new HttpError(410, 'Session files were already deleted')

  const form = await req.formData()
  const kind = form.get('kind') as PhotoKind
  if (kind !== 'raw' && kind !== 'framed' && kind !== 'frame') throw new HttpError(400, 'Invalid "kind"')
  const full = fileField(form, 'full', ['image/jpeg'])
  const thumb = fileField(form, 'thumb', ['image/jpeg'])
  const width = intField(form, 'width')
  const height = intField(form, 'height')
  // Only a framed photo records its frame
  const templateId = kind === 'framed' ? (form.get('template_id') as string | null) || null : null
  if (templateId) await checkFrame(asUser, templateId, 'photo')
  let takeId: string | null = null
  let frameIndex: number | null = null
  if (kind === 'frame') {
    takeId = String(form.get('take_id') ?? '')
    // Check the format here: an invalid uuid would otherwise surface as a 500 from Postgres.
    if (!isUuid(takeId)) {
      throw new HttpError(400, 'Missing or invalid "take_id"')
    }
    frameIndex = Number(form.get('frame_index'))
    if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= MAX_TAKE_FRAMES) {
      throw new HttpError(400, 'Invalid "frame_index"')
    }
    const { data: take, error: tErr } = await sb.from('takes').select('session_id').eq('id', takeId).maybeSingle()
    if (tErr) throw tErr
    if (!take || take.session_id !== sessionId) throw new HttpError(400, 'Invalid "take_id"')
  }

  const id = crypto.randomUUID()
  const storage_key = storageKeys.photo(sessionId, kind, id)
  const thumb_key = storageKeys.thumb(sessionId, kind, id)
  try {
    await Promise.all([
      store.put(storage_key, full, 'image/jpeg'),
      store.put(thumb_key, thumb, 'image/jpeg'),
    ])
  } catch (e) {
    await store.remove([storage_key, thumb_key]).catch(() => {})
    throw e
  }

  const { data: row, error: insErr } = await sb
    .from('photos')
    .insert({
      id,
      session_id: sessionId,
      kind,
      storage_key,
      thumb_key,
      width,
      height,
      template_id: templateId,
      take_id: takeId,
      frame_index: frameIndex,
    })
    .select()
    .single()
  if (insErr) {
    await store.remove([storage_key, thumb_key]).catch(() => {})
    throw insErr
  }
  return json(row, 201)
}

async function createTake(req: Request, sb: SupabaseClient, sessionId: string) {
  const { data: s, error } = await sb.from('sessions').select('id, purged_at').eq('id', sessionId).maybeSingle()
  if (error) throw error
  if (!s) throw new HttpError(404, 'Session not found')
  if (s.purged_at) throw new HttpError(410, 'Session files were already deleted')
  const body = (await req.json().catch(() => null)) as { fps?: unknown; source_name?: unknown } | null
  const fps = Number(body?.fps)
  if (!Number.isFinite(fps) || fps < 1 || fps > 60) throw new HttpError(400, 'fps must be between 1 and 60')
  const source_name = String(body?.source_name ?? '').slice(0, 200)
  const { data, error: insErr } = await sb.from('takes').insert({ session_id: sessionId, fps, source_name }).select().single()
  if (insErr) throw insErr
  return json(data, 201)
}

async function deleteTake(sb: SupabaseClient, store: Storage, id: string) {
  const { data: frames, error } = await sb.from('photos').select('storage_key, thumb_key').eq('take_id', id)
  if (error) throw error
  const { data: take } = await sb.from('takes').select('video_key').eq('id', id).maybeSingle()
  await store.remove([
    ...(frames ?? []).flatMap((f) => [f.storage_key, f.thumb_key]),
    ...(take?.video_key ? [take.video_key] : []),
  ])
  const { data: gone, error: delErr } = await sb.from('takes').delete().eq('id', id).select('id') // frames cascade
  if (delErr) throw delErr
  if (!gone?.length) throw new HttpError(404, 'Take not found')
  return json({ ok: true })
}

async function loadTake(sb: SupabaseClient, id: string) {
  const { data, error } = await sb
    .from('takes')
    .select('id, session_id, video_key, sessions!inner(name, expires_at, purged_at)')
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new HttpError(404, 'Take not found')
  const session = data.sessions as unknown as { name: string; expires_at: string; purged_at: string | null }
  return { ...data, session }
}

function parseCover(raw: unknown): FlipbookCover | null {
  if (raw === null) return null
  const c = (raw ?? {}) as Record<string, unknown>
  return {
    enabled: c.enabled === true,
    title: String(c.title ?? '').slice(0, 80),
    subtitle: String(c.subtitle ?? '').slice(0, 80),
  }
}

/** Change a take's design/cover. The old video no longer matches, so it's removed; the studio PC re-renders it. */
async function updateTake(req: Request, sb: SupabaseClient, asUser: SupabaseClient, store: Storage, id: string) {
  const take = await loadTake(sb, id)
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) throw new HttpError(400, 'JSON body required')
  const patch: Record<string, unknown> = {}
  if ('design_template_id' in body) {
    const tid = body.design_template_id
    if (tid !== null) await checkFrame(asUser, tid, 'flipbook')
    patch.design_template_id = tid
  }
  if ('cover' in body) patch.cover = parseCover(body.cover)
  if (!Object.keys(patch).length) throw new HttpError(400, 'Nothing to update')
  if (take.video_key) {
    await store.remove([take.video_key])
    patch.video_key = null
  }
  const { data, error } = await sb.from('takes').update(patch).eq('id', id).select().single()
  if (error) throw error
  return json(data)
}

async function uploadTakeVideo(req: Request, sb: SupabaseClient, store: Storage, id: string) {
  const take = await loadTake(sb, id)
  if (take.session.purged_at) throw new HttpError(410, 'Session files were already deleted')
  const video = fileField(await req.formData(), 'video', ['video/mp4'])
  const key = storageKeys.takeVideo(take.session_id, id)
  await store.put(key, video, 'video/mp4')
  const { data, error } = await sb.from('takes').update({ video_key: key }).eq('id', id).select().single()
  if (error) throw error
  return json(data)
}

async function serveTakeVideo(req: Request, sb: SupabaseClient, store: Storage, id: string, url: URL, publicAccess: boolean) {
  const take = await loadTake(sb, id)
  if (publicAccess && isExpired(take.session)) throw new HttpError(410, 'This session has expired')
  if (!take.video_key) throw new HttpError(404, 'Video not rendered yet')
  const download = url.searchParams.has('download') ? `${safeFilename(take.session.name)}-flipbook.mp4` : undefined
  return serveObject(store, take.video_key, download, req.headers.get('range'))
}

async function deletePhoto(sb: SupabaseClient, store: Storage, id: string) {
  const { data, error } = await sb.from('photos').select('storage_key, thumb_key').eq('id', id).maybeSingle()
  if (error) throw error
  if (!data) throw new HttpError(404, 'Photo not found')
  await store.remove([data.storage_key, data.thumb_key])
  const { error: delErr } = await sb.from('photos').delete().eq('id', id)
  if (delErr) throw delErr
  return json({ ok: true })
}

async function deleteSession(sb: SupabaseClient, store: Storage, id: string) {
  await deleteSessionFiles(store, id)
  const { error } = await sb.from('sessions').delete().eq('id', id) // photos cascade
  if (error) throw error
  return json({ ok: true })
}

function parseSlots(raw: unknown, width: number, height: number): Slot[] {
  let slots: unknown
  try {
    slots = JSON.parse(String(raw))
  } catch {
    throw new HttpError(400, 'Invalid "slots" JSON')
  }
  if (!Array.isArray(slots) || slots.length === 0 || slots.length > 20) {
    throw new HttpError(400, 'A template needs 1–20 slots')
  }
  return slots.map((s, i) => {
    const { x, y, w, h } = (s ?? {}) as Record<string, unknown>
    const nums = [x, y, w, h].map(Number)
    if (nums.some((n) => !Number.isFinite(n)) || nums[2] <= 0 || nums[3] <= 0 || nums[0] + nums[2] > width + 2 || nums[1] + nums[3] > height + 2) {
      throw new HttpError(400, `Slot ${i + 1} is outside the template`)
    }
    const [sx, sy, sw, sh] = nums.map(Math.round)
    return { x: sx, y: sy, w: sw, h: sh }
  })
}

async function createTemplate(req: Request, sb: SupabaseClient, store: Storage, studioId: string) {
  const form = await req.formData()
  const overlay = fileField(form, 'overlay', ['image/png'])
  const name = String(form.get('name') ?? '').trim()
  if (!name) throw new HttpError(400, 'Template name is required')
  const width = intField(form, 'width')
  const height = intField(form, 'height')
  const slots = parseSlots(form.get('slots'), width, height)
  const kind: TemplateKind = form.get('kind') === 'flipbook' ? 'flipbook' : 'photo'
  if (kind === 'flipbook' && slots.length !== 1) {
    throw new HttpError(400, 'A flipbook page design needs exactly one photo area')
  }

  const id = crypto.randomUUID()
  const overlay_key = storageKeys.template(id)
  await store.put(overlay_key, overlay, 'image/png')
  const { data, error } = await sb
    .from('templates')
    .insert({ id, studio_id: studioId, kind, name, width, height, overlay_key, slots })
    .select()
    .single()
  if (error) {
    await store.remove([overlay_key]).catch(() => {})
    throw error
  }
  return json(data, 201)
}

async function deleteTemplate(sb: SupabaseClient, store: Storage, id: string) {
  const { data, error } = await sb.from('templates').select('overlay_key, studio_id').eq('id', id).maybeSingle()
  if (error) throw error
  if (!data) throw new HttpError(404, 'Template not found')
  // The router already checked the login can see it, so it's either theirs or a Potreka frame
  if (!data.studio_id) throw new HttpError(403, "Potreka frames can't be deleted")
  await store.remove([data.overlay_key])
  const { error: delErr } = await sb.from('templates').delete().eq('id', id)
  if (delErr) throw delErr
  return json({ ok: true })
}

async function serveOverlay(sb: SupabaseClient, store: Storage, id: string) {
  const { data, error } = await sb.from('templates').select('overlay_key').eq('id', id).maybeSingle()
  if (error) throw error
  if (!data) throw new HttpError(404, 'Template not found')
  return serveObject(store, data.overlay_key)
}

// ── Studio settings (always the login's own studio: the id comes from the login, never from the request) ──

const STUDIO_COLUMNS = 'id, name, logo_key, accent, whatsapp, session_days, created_at'

async function updateStudio(req: Request, sb: SupabaseClient, studioId: string) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== 'object') throw new HttpError(400, 'JSON body required')
  const patch: Record<string, unknown> = {}
  if ('name' in body) {
    const name = String(body.name ?? '').trim()
    if (!name || name.length > 60) throw new HttpError(400, 'Studio name must be 1–60 characters')
    patch.name = name
  }
  if ('accent' in body) {
    if (body.accent !== null && !(typeof body.accent === 'string' && isHexColor(body.accent))) {
      throw new HttpError(400, 'Colour must be #rrggbb')
    }
    patch.accent = typeof body.accent === 'string' ? body.accent.toLowerCase() : null
  }
  if ('whatsapp' in body) {
    const wa = normalizeWhatsapp(String(body.whatsapp ?? ''))
    if (wa === undefined) throw new HttpError(400, 'Invalid WhatsApp number')
    patch.whatsapp = wa
  }
  if ('session_days' in body) {
    const days = Number(body.session_days)
    if (!Number.isInteger(days) || days < SESSION_DAYS_RANGE.min || days > SESSION_DAYS_RANGE.max) {
      throw new HttpError(400, `Link days must be ${SESSION_DAYS_RANGE.min}–${SESSION_DAYS_RANGE.max}`)
    }
    patch.session_days = days
  }
  if (!Object.keys(patch).length) throw new HttpError(400, 'Nothing to update')
  const { data, error } = await sb.from('studios').update(patch).eq('id', studioId).select(STUDIO_COLUMNS).single()
  if (error) throw error
  return json(data)
}

/** New logo under a new name, then the old file goes (a failed upload leaves the old logo in place). */
async function setStudioLogo(sb: SupabaseClient, store: Storage, studioId: string, file: File | null) {
  const { data: old, error } = await sb.from('studios').select('logo_key').eq('id', studioId).single()
  if (error) throw error
  let logo_key: string | null = null
  if (file) {
    logo_key = storageKeys.studioLogo(studioId, crypto.randomUUID().slice(0, 8))
    await store.put(logo_key, file, 'image/png')
  }
  const { data, error: upErr } = await sb.from('studios').update({ logo_key }).eq('id', studioId).select(STUDIO_COLUMNS).single()
  if (upErr) {
    if (logo_key) await store.remove([logo_key]).catch(() => {})
    throw upErr
  }
  if (old.logo_key) await store.remove([old.logo_key]).catch(() => {})
  return json(data)
}

async function serveStudioLogo(sb: SupabaseClient, store: Storage, studioId: string) {
  const { data, error } = await sb.from('studios').select('logo_key').eq('id', studioId).maybeSingle()
  if (error) throw error
  if (!data?.logo_key) throw new HttpError(404, 'No logo')
  return serveObject(store, data.logo_key)
}

/** Delete stored files of sessions that expired more than PURGE_GRACE_DAYS ago. */
export async function purgeExpired(env: ServerEnv) {
  const sb = db(env)
  const store = createStorage(env, sb, STORAGE_BUCKET)
  const graceDays = Number(env.PURGE_GRACE_DAYS) || PURGE_GRACE_DAYS
  const cutoff = new Date(Date.now() - graceDays * 86_400_000).toISOString()
  const { data: sessions, error } = await sb
    .from('sessions')
    .select('id')
    .is('purged_at', null)
    .lt('expires_at', cutoff)
    .limit(50)
  if (error) throw error

  for (const s of sessions ?? []) {
    await deleteSessionFiles(store, s.id)
    await sb.from('photos').delete().eq('session_id', s.id)
    await sb.from('takes').delete().eq('session_id', s.id)
    await sb.from('sessions').update({ purged_at: new Date().toISOString() }).eq('id', s.id)
  }
  console.log(`purge: ${sessions?.length ?? 0} session(s) cleaned`)
  return sessions?.length ?? 0
}

// ── Router ────────────────────────────────────────────────────────────────

const UUID = '([0-9a-f-]{36})'

/** public = anyone; studio = a studio login, scoped to its studio; platform = PLATFORM_ADMIN_EMAILS */
type Access = 'public' | 'studio' | 'platform'
interface Ctx {
  req: Request
  env: ServerEnv
  /** Service role: ignores the database rules. Only used after the router's checks */
  sb: SupabaseClient
  /** The signed-in login's own client (studio routes); same as sb on public/platform routes */
  asUser: SupabaseClient
  /** The login's studio (studio routes); '' elsewhere */
  studioId: string
  store: Storage
  url: URL
  p: string[]
}
// [method, path, access, handler, owns]: with `owns`, the router checks the login can see that item
// (p[0]) before the handler runs, so a handler can't forget it.
const routes: [method: string, pattern: RegExp, access: Access, handler: (ctx: Ctx) => Promise<Response>, owns?: Owned][] = [
  ['GET', /^\/api\/public\/sessions\/([\w-]{4,64})$/, 'public', ({ sb, p }) => getPublicSession(sb, p[0])],
  ['GET', new RegExp(`^/api/public/photos/${UUID}/(full|thumb)$`), 'public', ({ sb, p, url, store }) => servePhoto(sb, store, p[0], p[1], url, true)],
  ['GET', new RegExp(`^/api/templates/${UUID}/overlay$`), 'public', ({ sb, p, store }) => serveOverlay(sb, store, p[0])],
  ['GET', new RegExp(`^/api/public/takes/${UUID}/video$`), 'public', ({ req, sb, p, url, store }) => serveTakeVideo(req, sb, store, p[0], url, true)],
  ['GET', new RegExp(`^/api/admin/photos/${UUID}/(full|thumb)$`), 'studio', ({ sb, p, url, store }) => servePhoto(sb, store, p[0], p[1], url, false), 'photos'],
  ['POST', new RegExp(`^/api/admin/sessions/${UUID}/photos$`), 'studio', ({ req, sb, asUser, p, store }) => uploadPhoto(req, sb, asUser, store, p[0]), 'sessions'],
  ['POST', new RegExp(`^/api/admin/sessions/${UUID}/takes$`), 'studio', ({ req, sb, p }) => createTake(req, sb, p[0]), 'sessions'],
  ['DELETE', new RegExp(`^/api/admin/takes/${UUID}$`), 'studio', ({ sb, p, store }) => deleteTake(sb, store, p[0]), 'takes'],
  ['PATCH', new RegExp(`^/api/admin/takes/${UUID}$`), 'studio', ({ req, sb, asUser, p, store }) => updateTake(req, sb, asUser, store, p[0]), 'takes'],
  ['POST', new RegExp(`^/api/admin/takes/${UUID}/video$`), 'studio', ({ req, sb, p, store }) => uploadTakeVideo(req, sb, store, p[0]), 'takes'],
  ['GET', new RegExp(`^/api/admin/takes/${UUID}/video$`), 'studio', ({ req, sb, p, url, store }) => serveTakeVideo(req, sb, store, p[0], url, false), 'takes'],
  ['DELETE', new RegExp(`^/api/admin/photos/${UUID}$`), 'studio', ({ sb, p, store }) => deletePhoto(sb, store, p[0]), 'photos'],
  ['DELETE', new RegExp(`^/api/admin/sessions/${UUID}$`), 'studio', ({ sb, p, store }) => deleteSession(sb, store, p[0]), 'sessions'],
  ['POST', /^\/api\/admin\/templates$/, 'studio', ({ req, sb, store, studioId }) => createTemplate(req, sb, store, studioId)],
  ['DELETE', new RegExp(`^/api/admin/templates/${UUID}$`), 'studio', ({ sb, p, store }) => deleteTemplate(sb, store, p[0]), 'templates'],
  ['GET', new RegExp(`^/api/public/studios/${UUID}/logo$`), 'public', ({ sb, p, store }) => serveStudioLogo(sb, store, p[0])],
  // Studio settings: no id in the path, the handler only ever gets the login's own studio
  ['PATCH', /^\/api\/admin\/studio$/, 'studio', ({ req, sb, studioId }) => updateStudio(req, sb, studioId)],
  ['PUT', /^\/api\/admin\/studio\/logo$/, 'studio', async ({ req, sb, store, studioId }) =>
    setStudioLogo(sb, store, studioId, fileField(await req.formData(), 'logo', ['image/png']))],
  ['DELETE', /^\/api\/admin\/studio\/logo$/, 'studio', ({ sb, store, studioId }) => setStudioLogo(sb, store, studioId, null)],
  // Cleans every studio, so not something a studio may trigger
  ['POST', /^\/api\/admin\/purge$/, 'platform', async ({ env }) => json({ purged: await purgeExpired(env) })],
]

/**
 * Handle one /api request. `url` defaults to the request URL; the Vercel entry passes the
 * original path explicitly because its rewrite moves the path into a query parameter.
 */
export async function handleApi(req: Request, env: ServerEnv, url = new URL(req.url)): Promise<Response> {
  try {
    if (url.pathname === '/api/health') {
      const err = configError(env)
      return json({ ok: !err, storage: env.STORAGE_PROVIDER || 'supabase', error: err ?? undefined }, err ? 503 : 200)
    }
    if (url.pathname === '/api/cron/purge' && req.method === 'GET') {
      if (!env.CRON_SECRET || req.headers.get('authorization') !== `Bearer ${env.CRON_SECRET}`) {
        throw new HttpError(401, 'Unauthorized')
      }
      return json({ purged: await purgeExpired(env) })
    }
    for (const [method, pattern, access, handler, owns] of routes) {
      const m = url.pathname.match(pattern)
      if (!m || req.method !== method) continue
      const err = configError(env)
      if (err) throw new HttpError(503, err)
      const sb = db(env)
      const p = m.slice(1)
      let asUser = sb
      let studioId = ''
      if (access !== 'public') {
        const { user, token } = await signedIn(req, sb)
        if (access === 'platform') requirePlatformAdmin(env, user.email)
        else {
          studioId = await loginStudio(sb, user.id)
          asUser = asLogin(env, token)
          if (owns) await checkOwned(asUser, owns, p[0])
        }
      }
      return await handler({ req, env, sb, asUser, studioId, store: createStorage(env, sb, STORAGE_BUCKET), url, p })
    }
    throw new HttpError(404, 'Not found')
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status)
    console.error(e)
    const message = e && typeof e === 'object' && 'message' in e ? String(e.message) : 'Internal error'
    return json({ error: message }, 500)
  }
}
