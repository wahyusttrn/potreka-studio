// Copy a studio's sessions, photos, flipbooks and frames from one project + bucket to another, keeping every ID and every
// file name, so QR links and stored keys keep working. Made for moving the live v1.0 studio into Potreka v1.1, and for the
// way back in the first week (v1.1 → v1.0: only that studio's rows, without studio_id).
//
//   pnpm copy:potreka --from .env.live.local --to .env --studio <id>            copy what's missing
//   pnpm copy:potreka --from .env.live.local --to .env --studio <id> --check    only report, copy nothing
//
// --from / --to are env files (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, STORAGE_PROVIDER, R2_*). --studio is the studio
// the copied sessions belong to: in the target when only the target has studios, in the source when only the source has.
// Safe to run again: rows are upserted by id, files already in the target are skipped. Never deletes anything.
// Only columns both projects have are copied (read from each project's REST schema).

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'
import { createStorage, storageConfigError, type Storage } from '../server/storage.ts'

type Env = Record<string, string>
type Row = Record<string, unknown>

const args = process.argv.slice(2)
const arg = (name: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const checkOnly = args.includes('--check')
const fromFile = arg('--from')
const toFile = arg('--to')
const studioId = arg('--studio')
if (!fromFile || !toFile) fail('Usage: pnpm copy:potreka --from <env file> --to <env file> [--studio <id>] [--check]')

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

function readEnv(file: string): Env {
  const env: Env = {}
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (m) env[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2')
  }
  for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) if (!env[k]) fail(`${file}: ${k} is missing`)
  const storageError = storageConfigError(env)
  if (storageError) fail(`${file}: ${storageError}`)
  return env
}

const ref = (env: Env) => new URL(env.SUPABASE_URL).hostname.split('.')[0]
const bucketName = (env: Env) => (env.STORAGE_PROVIDER === 'r2' ? `R2 ${env.R2_ACCOUNT_ID?.slice(0, 6)}…/${env.R2_BUCKET}` : `Supabase ${ref(env)}/photos`)

const fromEnv = readEnv(fromFile)
const toEnv = readEnv(toFile)
if (ref(fromEnv) === ref(toEnv)) fail('Source and target are the same Supabase project.')
if (bucketName(fromEnv) === bucketName(toEnv)) fail('Source and target are the same bucket.')

const client = (env: Env) => createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const src = { env: fromEnv, sb: client(fromEnv) }
const dst = { env: toEnv, sb: client(toEnv) }
const srcStore: Storage = createStorage(fromEnv, src.sb, 'photos')
const dstStore: Storage = createStorage(toEnv, dst.sb, 'photos')

/** Table → column names, from PostgREST's schema (needs the service key). */
async function columns(env: Env): Promise<Record<string, string[]>> {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/`, {
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
  })
  if (!res.ok) fail(`Can't read the schema of ${ref(env)} (${res.status})`)
  const defs = (await res.json()).definitions as Record<string, { properties: Record<string, unknown> }>
  return Object.fromEntries(Object.entries(defs).map(([t, d]) => [t, Object.keys(d.properties)]))
}

/** All rows of a table, 1000 at a time (PostgREST's cap), in a stable order. */
async function rows(sb: SupabaseClient, table: string, cols: string[], filter?: (q: any) => any): Promise<Row[]> {
  const out: Row[] = []
  for (let i = 0; ; i += 1000) {
    let q = sb.from(table).select(cols.join(',')).order('id').range(i, i + 999)
    if (filter) q = filter(q)
    const { data, error } = await q
    if (error) fail(`${table}: ${error.message}`)
    out.push(...(data as unknown as Row[]))
    if (data!.length < 1000) return out
  }
}

/** Run tasks n at a time. */
async function pool<T>(items: T[], n: number, work: (item: T) => Promise<void>) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) await work(items[next++])
  }))
}

/** File size, or null when the file isn't there. */
async function size(store: Storage, key: string): Promise<number | null> {
  const res = await store.get(key, 'bytes=0-0')
  if (!res) return null
  await res.body?.cancel()
  const range = res.headers.get('content-range')
  return range ? Number(range.split('/')[1]) : Number(res.headers.get('content-length'))
}

const [srcCols, dstCols] = await Promise.all([columns(fromEnv), columns(toEnv)])
const TABLES = ['templates', 'sessions', 'takes', 'photos'] as const
for (const t of TABLES) if (!srcCols[t] || !dstCols[t]) fail(`Table ${t} is missing in ${srcCols[t] ? 'the target' : 'the source'}`)
const shared = (t: string) => srcCols[t].filter((c) => dstCols[t].includes(c))

const srcStudios = srcCols.sessions.includes('studio_id')
const dstStudios = dstCols.sessions.includes('studio_id')
if (srcStudios && dstStudios) fail('Both projects have studios: this script moves one studio between v1.0 and v1.1 only.')
if ((srcStudios || dstStudios) && !studioId) fail('--studio <id> is needed: the copied sessions belong to one studio.')
if (studioId) {
  const side = dstStudios ? dst : src
  const { data } = await side.sb.from('studios').select('id, name').eq('id', studioId).maybeSingle()
  if (!data) fail(`Studio ${studioId} doesn't exist in ${dstStudios ? 'the target' : 'the source'}.`)
  console.log(`Studio: ${data.name}`)
}

console.log(`From: ${ref(fromEnv)} + ${bucketName(fromEnv)}`)
console.log(`To:   ${ref(toEnv)} + ${bucketName(toEnv)}`)
console.log(checkOnly ? 'Check only: nothing is copied.\n' : '')

// ── Rows to copy ──
const sessionCols = shared('sessions')
const sessions = await rows(src.sb, 'sessions', srcStudios ? [...sessionCols, 'studio_id'] : sessionCols, srcStudios ? (q) => q.eq('studio_id', studioId) : undefined)
const sessionIds = new Set(sessions.map((s) => s.id as string))
const inSessions = (r: Row) => sessionIds.has(r.session_id as string)
const takes = (await rows(src.sb, 'takes', shared('takes'))).filter(inSessions)
const photos = (await rows(src.sb, 'photos', shared('photos'))).filter(inSessions)
// Frames: Potreka frames already exist on both sides under the same ids, so only the studio's own frames travel
const allTemplates = await rows(src.sb, 'templates', srcStudios ? [...shared('templates'), 'studio_id'] : shared('templates'))
const dstTemplateIds = new Set((await rows(dst.sb, 'templates', ['id'])).map((t) => t.id))
const templates = allTemplates.filter((t) => (srcStudios ? t.studio_id === studioId : !dstTemplateIds.has(t.id)))

const pick = (t: string, r: Row): Row => {
  const out: Row = {}
  for (const c of shared(t)) out[c] = r[c]
  if (dstStudios && (t === 'sessions' || t === 'templates')) out.studio_id = studioId
  return out
}
const plan: Record<(typeof TABLES)[number], Row[]> = {
  templates: templates.map((r) => pick('templates', r)),
  sessions: sessions.map((r) => pick('sessions', r)),
  takes: takes.map((r) => pick('takes', r)),
  photos: photos.map((r) => pick('photos', r)),
}

/** Rows of the plan that the target lacks or has with other values. */
async function rowDiff(table: (typeof TABLES)[number]) {
  const want = plan[table]
  const cols = Object.keys(want[0] ?? { id: 1 })
  const have = new Map<unknown, Row>()
  for (let i = 0; i < want.length; i += 200) {
    const ids = want.slice(i, i + 200).map((r) => r.id)
    for (const r of await rows(dst.sb, table, cols, (q) => q.in('id', ids))) have.set(r.id, r)
  }
  // Timestamps and numbers come back formatted differently by each project
  const same = (a: unknown, b: unknown) => {
    if (a === b) return true
    if (a == null || b == null) return false
    if (JSON.stringify(a) === JSON.stringify(b)) return true
    if (typeof a === 'string' && typeof b === 'string' && !Number.isNaN(Date.parse(a))) return Date.parse(a) === Date.parse(b)
    return typeof a !== 'object' && Number(a) === Number(b)
  }
  const missing = want.filter((r) => !have.has(r.id))
  const changed = want.filter((r) => have.has(r.id) && cols.some((c) => !same(r[c], have.get(r.id)![c])))
  return { missing, changed }
}

let problems = 0
for (const table of TABLES) {
  const want = plan[table]
  if (!checkOnly && want.length) {
    for (let i = 0; i < want.length; i += 500) {
      const { error } = await dst.sb.from(table).upsert(want.slice(i, i + 500), { onConflict: 'id' })
      if (error) fail(`${table}: ${error.message}`)
    }
  }
  const { missing, changed } = want.length ? await rowDiff(table) : { missing: [], changed: [] }
  problems += missing.length + changed.length
  console.log(`${table.padEnd(9)} ${String(want.length).padStart(5)} rows · missing ${missing.length} · different ${changed.length}`)
}

// ── Files the copied rows point at ──
const keys = new Set<string>()
for (const p of plan.photos) keys.add(p.storage_key as string).add(p.thumb_key as string)
for (const t of plan.takes) if (t.video_key) keys.add(t.video_key as string)
for (const t of plan.templates) keys.add(t.overlay_key as string)

const dstHas = new Set<string>()
for (const prefix of ['sessions/', 'templates/']) for (const k of await dstStore.list(prefix)) dstHas.add(k)

let copied = 0
let bytes = 0
let missingInSource = 0
const failed: string[] = []
const todo = [...keys].filter((k) => !dstHas.has(k))
if (!checkOnly) {
  await pool(todo, 6, async (key) => {
    try {
      const res = await srcStore.get(key)
      if (!res) {
        missingInSource++
        return
      }
      const body = await res.blob()
      await dstStore.put(key, body, res.headers.get('content-type') || 'application/octet-stream')
      copied++
      bytes += body.size
      if (copied % 50 === 0) console.log(`  … ${copied} files`)
    } catch (e) {
      failed.push(`${key}: ${e instanceof Error ? e.message : e}`)
    }
  })
}

// Check every file: present in the target with the same size as in the source
let sizeMismatch = 0
let notInTarget = 0
let goneFromSource = 0
await pool([...keys], 8, async (key) => {
  const [a, b] = await Promise.all([size(srcStore, key), size(dstStore, key)])
  if (a === null) goneFromSource++
  else if (b === null) notInTarget++
  else if (a !== b) sizeMismatch++
})
problems += notInTarget + sizeMismatch + failed.length

console.log(`files     ${String(keys.size).padStart(5)} · ${checkOnly ? `would copy ${todo.length}` : `copied ${copied} (${(bytes / 1048576).toFixed(1)} MB)`}` +
  ` · not in target ${notInTarget} · different size ${sizeMismatch}` + (goneFromSource ? ` · not in source either ${goneFromSource}` : ''))
for (const f of failed.slice(0, 20)) console.log(`  ✗ ${f}`)
if (missingInSource && !checkOnly) console.log(`  ${missingInSource} file(s) a row points at are missing in the source too (left as they were)`)
console.log(problems ? `\n${problems} problem(s): run again, then --check.` : '\nEverything is in the target.')
process.exit(problems ? 1 : 0)
