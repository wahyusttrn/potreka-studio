// File storage behind one small interface, so the API doesn't care where files live.
//  - 'r2'       Cloudflare R2 (S3 API, signed with aws4fetch): 10 GB free, no egress fees.
//  - 'supabase' Supabase Storage, private bucket "photos": 1 GB free, ~5 GB/month egress.
// Picked by STORAGE_PROVIDER (explicit, so a missing R2 key fails loudly instead of quietly
// reading from the other store, where none of the photos are).
// Both stores are private: files only ever leave through the API, which checks expiry.
// Imports npm packages only, so Node can run it directly (scripts/copy-to-potreka.ts uses it).

import type { SupabaseClient } from '@supabase/supabase-js'
import { AwsClient } from 'aws4fetch'
import { createHash } from 'node:crypto'

export interface StorageEnv {
  STORAGE_PROVIDER?: string
  R2_ACCOUNT_ID?: string
  R2_ACCESS_KEY_ID?: string
  R2_SECRET_ACCESS_KEY?: string
  R2_BUCKET?: string
}

export interface Storage {
  provider: 'r2' | 'supabase'
  /** Write (or overwrite) one file. */
  put(key: string, body: Blob, contentType: string): Promise<void>
  /** Delete files; missing keys are fine. */
  remove(keys: string[]): Promise<void>
  /** Every key under a prefix, e.g. "sessions/<id>/". */
  list(prefix: string): Promise<string[]>
  /**
   * The file as a Response with status 200, 206 (byte range) or 416, and content-type /
   * content-length / content-range set. null = no such file.
   */
  get(key: string, range?: string | null): Promise<Response | null>
}

export const R2_KEYS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'] as const

/** null when the storage env is usable, otherwise what's missing. */
export function storageConfigError(env: StorageEnv): string | null {
  const provider = env.STORAGE_PROVIDER || 'supabase'
  if (provider === 'supabase') return null
  if (provider !== 'r2') return `STORAGE_PROVIDER must be "r2" or "supabase", got "${provider}"`
  const missing = R2_KEYS.filter((k) => !env[k] || env[k]!.startsWith('your-'))
  return missing.length ? `Missing env: ${missing.join(', ')} (STORAGE_PROVIDER=r2)` : null
}

export function createStorage(env: StorageEnv, sb: SupabaseClient, supabaseBucket: string): Storage {
  return env.STORAGE_PROVIDER === 'r2' ? r2Storage(env) : supabaseStorage(sb, supabaseBucket)
}

// ── Cloudflare R2 ──────────────────────────────────────────────────────────

export function r2Storage(env: StorageEnv): Storage {
  const aws = new AwsClient({
    accessKeyId: env.R2_ACCESS_KEY_ID!,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
    service: 's3',
    region: 'auto',
  })
  const base = `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.R2_BUCKET}`
  const url = (key: string) => `${base}/${key.split('/').map(encodeURIComponent).join('/')}`

  async function check(res: Response, what: string) {
    if (res.ok) return res
    const body = await res.text().catch(() => '')
    const code = body.match(/<Code>([^<]+)<\/Code>/)?.[1] ?? res.statusText
    throw new Error(`R2 ${what} failed (${res.status} ${code})`)
  }

  return {
    provider: 'r2',

    async put(key, body, contentType) {
      // Buffered (≤ 4 MB, Vercel's body limit) so the payload hash is signed too.
      const res = await aws.fetch(url(key), {
        method: 'PUT',
        body: await body.arrayBuffer(),
        headers: { 'content-type': contentType },
      })
      await check(res, `upload of ${key}`)
    },

    async remove(keys) {
      // DeleteObjects: up to 1000 keys per request. S3 requires a Content-MD5 of the body.
      for (let i = 0; i < keys.length; i += 1000) {
        const xml =
          '<Delete><Quiet>true</Quiet>' +
          keys
            .slice(i, i + 1000)
            .map((k) => `<Object><Key>${escapeXml(k)}</Key></Object>`)
            .join('') +
          '</Delete>'
        const res = await aws.fetch(`${base}?delete`, {
          method: 'POST',
          body: xml,
          headers: { 'content-type': 'application/xml', 'content-md5': createHash('md5').update(xml).digest('base64') },
        })
        const text = await (await check(res, 'delete')).text()
        const err = text.match(/<Error>[\s\S]*?<Key>([^<]+)<\/Key>[\s\S]*?<Code>([^<]+)<\/Code>/)
        if (err) throw new Error(`R2 delete of ${err[1]} failed (${err[2]})`)
      }
    },

    async list(prefix) {
      const keys: string[] = []
      let token: string | undefined
      do {
        const q = new URLSearchParams({ 'list-type': '2', prefix, 'max-keys': '1000' })
        if (token) q.set('continuation-token', token)
        const text = await (await check(await aws.fetch(`${base}?${q}`), 'list')).text()
        for (const m of text.matchAll(/<Key>([^<]+)<\/Key>/g)) keys.push(unescapeXml(m[1]))
        token = /<IsTruncated>true<\/IsTruncated>/.test(text)
          ? unescapeXml(text.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1] ?? '')
          : undefined
      } while (token)
      return keys
    },

    async get(key, range) {
      // R2 answers byte ranges itself (206/416), and the body streams through without buffering.
      const res = await aws.fetch(url(key), { headers: range ? { range } : {} })
      if (res.status === 404) return null
      if (!res.ok && res.status !== 416) await check(res, `download of ${key}`)
      const headers = new Headers()
      for (const h of ['content-type', 'content-length', 'content-range', 'etag', 'last-modified']) {
        const v = res.headers.get(h)
        if (v) headers.set(h, v)
      }
      // Pipe instead of handing over res.body: Node's fetch cancels the body of a garbage-collected
      // Response while nothing has locked its stream yet, which broke ~1 in 8 parallel downloads.
      // pipeThrough locks it straight away and still streams.
      const body = res.status === 416 || !res.body ? null : res.body.pipeThrough(new TransformStream())
      return new Response(body, { status: res.status, headers })
    },
  }
}

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const unescapeXml = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

// ── Supabase Storage ───────────────────────────────────────────────────────

export function supabaseStorage(sb: SupabaseClient, bucketName: string): Storage {
  const bucket = () => sb.storage.from(bucketName)

  // list() is one level deep and folders come back without an id, so walk them.
  async function walk(dir: string, out: string[]) {
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await bucket().list(dir, { limit: 1000, offset })
      if (error) throw error
      for (const e of data) {
        const path = dir ? `${dir}/${e.name}` : e.name
        if (e.id === null) await walk(path, out)
        else out.push(path)
      }
      if (data.length < 1000) return out
    }
  }

  return {
    provider: 'supabase',

    async put(key, body, contentType) {
      const { error } = await bucket().upload(key, body, { contentType, upsert: true })
      if (error) throw error
    },

    async remove(keys) {
      for (let i = 0; i < keys.length; i += 100) {
        const { error } = await bucket().remove(keys.slice(i, i + 100))
        if (error) throw error
      }
    },

    list: (prefix) => walk(prefix.replace(/\/$/, ''), []),

    async get(key, range) {
      const { data, error } = await bucket().download(key)
      if (error || !data) return null
      const headers = new Headers({ 'content-type': data.type || 'application/octet-stream' })
      // Byte ranges: Safari/iOS won't play a <video> unless the server answers them with 206.
      const m = range?.match(/^bytes=(\d*)-(\d*)$/)
      if (m && (m[1] || m[2])) {
        const size = data.size
        const start = Math.max(0, m[1] ? Number(m[1]) : size - Number(m[2]))
        const end = Math.min(m[1] && m[2] ? Number(m[2]) : size - 1, size - 1)
        if (start > end) {
          headers.set('content-range', `bytes */${size}`)
          return new Response(null, { status: 416, headers })
        }
        headers.set('content-range', `bytes ${start}-${end}/${size}`)
        headers.set('content-length', String(end - start + 1))
        return new Response(data.slice(start, end + 1), { status: 206, headers })
      }
      headers.set('content-length', String(data.size))
      return new Response(data, { headers })
    },
  }
}
