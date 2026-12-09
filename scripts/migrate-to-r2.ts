// Copy every stored file the database points at from Supabase Storage to Cloudflare R2.
//   pnpm migrate:r2           copy what R2 doesn't have yet (safe to run again: it skips files already there)
//   pnpm migrate:r2 --check   only report what's missing, copy nothing
// Never deletes anything. Files no row points at (leftovers) are not copied.
// Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and the R2_* keys in .env (STORAGE_PROVIDER doesn't matter).

import { createClient } from '@supabase/supabase-js'
import { R2_KEYS, r2Storage, supabaseStorage } from '../server/storage.ts'

const env = process.env
const missing = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', ...R2_KEYS].filter((k) => !env[k] || env[k]!.startsWith('your-'))
if (missing.length) {
  console.error(`Missing in .env: ${missing.join(', ')}`)
  process.exit(1)
}
const checkOnly = process.argv.includes('--check')
const sb = createClient(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
const from = supabaseStorage(sb, 'photos')
const to = r2Storage(env)

/** All rows of a table (PostgREST returns at most 1000 per request). */
async function rows<T>(table: string, columns: string): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; ; i += 1000) {
    const { data, error } = await sb.from(table).select(columns).range(i, i + 999)
    if (error) throw error
    out.push(...(data as T[]))
    if (data.length < 1000) return out
  }
}

const wanted = new Set<string>()
for (const p of await rows<{ storage_key: string; thumb_key: string }>('photos', 'storage_key, thumb_key')) {
  wanted.add(p.storage_key).add(p.thumb_key)
}
for (const t of await rows<{ video_key: string | null }>('takes', 'video_key')) if (t.video_key) wanted.add(t.video_key)
for (const t of await rows<{ overlay_key: string }>('templates', 'overlay_key')) wanted.add(t.overlay_key)

const inR2 = new Set(await to.list(''))
const todo = [...wanted].filter((k) => !inR2.has(k))
console.log(`${wanted.size} files in use, ${wanted.size - todo.length} already in R2, ${todo.length} to copy`)
if (checkOnly || !todo.length) process.exit(todo.length && checkOnly ? 2 : 0)

let copied = 0
let bytes = 0
const notFound: string[] = []
const failed: string[] = []
let next = 0
async function worker() {
  while (next < todo.length) {
    const key = todo[next++]
    try {
      const res = await from.get(key)
      if (!res) {
        notFound.push(key)
        continue
      }
      const blob = await res.blob()
      await to.put(key, blob, res.headers.get('content-type') || 'application/octet-stream')
      copied++
      bytes += blob.size
      if (copied % 50 === 0) console.log(`  ${copied}/${todo.length} (${(bytes / 1048576).toFixed(1)} MB)`)
    } catch (e) {
      failed.push(`${key}: ${e instanceof Error ? e.message : e}`)
    }
  }
}
await Promise.all(Array.from({ length: 8 }, worker))

console.log(`Copied ${copied} files (${(bytes / 1048576).toFixed(1)} MB) to R2.`)
if (notFound.length) console.log(`${notFound.length} not in Supabase either (skipped):\n  ${notFound.join('\n  ')}`)
if (failed.length) {
  console.log(`${failed.length} failed, run again to retry:\n  ${failed.join('\n  ')}`)
  process.exit(1)
}
