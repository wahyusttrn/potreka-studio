// Types + constants shared by the React app and the API (server/app.ts).

/** raw = camera photo, framed = composited frame, frame = one flipbook page sampled from a video take */
export type PhotoKind = 'raw' | 'framed' | 'frame'
export type PhotoVariant = 'full' | 'thumb'

/** A photo hole in a frame template, in template pixels. */
export interface Slot {
  x: number
  y: number
  w: number
  h: number
}

/** A Potreka customer: one photo studio, with one login (studio_logins). */
export interface Studio {
  id: string
  name: string
  logo_key: string | null
  accent: string | null
  whatsapp: string | null
  session_days: number
  created_at: string
}

/** Who the signed-in login is (GET /api/me) */
export interface Me {
  email: string
  /** In PLATFORM_ADMIN_EMAILS: sees the platform pages, no studio */
  platform: boolean
  studio_id: string | null
  /** A temporary password from the platform admin: the login must choose its own before anything else */
  must_change_password: boolean
  /** The studio's account is closed or suspended: its login can't be used */
  blocked: 'closed' | 'suspended' | null
}

/** One studio as the platform admin sees it (GET /api/platform/studios[/:id]) */

/** Shortest password a login may choose or be given (Supabase's own minimum is 6) */
export const PASSWORD_MIN = 8

export interface Session {
  id: string
  studio_id: string
  slug: string
  name: string
  created_at: string
  expires_at: string
  purged_at: string | null
}

/** photo = frame for the photo composer; flipbook = page design applied on top of flipbook pages */
export type TemplateKind = 'photo' | 'flipbook'

export interface Template {
  id: string
  /** null = a Potreka frame: every studio can use it, none can change it */
  studio_id: string | null
  kind: TemplateKind
  name: string
  width: number
  height: number
  overlay_key: string
  slots: Slot[]
  created_at: string
}

export interface Photo {
  id: string
  session_id: string
  kind: PhotoKind
  storage_key: string
  thumb_key: string
  width: number
  height: number
  template_id: string | null
  /** Only for kind 'frame' */
  take_id: string | null
  frame_index: number | null
  created_at: string
}

/** One video import: its frames are photos with kind 'frame' and this take_id. */
export interface Take {
  id: string
  session_id: string
  fps: number
  source_name: string
  /** Flipbook page design (template of kind 'flipbook'); null = plain pages */
  design_template_id: string | null
  cover: FlipbookCover | null
  /** Rendered MP4 in storage; null until the studio PC has made it */
  video_key: string | null
  created_at: string
}

/** Optional first page with the customer's name and date */
export interface FlipbookCover {
  enabled: boolean
  title: string
  subtitle: string
}

/** What the gallery needs to show and design a take */
export interface PublicTake {
  id: string
  fps: number
  cover: FlipbookCover | null
  design: Pick<Template, 'id' | 'width' | 'height' | 'slots'> | null
  has_video: boolean
}

/** The studio's look, as the public gallery gets it (also on an expired link, for the WhatsApp button). */
export interface PublicStudio {
  name: string
  /** '#rrggbb'; null = Potreka cobalt */
  accent: string | null
  /** Digits only, country code first (62…) */
  whatsapp: string | null
  /** Address of the logo image; null = no logo */
  logo: string | null
  /** Show "Dibuat dengan Potreka" (Pro can remove it) */
  brand: boolean
}

/** What the public gallery endpoint returns. */
export type PublicSession =
  | {
      status: 'ok'
      name: string
      expires_at: string
      studio: PublicStudio
      photos: Pick<Photo, 'id' | 'kind' | 'width' | 'height' | 'take_id' | 'frame_index'>[]
      takes: PublicTake[]
    }
  | { status: 'expired'; name: string; expires_at: string; studio: PublicStudio }

/** Gallery accent when the studio hasn't picked one: Potreka cobalt */
/** Days after expiry before the daily cleanup deletes a session's files (the API's PURGE_GRACE_DAYS overrides it) */
export const PURGE_GRACE_DAYS = 3

export const DEFAULT_ACCENT = '#2140b8'
export const isHexColor = (s: string) => /^#[0-9a-f]{6}$/i.test(s)
/** Longest edge of a stored studio logo (PNG, made in the browser) */
export const LOGO_MAX_EDGE = 512
/** Shortest and longest link a studio may choose (the database checks the same) */
export const SESSION_DAYS_RANGE = { min: 1, max: 90 } as const

/**
 * A WhatsApp number as wa.me wants it: digits only, Indonesian 08… turned into 628….
 * '' → null (no number); undefined = not a phone number.
 */
export function normalizeWhatsapp(input: string): string | null | undefined {
  const digits = input.replace(/[^\d]/g, '')
  if (!digits) return null
  const full = digits.startsWith('0') ? `62${digits.slice(1)}` : digits
  return /^[1-9]\d{7,14}$/.test(full) ? full : undefined
}

/** Public address of a studio's logo; the key is in the address so a new logo isn't hidden by the browser cache. */
export const studioLogoUrl = (studioId: string, logoKey: string | null) =>
  logoKey ? `/api/public/studios/${studioId}/logo?v=${encodeURIComponent(logoKey.split('/').pop() ?? '')}` : null

/** How long a new session's public link stays valid. */
export const SESSION_DAYS = 10

/** Long edge (px) of stored raw photos. Enough for a 4R print at 300 DPI. */
export const RAW_MAX_EDGE = 2400
/** Long edge (px) of thumbnails used in grids. */
export const THUMB_MAX_EDGE = 480
/** Long edge (px) of stored flipbook frames. Video is ≤1080p anyway; a flipbook page is ~3×2" (900px at 300 DPI). */
export const FRAME_MAX_EDGE = 1920
/** Default sampling rate. 12 lands exactly on frames of 24 and 60 fps video (every 2nd / 5th). */
export const DEFAULT_FLIPBOOK_FPS = 12
/** Safety cap per take (20 s at 12 fps), so a long video isn't turned into thousands of uploads. */
export const MAX_TAKE_FRAMES = 240
/** Printed flipbook page: 3×2 in, landscape, bound on the left with a 0.5 in margin (300 DPI → 900×600 px). */
export const FLIPBOOK_PAGE = { widthIn: 3, heightIn: 2, bindingIn: 0.5, dpi: 300 } as const
/** How long the cover is shown at the start of the flipbook video */
export const COVER_SECONDS = 1
/** Hold the last page a moment (video and GIF) so the loop has a beat before restarting */
export const END_HOLD_SECONDS = 0.5
/** Max size per uploaded file. Vercel functions reject request bodies over 4.5 MB (full + thumb together). */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024

/** Private Supabase Storage bucket (created by supabase/schema.sql). Only the API touches it. */
export const STORAGE_BUCKET = 'photos'

export const storageKeys = {
  photo: (sessionId: string, kind: PhotoKind, photoId: string) =>
    `sessions/${sessionId}/${kind}/${photoId}.jpg`,
  thumb: (sessionId: string, kind: PhotoKind, photoId: string) =>
    `sessions/${sessionId}/${kind}/${photoId}_thumb.jpg`,
  sessionFolder: (sessionId: string, kind: PhotoKind) => `sessions/${sessionId}/${kind}`,
  template: (templateId: string) => `templates/${templateId}.png`,
  takeVideo: (sessionId: string, takeId: string) => `sessions/${sessionId}/frame/${takeId}.mp4`,
  /** A new name per upload, so a changed logo is never served from a cache */
  studioLogo: (studioId: string, version: string) => `studios/${studioId}/logo-${version}.png`,
}

export function isExpired(s: Pick<Session, 'expires_at' | 'purged_at'>, now = Date.now()) {
  return s.purged_at !== null || new Date(s.expires_at).getTime() <= now
}

// Unguessable public slug, e.g. "k8Fq2xLm9a" (made by the API since phase 5; also temporary passwords).
// No look-alike characters (0/O, 1/l/I).
const SLUG_ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function randomSlug(length = 10) {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  return Array.from(bytes, (b) => SLUG_ALPHABET[b % SLUG_ALPHABET.length]).join('')
}

/** "+30 hari": a session's link is extended from the later of now and its current end */
export const EXTEND_DAYS = 30
/** Longest session name */
export const SESSION_NAME_MAX = 120
