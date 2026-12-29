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
// Admin:   POST   /api/admin/sessions              (JSON: name) → session; link days capped by the plan
//          PATCH  /api/admin/sessions/:id          (JSON: name?, extend?: true = +30 days) → session
//          GET    /api/admin/plan                  → PlanSummary (plan, status, limits, usage; no prices)
//          GET    /api/admin/photos/:id/:variant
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
// Any login:
//          GET    /api/me                          → Me (platform admin? studio? must choose a password?)
//          POST   /api/me/password                 (JSON: password) own password; signs out every device
// Platform admin (PLATFORM_ADMIN_EMAILS):
//          GET    /api/platform/studios            → PlatformStudio[] (login, usage)
//          POST   /api/platform/studios            (JSON: name, email, password = temporary) → PlatformStudio
//          GET    /api/platform/studios/:id        → PlatformStudio
//          PATCH  /api/platform/studios/:id        (JSON: name) → PlatformStudio
//          POST   /api/platform/studios/:id/password (JSON: password = temporary) → PlatformStudio
//          PATCH  /api/platform/studios/:id/subscription (JSON: plan?, cycle?, price_idr?, overrides?, trial_ends_at?, note?)
//          POST   /api/platform/studios/:id/payments (JSON: amount_idr, method, reference?, periods?) → moves paid_until
//          POST   /api/platform/studios/:id/(pause|resume|suspend|unsuspend|close|reopen)  (pause: JSON until = day)
// Plans: studio routes that create something declare `needs`; the router checks the plan and status first
// (src/lib/plans.ts), so a handler can't forget it.
//          POST   /api/admin/purge                 (run the cleanup now; platform admin only)
// Cron:    GET    /api/cron/purge                  (Authorization: Bearer $CRON_SECRET, sent by Vercel Cron)

import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js'
import {
  PAUSE_DAYS,
  PAYMENT_METHODS,
  PLANS,
  PLAN_IDS,
  SESSION_BLOCK_AT,
  accountStatus,
  at4am,
  canCreate,
  canSignIn,
  currentPrice,
  daysBetween,
  isDay,
  monthStart,
  paymentPeriod,
  planLimits,
  planSummary,
  type AccountStatus,
  type Deal,
  type PlanLimits,
  type PlatformStudio,
  type Subscription,
} from '../src/lib/plans.js'
import {
  EXTEND_DAYS,
  SESSION_NAME_MAX,
  randomSlug,
  MAX_TAKE_FRAMES,
  MAX_UPLOAD_BYTES,
  isExpired,
  isHexColor,
  normalizeWhatsapp,
  PASSWORD_MIN,
  PURGE_GRACE_DAYS,
  SESSION_DAYS_RANGE,
  STORAGE_BUCKET,
  studioLogoUrl,
  storageKeys,
  type FlipbookCover,
  type Me,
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
  /** For the app: picks an Indonesian message (t.common.codes), e.g. 'view_only', 'session_limit' */
  code?: string
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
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
  const { data, error } = await sb.from('studio_logins').select('studio_id, must_change_password').eq('user_id', userId).maybeSingle()
  if (error) throw error
  if (!data) throw new HttpError(403, 'This login is not linked to a studio')
  // A temporary password from the platform admin only opens the "choose your password" step
  if (data.must_change_password) throw new HttpError(403, 'Choose your own password first', 'password_first')
  return data.studio_id
}

function isPlatformAdmin(env: ServerEnv, email: string | undefined) {
  const allow = (env.PLATFORM_ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
  return !!email && allow.includes(email.toLowerCase())
}

function requirePlatformAdmin(env: ServerEnv, email: string | undefined) {
  if (!isPlatformAdmin(env, email)) throw new HttpError(403, 'Platform admin only')
}

async function readJson(req: Request): Promise<Record<string, unknown>> {
  const body = (await req.json().catch(() => null)) as unknown
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'JSON body required')
  return body as Record<string, unknown>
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

// ── Plans: "is this studio allowed to do this now?" ───────────────────────

interface Account {
  sub: Subscription
  status: AccountStatus
  limits: PlanLimits
}

const toSub = (row: Record<string, unknown>) => ({ ...row, overrides: row.overrides ?? {} }) as Subscription
const toAccount = (sub: Subscription, now = Date.now()): Account => ({ sub, status: accountStatus(sub, now), limits: planLimits(sub, now) })
/** PostgREST returns a one-to-one embed as an object, older versions as a one-item array */
const embedOne = <T>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? (x[0] ?? null) : (x ?? null))

async function loadAccount(sb: SupabaseClient, studioId: string): Promise<Account> {
  const { data, error } = await sb.from('subscriptions').select('*').eq('studio_id', studioId).maybeSingle()
  if (error) throw error
  // Every studio gets one from a trigger; missing means schema.sql wasn't re-run
  if (!data) throw new HttpError(500, 'This studio has no subscription row (re-run supabase/schema.sql)')
  return toAccount(toSub(data))
}

async function sessionsThisMonth(sb: SupabaseClient, studioId: string) {
  const { count, error } = await sb.from('sessions').select('id', { count: 'exact', head: true })
    .eq('studio_id', studioId).gte('created_at', monthStart())
  if (error) throw error
  return count ?? 0
}

async function ownFrameCount(sb: SupabaseClient, studioId: string) {
  const { count, error } = await sb.from('templates').select('id', { count: 'exact', head: true }).eq('studio_id', studioId)
  if (error) throw error
  return count ?? 0
}

/** create = new uploads; session/flipbook/frame add their plan limit on top */
type Need = 'create' | 'session' | 'flipbook' | 'frame'

async function requireAllowed(sb: SupabaseClient, studioId: string, acc: Account, need: Need) {
  if (!canCreate(acc.status)) {
    // View only and paused studios can still look, download, extend and delete; customers' galleries keep working
    throw acc.status === 'paused'
      ? new HttpError(403, 'This studio is paused', 'paused')
      : new HttpError(403, 'This studio is view only', 'view_only')
  }
  if (need === 'flipbook' && !acc.limits.flipbook) throw new HttpError(403, 'Flipbooks are not in this plan', 'no_flipbook')
  if (need === 'frame' && acc.limits.ownFrames !== null && (await ownFrameCount(sb, studioId)) >= acc.limits.ownFrames) {
    throw new HttpError(403, 'Own frame limit reached', 'frame_limit')
  }
  // Going over never stops work with a customer standing there: only double the limit does (abuse)
  if (need === 'session' && (await sessionsThisMonth(sb, studioId)) >= acc.limits.sessions * SESSION_BLOCK_AT) {
    throw new HttpError(403, 'Session limit reached', 'session_limit')
  }
}

async function getPlan(sb: SupabaseClient, studioId: string, acc: Account) {
  const [sessions_month, own_frames] = await Promise.all([sessionsThisMonth(sb, studioId), ownFrameCount(sb, studioId)])
  return json(planSummary(acc.sub, { sessions_month, own_frames }))
}

// ── Sessions (through the API since phase 5, so the plan's limits can't be skipped) ──

function sessionName(raw: unknown) {
  const name = String(raw ?? '').trim()
  // Empty is fine: the list shows "Tanpa nama"
  if (name.length > SESSION_NAME_MAX) throw new HttpError(400, `Session name must be at most ${SESSION_NAME_MAX} characters`)
  return name
}

async function createSession(req: Request, sb: SupabaseClient, studioId: string, acc: Account) {
  const name = sessionName((await readJson(req)).name)
  const { data: st, error } = await sb.from('studios').select('session_days').eq('id', studioId).single()
  if (error) throw error
  const days = Math.min(st.session_days, acc.limits.linkDays)
  const expires_at = new Date(Date.now() + days * 86_400_000).toISOString()
  for (let attempt = 0; ; attempt++) {
    const { data, error: insErr } = await sb.from('sessions')
      .insert({ studio_id: studioId, slug: randomSlug(), name, expires_at }).select().single()
    if (!insErr) return json(data, 201)
    // A slug collision is ~impossible (57^10), but costs nothing to retry
    if (insErr.code !== '23505' || attempt >= 2) throw insErr
  }
}

async function updateSession(req: Request, sb: SupabaseClient, id: string) {
  const body = await readJson(req)
  const patch: Record<string, unknown> = {}
  if ('name' in body) patch.name = sessionName(body.name)
  if (body.extend === true) {
    const { data: s, error } = await sb.from('sessions').select('expires_at, purged_at').eq('id', id).single()
    if (error) throw error
    if (s.purged_at) throw new HttpError(410, 'Session files were already deleted')
    patch.expires_at = new Date(Math.max(Date.now(), Date.parse(s.expires_at)) + EXTEND_DAYS * 86_400_000).toISOString()
  }
  if (!Object.keys(patch).length) throw new HttpError(400, 'Nothing to update')
  const { data, error } = await sb.from('sessions').update(patch).eq('id', id).select().single()
  if (error) throw error
  return json(data)
}

// ── Handlers ──────────────────────────────────────────────────────────────

type StudioLook = { id: string; name: string; logo_key: string | null; accent: string | null; whatsapp: string | null }

// The plan decides what the gallery shows: a saved colour stays saved after a downgrade, it just isn't used
const publicStudio = (st: StudioLook, limits: PlanLimits): PublicStudio => ({
  name: st.name,
  accent: limits.accent ? st.accent : null,
  whatsapp: st.whatsapp,
  logo: studioLogoUrl(st.id, st.logo_key),
  brand: !limits.removeBrand,
})

async function getPublicSession(sb: SupabaseClient, slug: string): Promise<Response> {
  const { data: s, error } = await sb
    .from('sessions')
    .select('id, name, expires_at, purged_at, studio:studios!inner(id, name, logo_key, accent, whatsapp, sub:subscriptions(*))')
    .eq('slug', slug)
    .maybeSingle()
  if (error) throw error
  if (!s) throw new HttpError(404, 'Session not found')
  const look = s.studio as unknown as StudioLook & { sub: Record<string, unknown> | Record<string, unknown>[] }
  const acc = toAccount(toSub(embedOne(look.sub) ?? {}))
  const studio = publicStudio(look, acc.limits)

  // A suspended studio's galleries close (the emergency brake); billing never closes them
  if (isExpired(s) || acc.status === 'suspended') {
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

// What a public file needs to know about its session: expiry, and whether the studio is suspended
const SESSION_GATE = 'name, expires_at, purged_at, studios!inner(subscriptions(suspended_at))'
type GateRow = { name: string; expires_at: string; purged_at: string | null; studios: { subscriptions: unknown } }
function gateSession(raw: unknown) {
  const s = raw as GateRow
  const sub = embedOne(s.studios?.subscriptions as { suspended_at: string | null } | null)
  return { name: s.name, expires_at: s.expires_at, purged_at: s.purged_at, suspended: !!sub?.suspended_at }
}
/** Public files stop with the session's link, or when the studio is suspended */
const publicClosed = (s: ReturnType<typeof gateSession>) => isExpired(s) || s.suspended

async function loadPhoto(sb: SupabaseClient, id: string) {
  const { data, error } = await sb
    .from('photos')
    .select(`id, kind, storage_key, thumb_key, sessions!inner(${SESSION_GATE})`)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new HttpError(404, 'Photo not found')
  return { ...data, session: gateSession(data.sessions) }
}

async function servePhoto(sb: SupabaseClient, store: Storage, id: string, variant: string, url: URL, publicAccess: boolean) {
  const photo = await loadPhoto(sb, id)
  if (publicAccess && publicClosed(photo.session)) throw new HttpError(410, 'This session has expired')
  const key = variant === 'thumb' ? photo.thumb_key : photo.storage_key
  const download = url.searchParams.has('download')
    ? `${safeFilename(photo.session.name)}-${photo.kind}-${photo.id.slice(0, 8)}.jpg`
    : undefined
  return serveObject(store, key, download)
}

async function uploadPhoto(req: Request, sb: SupabaseClient, asUser: SupabaseClient, store: Storage, sessionId: string, acc: Account) {
  const { data: s, error } = await sb.from('sessions').select('id, purged_at').eq('id', sessionId).maybeSingle()
  if (error) throw error
  if (!s) throw new HttpError(404, 'Session not found')
  if (s.purged_at) throw new HttpError(410, 'Session files were already deleted')

  const form = await req.formData()
  const kind = form.get('kind') as PhotoKind
  if (kind !== 'raw' && kind !== 'framed' && kind !== 'frame') throw new HttpError(400, 'Invalid "kind"')
  if (kind === 'frame' && !acc.limits.flipbook) throw new HttpError(403, 'Flipbooks are not in this plan', 'no_flipbook')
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
    .select(`id, session_id, video_key, sessions!inner(${SESSION_GATE})`)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new HttpError(404, 'Take not found')
  return { ...data, session: gateSession(data.sessions) }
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
  if (publicAccess && publicClosed(take.session)) throw new HttpError(410, 'This session has expired')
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

async function createTemplate(req: Request, sb: SupabaseClient, store: Storage, studioId: string, acc: Account) {
  const form = await req.formData()
  const overlay = fileField(form, 'overlay', ['image/png'])
  const name = String(form.get('name') ?? '').trim()
  if (!name) throw new HttpError(400, 'Template name is required')
  const width = intField(form, 'width')
  const height = intField(form, 'height')
  const slots = parseSlots(form.get('slots'), width, height)
  const kind: TemplateKind = form.get('kind') === 'flipbook' ? 'flipbook' : 'photo'
  if (kind === 'flipbook' && !acc.limits.flipbook) throw new HttpError(403, 'Flipbooks are not in this plan', 'no_flipbook')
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

function studioName(raw: unknown) {
  const name = String(raw ?? '').trim()
  if (!name || name.length > 60) throw new HttpError(400, 'Studio name must be 1–60 characters')
  return name
}

async function updateStudio(req: Request, sb: SupabaseClient, studioId: string, acc: Account) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== 'object') throw new HttpError(400, 'JSON body required')
  const patch: Record<string, unknown> = {}
  if ('name' in body) patch.name = studioName(body.name)
  if ('accent' in body) {
    if (body.accent !== null && !(typeof body.accent === 'string' && isHexColor(body.accent))) {
      throw new HttpError(400, 'Colour must be #rrggbb')
    }
    patch.accent = typeof body.accent === 'string' ? body.accent.toLowerCase() : null
    if (patch.accent && !acc.limits.accent) throw new HttpError(403, 'Own colour is not in this plan', 'no_accent')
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
    if (days > acc.limits.linkDays) throw new HttpError(400, `This plan allows links up to ${acc.limits.linkDays} days`, 'link_days')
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
// ── Logins and the platform admin ─────────────────────────────────────────

function readPassword(body: Record<string, unknown>) {
  const password = typeof body.password === 'string' ? body.password : ''
  // 72: bcrypt ignores anything longer
  if (password.length < PASSWORD_MIN || password.length > 72) {
    throw new HttpError(400, `Password must be ${PASSWORD_MIN}–72 characters`)
  }
  return password
}

/** Every device that used the old password has to sign in again. */
async function signOutEverywhere(sb: SupabaseClient, userId: string) {
  const { error } = await sb.rpc('sign_out_everywhere', { uid: userId })
  if (error) throw error
}

async function getMe(env: ServerEnv, sb: SupabaseClient, user: User) {
  const { data, error } = await sb.from('studio_logins').select('studio_id, must_change_password').eq('user_id', user.id).maybeSingle()
  if (error) throw error
  const status = data ? (await loadAccount(sb, data.studio_id)).status : null
  const me: Me = {
    email: user.email ?? '',
    platform: isPlatformAdmin(env, user.email),
    studio_id: data?.studio_id ?? null,
    must_change_password: data?.must_change_password ?? false,
    blocked: status === 'closed' || status === 'suspended' ? status : null,
  }
  return json(me)
}

/** A login's own new password (first sign-in, or Studio settings). The client signs in again afterwards. */
async function changeOwnPassword(req: Request, sb: SupabaseClient, user: User) {
  const password = readPassword(await readJson(req))
  const { error } = await sb.auth.admin.updateUserById(user.id, { password })
  if (error) throw new HttpError(400, error.message)
  const { error: flagError } = await sb.from('studio_logins').update({ must_change_password: false }).eq('user_id', user.id)
  if (flagError) throw flagError
  await signOutEverywhere(sb, user.id)
  return json({ ok: true })
}

async function allUsers(sb: SupabaseClient) {
  const users: User[] = []
  for (let page = 1; ; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw error
    users.push(...data.users)
    if (data.users.length < 1000) return users
  }
}

/** Studios with their login and usage; `id` = just that one (404 if it doesn't exist). */
async function platformStudios(sb: SupabaseClient, id?: string): Promise<PlatformStudio[]> {
  let q = sb.from('studios').select('id, name, logo_key, whatsapp, session_days, created_at').order('created_at')
  if (id) q = q.eq('id', id)
  const { data: studios, error } = await q
  if (error) throw error
  if (id && !studios.length) throw new HttpError(404, 'Studio not found')
  let subsQ = sb.from('subscriptions').select('*')
  if (id) subsQ = subsQ.eq('studio_id', id)
  const [logins, usage, users, subs] = await Promise.all([
    sb.from('studio_logins').select('user_id, studio_id, must_change_password'),
    sb.rpc('studio_usage', { since: monthStart() }),
    id ? null : allUsers(sb),
    subsQ,
  ])
  if (logins.error) throw logins.error
  if (usage.error) throw usage.error
  if (subs.error) throw subs.error
  const subById = new Map(subs.data.map((row) => [row.studio_id as string, toSub(row)]))
  const userById = new Map((users ?? []).map((u) => [u.id, u]))
  if (id) {
    const login = logins.data.find((l) => l.studio_id === id)
    if (login) {
      const { data, error: userError } = await sb.auth.admin.getUserById(login.user_id)
      if (userError) throw userError
      userById.set(data.user.id, data.user)
    }
  }
  type Usage = { studio_id: string; sessions_total: number; sessions_since: number; sessions_open: number; last_session_at: string | null; own_frames: number }
  const usageById = new Map((usage.data as Usage[]).map((u) => [u.studio_id, u]))
  return studios.map((st) => {
    const login = logins.data.find((l) => l.studio_id === st.id)
    const user = login && userById.get(login.user_id)
    const u = usageById.get(st.id)
    const sub = subById.get(st.id)
    if (!sub) throw new HttpError(500, 'A studio has no subscription row (re-run supabase/schema.sql)')
    const acc = toAccount(sub)
    return {
      id: st.id,
      name: st.name,
      logo: studioLogoUrl(st.id, st.logo_key),
      whatsapp: st.whatsapp,
      session_days: st.session_days,
      created_at: st.created_at,
      login: user
        ? { email: user.email ?? '', last_sign_in_at: user.last_sign_in_at ?? null, must_change_password: login.must_change_password }
        : null,
      usage: {
        sessions_month: Number(u?.sessions_since ?? 0),
        sessions_total: Number(u?.sessions_total ?? 0),
        sessions_open: Number(u?.sessions_open ?? 0),
        last_session_at: u?.last_session_at ?? null,
        own_frames: Number(u?.own_frames ?? 0),
      },
      subscription: sub,
      status: acc.status,
      limits: acc.limits,
      price_now: currentPrice(sub),
    }
  })
}

/** One studio, with its payments, history and pause days used */
async function onePlatformStudio(sb: SupabaseClient, id: string) {
  const [studio] = await platformStudios(sb, id)
  const [payments, events] = await Promise.all([
    sb.from('payments').select('id, amount_idr, method, reference, period_from, period_to, paid_at, recorded_by')
      .eq('studio_id', id).order('paid_at', { ascending: false }).limit(50),
    sb.from('subscription_events').select('id, action, details, actor, created_at')
      .eq('studio_id', id).order('created_at', { ascending: false }).limit(100),
  ])
  if (payments.error) throw payments.error
  if (events.error) throw events.error
  return json({ ...studio, payments: payments.data, events: events.data, pause_days_used: pauseDaysUsed(events.data) } satisfies PlatformStudio)
}

/** Pause days in the last 12 months: each pause's planned days, minus what an early resume gave back */
function pauseDaysUsed(events: { action: string; details: Record<string, unknown>; created_at: string }[], now = Date.now()) {
  let days = 0
  for (const e of events) {
    if (Date.parse(e.created_at) < now - 365 * 86_400_000) continue
    if (e.action === 'pause') days += Number(e.details.days) || 0
    if (e.action === 'resume') days -= Number(e.details.days_unused) || 0
  }
  return Math.max(0, days)
}

async function logEvent(sb: SupabaseClient, studioId: string, action: string, details: Record<string, unknown>, actor: string) {
  const { error } = await sb.from('subscription_events').insert({ studio_id: studioId, action, details, actor })
  if (error) throw error
}

async function saveSubscription(sb: SupabaseClient, id: string, patch: Record<string, unknown>) {
  const { data, error } = await sb.from('subscriptions').update(patch).eq('studio_id', id).select('studio_id')
  if (error) throw error
  if (!data.length) throw new HttpError(404, 'Studio not found')
}

const intIn = (raw: unknown, min: number, max: number, what: string) => {
  const n = Number(raw)
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${what} must be ${min}–${max}`)
  return n
}

/** A custom deal: only the switches the plan lists (price, limits, features, label, end date). {} = no deal. */
function parseDeal(raw: unknown): Deal {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'overrides must be an object')
  const r = raw as Record<string, unknown>
  const deal: Deal = {}
  for (const k of Object.keys(r)) {
    const v = r[k]
    if (v === undefined) continue
    switch (k) {
      case 'price_idr': deal.price_idr = intIn(v, 0, 100_000_000, 'Deal price'); break
      case 'sessions': deal.sessions = intIn(v, 1, 100_000, 'Sessions'); break
      case 'ownFrames': deal.ownFrames = v === null ? null : intIn(v, 0, 10_000, 'Own frames'); break
      case 'linkDays': deal.linkDays = intIn(v, 1, 90, 'Link days'); break
      case 'flipbook': case 'accent': case 'removeBrand':
        if (typeof v !== 'boolean') throw new HttpError(400, `${k} must be true or false`)
        deal[k] = v
        break
      case 'label': deal.label = String(v).trim().slice(0, 40) || undefined; break
      case 'until':
        if (v !== null && !isDay(v)) throw new HttpError(400, 'until must be YYYY-MM-DD')
        deal.until = v === null ? null : at4am(v as string)
        break
      default: throw new HttpError(400, `Unknown deal field: ${k}`)
    }
  }
  return deal
}

/** Change plan, cycle, price, custom deal, trial end or note. A new plan or cycle takes that plan's price unless one is given. */
async function updateSubscription(req: Request, sb: SupabaseClient, id: string, actor: string) {
  const body = await readJson(req)
  const { sub } = await loadAccount(sb, id)
  const patch: Record<string, unknown> = {}
  if ('plan' in body) {
    if (!PLAN_IDS.includes(body.plan as never)) throw new HttpError(400, 'Unknown plan')
    patch.plan = body.plan
  }
  if ('cycle' in body) {
    if (body.cycle !== 'month' && body.cycle !== 'year') throw new HttpError(400, 'cycle must be month or year')
    patch.cycle = body.cycle
  }
  if ('price_idr' in body) patch.price_idr = intIn(body.price_idr, 0, 100_000_000, 'Price')
  else if (patch.plan || patch.cycle) {
    patch.price_idr = PLANS[(patch.plan ?? sub.plan) as Subscription['plan']].price[(patch.cycle ?? sub.cycle) as Subscription['cycle']]
  }
  if ('overrides' in body) patch.overrides = parseDeal(body.overrides)
  if ('trial_ends_at' in body) {
    if (body.trial_ends_at !== null && !isDay(body.trial_ends_at)) throw new HttpError(400, 'trial_ends_at must be YYYY-MM-DD')
    patch.trial_ends_at = body.trial_ends_at === null ? null : at4am(body.trial_ends_at as string)
  }
  if ('note' in body) patch.note = String(body.note ?? '').trim().slice(0, 500) || null
  if (!Object.keys(patch).length) throw new HttpError(400, 'Nothing to update')
  await saveSubscription(sb, id, patch)
  await logEvent(sb, id, 'update', patch, actor)
  return onePlatformStudio(sb, id)
}

/** Studio paid (QRIS / transfer, recorded by hand): the paid date moves by whole months or years. */
async function recordPayment(req: Request, sb: SupabaseClient, id: string, actor: string) {
  const body = await readJson(req)
  const { sub, status } = await loadAccount(sb, id)
  if (status === 'closed') throw new HttpError(409, 'Reopen the studio before recording a payment')
  const amount_idr = intIn(body.amount_idr, 0, 100_000_000, 'Amount')
  if (!PAYMENT_METHODS.includes(body.method as never)) throw new HttpError(400, 'Unknown payment method')
  const periods = body.periods === undefined ? 1 : intIn(body.periods, 1, 12, 'Periods')
  const { from, to } = paymentPeriod(sub, periods)
  const reference = String(body.reference ?? '').trim().slice(0, 120) || null
  const { error } = await sb.from('payments').insert({
    studio_id: id, amount_idr, method: body.method, reference, period_from: from, period_to: to, recorded_by: actor,
  })
  if (error) throw error
  await saveSubscription(sb, id, { paid_until: to })
  await logEvent(sb, id, 'payment', { amount_idr, periods, from, to }, actor)
  return onePlatformStudio(sb, id)
}

const DAY_MS = 86_400_000

/** Pause / resume / suspend / unsuspend / close / reopen, with the plan's rules */
async function subscriptionAction(req: Request, sb: SupabaseClient, id: string, action: string, actor: string) {
  const { sub, status } = await loadAccount(sb, id)
  const now = Date.now()
  let patch: Record<string, unknown>
  let details: Record<string, unknown> = {}
  switch (action) {
    case 'pause': {
      // Not during a trial or while payment is due: a pause keeps paid days, so there must be paid days to keep
      if (status !== 'active') throw new HttpError(409, 'Only an active (paid) studio can be paused')
      const until = (await readJson(req)).until
      if (!isDay(until)) throw new HttpError(400, 'until must be YYYY-MM-DD')
      const pauseUntil = Date.parse(at4am(until))
      const days = daysBetween(now, pauseUntil)
      if (days < PAUSE_DAYS.min || days > PAUSE_DAYS.max) {
        throw new HttpError(400, `A pause is ${PAUSE_DAYS.min}–${PAUSE_DAYS.max} days`)
      }
      const { data: ev, error } = await sb.from('subscription_events').select('action, details, created_at')
        .eq('studio_id', id).in('action', ['pause', 'resume'])
      if (error) throw error
      const used = pauseDaysUsed(ev)
      if (used + days > PAUSE_DAYS.perYear) {
        throw new HttpError(400, `At most ${PAUSE_DAYS.perYear} pause days in 12 months (${used} used)`)
      }
      // Paid days are kept: the paid date moves by the length of the pause (given back on an early resume)
      patch = {
        paused_at: new Date(now).toISOString(),
        pause_until: new Date(pauseUntil).toISOString(),
        paid_until: new Date(Date.parse(sub.paid_until!) + (pauseUntil - now)).toISOString(),
      }
      details = { days, until: patch.pause_until }
      break
    }
    case 'resume': {
      if (status !== 'paused') throw new HttpError(409, 'This studio is not paused')
      const unused = Date.parse(sub.pause_until!) - now
      patch = {
        pause_until: new Date(now).toISOString(),
        paid_until: new Date(Date.parse(sub.paid_until!) - unused).toISOString(),
      }
      details = { days_unused: Math.floor(unused / DAY_MS) }
      break
    }
    case 'suspend':
      if (sub.suspended_at) throw new HttpError(409, 'Already suspended')
      patch = { suspended_at: new Date(now).toISOString() }
      break
    case 'unsuspend':
      if (!sub.suspended_at) throw new HttpError(409, 'Not suspended')
      patch = { suspended_at: null }
      break
    case 'close':
      if (status === 'closed') throw new HttpError(409, 'Already closed')
      patch = { cancelled_at: new Date(now).toISOString() }
      break
    case 'reopen':
      if (!sub.cancelled_at) throw new HttpError(409, 'Not closed')
      patch = { cancelled_at: null }
      break
    default:
      throw new HttpError(404, 'Not found')
  }
  await saveSubscription(sb, id, patch)
  await logEvent(sb, id, action, details, actor)
  return onePlatformStudio(sb, id)
}

/** A studio and its one login, with a temporary password Wahyu sends on WhatsApp. All or nothing. */
async function createStudio(req: Request, sb: SupabaseClient) {
  const body = await readJson(req)
  const name = studioName(body.name)
  const email = String(body.email ?? '').trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new HttpError(400, 'Invalid email')
  const password = readPassword(body)
  const { data: created, error } = await sb.auth.admin.createUser({ email, password, email_confirm: true })
  if (error) {
    if (error.code === 'email_exists' || error.status === 422) throw new HttpError(409, 'A login with this email already exists')
    throw new HttpError(400, error.message)
  }
  const userId = created.user.id
  let studioId: string | null = null
  try {
    const { data: studio, error: studioError } = await sb.from('studios').insert({ name }).select('id').single()
    if (studioError) throw studioError
    studioId = studio.id as string
    const { error: loginError } = await sb.from('studio_logins').insert({ user_id: userId, studio_id: studioId, must_change_password: true })
    if (loginError) throw loginError
  } catch (e) {
    if (studioId) await sb.from('studios').delete().eq('id', studioId)
    await sb.auth.admin.deleteUser(userId)
    throw e
  }
  const res = await onePlatformStudio(sb, studioId)
  return new Response(res.body, { status: 201, headers: res.headers })
}

async function renameStudio(req: Request, sb: SupabaseClient, id: string) {
  const name = studioName((await readJson(req)).name)
  const { data, error } = await sb.from('studios').update({ name }).eq('id', id).select('id')
  if (error) throw error
  if (!data.length) throw new HttpError(404, 'Studio not found')
  return onePlatformStudio(sb, id)
}

/** Forgotten password: a new temporary one; the studio chooses its own again on the next sign-in. */
async function resetStudioPassword(req: Request, sb: SupabaseClient, id: string) {
  const password = readPassword(await readJson(req))
  const { data: login, error } = await sb.from('studio_logins').select('user_id').eq('studio_id', id).maybeSingle()
  if (error) throw error
  if (!login) throw new HttpError(404, 'This studio has no login')
  const { error: pwError } = await sb.auth.admin.updateUserById(login.user_id, { password })
  if (pwError) throw new HttpError(400, pwError.message)
  const { error: flagError } = await sb.from('studio_logins').update({ must_change_password: true }).eq('user_id', login.user_id)
  if (flagError) throw flagError
  await signOutEverywhere(sb, login.user_id)
  return onePlatformStudio(sb, id)
}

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

/** public = anyone; login = any signed-in login (its own account only); studio = a studio login, scoped to
 *  its studio, after it chose its own password; platform = PLATFORM_ADMIN_EMAILS */
type Access = 'public' | 'login' | 'studio' | 'platform'
interface Ctx {
  req: Request
  env: ServerEnv
  /** Service role: ignores the database rules. Only used after the router's checks */
  sb: SupabaseClient
  /** The signed-in login's own client (studio routes); same as sb on public/platform routes */
  asUser: SupabaseClient
  /** The login's studio (studio routes); '' elsewhere */
  studioId: string
  /** The signed-in login (every route except public ones) */
  user: User | null
  /** The studio's plan and status (studio routes); null elsewhere */
  account: Account | null
  store: Storage
  url: URL
  p: string[]
}
// [method, path, access, handler, owns, needs]: with `owns`, the router checks the login can see that item
// (p[0]) before the handler runs; with `needs`, that the studio's plan and status allow it. A handler can't forget either.
type Route = [method: string, pattern: RegExp, access: Access, handler: (ctx: Ctx) => Promise<Response>, owns?: Owned, needs?: Need]
const routes: Route[] = [
  ['GET', /^\/api\/public\/sessions\/([\w-]{4,64})$/, 'public', ({ sb, p }) => getPublicSession(sb, p[0])],
  ['GET', new RegExp(`^/api/public/photos/${UUID}/(full|thumb)$`), 'public', ({ sb, p, url, store }) => servePhoto(sb, store, p[0], p[1], url, true)],
  ['GET', new RegExp(`^/api/templates/${UUID}/overlay$`), 'public', ({ sb, p, store }) => serveOverlay(sb, store, p[0])],
  ['GET', new RegExp(`^/api/public/takes/${UUID}/video$`), 'public', ({ req, sb, p, url, store }) => serveTakeVideo(req, sb, store, p[0], url, true)],
  ['GET', new RegExp(`^/api/admin/photos/${UUID}/(full|thumb)$`), 'studio', ({ sb, p, url, store }) => servePhoto(sb, store, p[0], p[1], url, false), 'photos'],
  ['POST', /^\/api\/admin\/sessions$/, 'studio', ({ req, sb, studioId, account }) => createSession(req, sb, studioId, account!), undefined, 'session'],
  ['PATCH', new RegExp(`^/api/admin/sessions/${UUID}$`), 'studio', ({ req, sb, p }) => updateSession(req, sb, p[0]), 'sessions'],
  ['GET', /^\/api\/admin\/plan$/, 'studio', ({ sb, studioId, account }) => getPlan(sb, studioId, account!)],
  ['POST', new RegExp(`^/api/admin/sessions/${UUID}/photos$`), 'studio', ({ req, sb, asUser, p, store, account }) => uploadPhoto(req, sb, asUser, store, p[0], account!), 'sessions', 'create'],
  ['POST', new RegExp(`^/api/admin/sessions/${UUID}/takes$`), 'studio', ({ req, sb, p }) => createTake(req, sb, p[0]), 'sessions', 'flipbook'],
  ['DELETE', new RegExp(`^/api/admin/takes/${UUID}$`), 'studio', ({ sb, p, store }) => deleteTake(sb, store, p[0]), 'takes'],
  ['PATCH', new RegExp(`^/api/admin/takes/${UUID}$`), 'studio', ({ req, sb, asUser, p, store }) => updateTake(req, sb, asUser, store, p[0]), 'takes', 'flipbook'],
  ['POST', new RegExp(`^/api/admin/takes/${UUID}/video$`), 'studio', ({ req, sb, p, store }) => uploadTakeVideo(req, sb, store, p[0]), 'takes', 'flipbook'],
  ['GET', new RegExp(`^/api/admin/takes/${UUID}/video$`), 'studio', ({ req, sb, p, url, store }) => serveTakeVideo(req, sb, store, p[0], url, false), 'takes'],
  ['DELETE', new RegExp(`^/api/admin/photos/${UUID}$`), 'studio', ({ sb, p, store }) => deletePhoto(sb, store, p[0]), 'photos'],
  ['DELETE', new RegExp(`^/api/admin/sessions/${UUID}$`), 'studio', ({ sb, p, store }) => deleteSession(sb, store, p[0]), 'sessions'],
  ['POST', /^\/api\/admin\/templates$/, 'studio', ({ req, sb, store, studioId, account }) => createTemplate(req, sb, store, studioId, account!), undefined, 'frame'],
  ['DELETE', new RegExp(`^/api/admin/templates/${UUID}$`), 'studio', ({ sb, p, store }) => deleteTemplate(sb, store, p[0]), 'templates'],
  ['GET', new RegExp(`^/api/public/studios/${UUID}/logo$`), 'public', ({ sb, p, store }) => serveStudioLogo(sb, store, p[0])],
  // Studio settings: no id in the path, the handler only ever gets the login's own studio
  ['PATCH', /^\/api\/admin\/studio$/, 'studio', ({ req, sb, studioId, account }) => updateStudio(req, sb, studioId, account!)],
  ['PUT', /^\/api\/admin\/studio\/logo$/, 'studio', async ({ req, sb, store, studioId }) =>
    setStudioLogo(sb, store, studioId, fileField(await req.formData(), 'logo', ['image/png']))],
  ['DELETE', /^\/api\/admin\/studio\/logo$/, 'studio', ({ sb, store, studioId }) => setStudioLogo(sb, store, studioId, null)],
  ['GET', /^\/api\/me$/, 'login', ({ env, sb, user }) => getMe(env, sb, user!)],
  ['POST', /^\/api\/me\/password$/, 'login', ({ req, sb, user }) => changeOwnPassword(req, sb, user!)],
  ['GET', /^\/api\/platform\/studios$/, 'platform', async ({ sb }) => json(await platformStudios(sb))],
  ['POST', /^\/api\/platform\/studios$/, 'platform', ({ req, sb }) => createStudio(req, sb)],
  ['GET', new RegExp(`^/api/platform/studios/${UUID}$`), 'platform', ({ sb, p }) => onePlatformStudio(sb, p[0])],
  ['PATCH', new RegExp(`^/api/platform/studios/${UUID}$`), 'platform', ({ req, sb, p }) => renameStudio(req, sb, p[0])],
  ['POST', new RegExp(`^/api/platform/studios/${UUID}/password$`), 'platform', ({ req, sb, p }) => resetStudioPassword(req, sb, p[0])],
  ['PATCH', new RegExp(`^/api/platform/studios/${UUID}/subscription$`), 'platform', ({ req, sb, p, user }) => updateSubscription(req, sb, p[0], user!.email ?? '')],
  ['POST', new RegExp(`^/api/platform/studios/${UUID}/payments$`), 'platform', ({ req, sb, p, user }) => recordPayment(req, sb, p[0], user!.email ?? '')],
  ['POST', new RegExp(`^/api/platform/studios/${UUID}/(pause|resume|suspend|unsuspend|close|reopen)$`), 'platform', ({ req, sb, p, user }) =>
    subscriptionAction(req, sb, p[0], p[1], user!.email ?? '')],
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
    for (const [method, pattern, access, handler, owns, needs] of routes) {
      const m = url.pathname.match(pattern)
      if (!m || req.method !== method) continue
      const err = configError(env)
      if (err) throw new HttpError(503, err)
      const sb = db(env)
      const p = m.slice(1)
      let asUser = sb
      let studioId = ''
      let user: User | null = null
      let account: Account | null = null
      if (access !== 'public') {
        const signed = await signedIn(req, sb)
        user = signed.user
        const token = signed.token
        if (access === 'platform') requirePlatformAdmin(env, user.email)
        else if (access === 'studio') {
          studioId = await loginStudio(sb, user.id)
          account = await loadAccount(sb, studioId)
          // Closed (cancelled) and suspended studios can't use their login at all
          if (!canSignIn(account.status)) throw new HttpError(403, `This studio is ${account.status}`, account.status)
          asUser = asLogin(env, token)
          if (owns) await checkOwned(asUser, owns, p[0])
          if (needs) await requireAllowed(sb, studioId, account, needs)
        }
      }
      return await handler({ req, env, sb, asUser, studioId, user, account, store: createStorage(env, sb, STORAGE_BUCKET), url, p })
    }
    throw new HttpError(404, 'Not found')
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, code: e.code }, e.status)
    console.error(e)
    const message = e && typeof e === 'object' && 'message' in e ? String(e.message) : 'Internal error'
    return json({ error: message }, 500)
  }
}
