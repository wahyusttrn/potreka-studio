// pnpm test:isolation: proves one studio can't see or change another studio's things, through the
// database (with each login's own token) and through every admin API route.
// Creates its own studios, logins, sessions, files and frames, and deletes them all at the end.
//
// Runs only when .env has ISOLATION_TEST_PROJECT=<project ref> matching SUPABASE_URL, a marker that is
// set on test projects only (never on Vercel), so it can't run against production by accident.
import { createClient } from '@supabase/supabase-js'
import { createServer } from 'vite'

const env = process.env as Record<string, string | undefined>
const ref = env.ISOLATION_TEST_PROJECT
if (!ref || !env.SUPABASE_URL || new URL(env.SUPABASE_URL).hostname !== `${ref}.supabase.co`) {
  console.error('Refusing to run: set ISOLATION_TEST_PROJECT=<project ref> in .env, matching SUPABASE_URL (test projects only).')
  process.exit(2)
}
const URL_ = env.SUPABASE_URL
const ANON = env.VITE_SUPABASE_ANON_KEY!
const noSession = { auth: { persistSession: false, autoRefreshToken: false } }
const sb = createClient(URL_, env.SUPABASE_SERVICE_ROLE_KEY!, noSession)
const asToken = (token: string) => createClient(URL_, ANON, { ...noSession, global: { headers: { Authorization: `Bearer ${token}` } } })

// server/app.ts imports with .js extensions (for Vercel); Vite resolves them like `pnpm dev` does.
const vite = await createServer({ configFile: false, appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false } })
const { handleApi } = (await vite.ssrLoadModule('/server/app.ts')) as typeof import('../server/app.ts')
const { createStorage } = (await vite.ssrLoadModule('/server/storage.ts')) as typeof import('../server/storage.ts')
const store = createStorage(env, sb, 'photos')

const run = Math.random().toString(36).slice(2, 8)
const email = (who: string) => `iso-${who}-${run}@example.com`
const apiEnv = { ...env, PLATFORM_ADMIN_EMAILS: email('platform'), PURGE_GRACE_DAYS: '36500' } // purge touches nothing real

let passed = 0
const failures: string[] = []
function check(name: string, ok: boolean, detail = '') {
  if (ok) passed++
  else failures.push(`${name}${detail ? ` (${detail})` : ''}`)
}

async function api(method: string, path: string, token?: string, body?: FormData | object) {
  const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {}
  let payload: BodyInit | undefined
  if (body instanceof FormData) payload = body
  else if (body) {
    payload = JSON.stringify(body)
    headers['content-type'] = 'application/json'
  }
  const res = await handleApi(new Request(`http://test${path}`, { method, headers, body: payload }), apiEnv)
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null
  return { status: res.status, data }
}

const jpeg = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' })
function photoForm(kind: string, extra: Record<string, string> = {}) {
  const f = new FormData()
  f.set('full', jpeg(), 'f.jpg')
  f.set('thumb', jpeg(), 't.jpg')
  f.set('kind', kind)
  f.set('width', '100')
  f.set('height', '100')
  for (const [k, v] of Object.entries(extra)) f.set(k, v)
  return f
}
function templateForm(kind: 'photo' | 'flipbook') {
  const f = new FormData()
  f.set('overlay', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), 'o.png')
  f.set('name', `iso ${kind} ${run}`)
  f.set('kind', kind)
  f.set('width', '300')
  f.set('height', '200')
  f.set('slots', JSON.stringify([{ x: 10, y: 10, w: 100, h: 100 }]))
  return f
}
const one = async <T>(q: PromiseLike<{ data: T; error: unknown }>) => {
  const { data, error } = await q
  if (error) throw error
  return data
}

const made = { users: [] as string[], studios: [] as string[], sessions: [] as string[], templates: [] as string[] }

async function login(who: string, studioId?: string) {
  const password = crypto.randomUUID()
  const { data, error } = await sb.auth.admin.createUser({ email: email(who), password, email_confirm: true })
  if (error) throw error
  made.users.push(data.user.id)
  if (studioId) await one(sb.from('studio_logins').insert({ user_id: data.user.id, studio_id: studioId, must_change_password: false }))
  return { id: data.user.id, token: await signIn(email(who), password) }
}

async function signIn(address: string, password: string) {
  const { data, error } = await createClient(URL_, ANON, noSession).auth.signInWithPassword({ email: address, password })
  if (error) throw error
  return data.session!.access_token
}

try {
  // ── Setup ──
  const studios = await one(sb.from('studios').insert([{ name: `ISO A ${run}` }, { name: `ISO B ${run}` }]).select())
  const [A, B] = studios.map((s) => s.id as string)
  made.studios.push(A, B)
  const a = await login('a', A)
  const b = await login('b', B)
  const none = await login('none')
  const platform = await login('platform')
  const sessions = await one(
    sb.from('sessions').insert([
      { studio_id: A, slug: `isoa${run}`, name: 'iso A' },
      { studio_id: B, slug: `isob${run}`, name: 'iso B' },
    ]).select(),
  )
  const [sA, sB] = sessions.map((s) => s.id as string)
  made.sessions.push(sA, sB)
  const potrekaPhoto = (await one(sb.from('templates').select('id').is('studio_id', null).eq('kind', 'photo').limit(1)))[0]?.id
  const potrekaBook = (await one(sb.from('templates').select('id').is('studio_id', null).eq('kind', 'flipbook').limit(1)))[0]?.id
  if (!potrekaPhoto || !potrekaBook) throw new Error('Needs at least one Potreka photo frame and flipbook design in the project')

  // B's things, made through the API as B (also proves a studio can use its own routes)
  const pB = await api('POST', `/api/admin/sessions/${sB}/photos`, b.token, photoForm('raw'))
  const tB = await api('POST', `/api/admin/sessions/${sB}/takes`, b.token, { fps: 12, source_name: 'iso.mov' })
  const fB = await api('POST', `/api/admin/sessions/${sB}/photos`, b.token, photoForm('frame', { take_id: tB.data?.id, frame_index: '0' }))
  const vf = new FormData()
  vf.set('video', new Blob([new Uint8Array(16)], { type: 'video/mp4' }), 'v.mp4')
  const vB = await api('POST', `/api/admin/takes/${tB.data?.id}/video`, b.token, vf)
  const tplB = await api('POST', '/api/admin/templates', b.token, templateForm('photo'))
  const designB = await api('POST', '/api/admin/templates', b.token, templateForm('flipbook'))
  made.templates.push(tplB.data?.id, designB.data?.id)
  check('B can use its own routes', [pB, tB, fB, tplB, designB].every((r) => r.status === 201) && vB.status === 200,
    [pB, tB, fB, vB, tplB, designB].map((r) => r.status).join(','))
  const photoB = pB.data.id as string
  const takeB = tB.data.id as string
  const pA = await api('POST', `/api/admin/sessions/${sA}/photos`, a.token, photoForm('raw'))
  const tA = await api('POST', `/api/admin/sessions/${sA}/takes`, a.token, { fps: 12, source_name: 'iso.mov' })
  check('A can use its own routes', pA.status === 201 && tA.status === 201)
  const tplOwnB = await one(sb.from('templates').select('studio_id').eq('id', tplB.data.id).single())
  check('a new frame belongs to the studio that made it', tplOwnB.studio_id === B)

  // ── Database, as studio A's login ──
  const dbA = asToken(a.token)
  const seen = (await one(dbA.from('sessions').select('id'))).map((r) => r.id)
  check('A sees its own session', seen.includes(sA))
  check("A can't read B's session", !seen.includes(sB))
  check("A can't read B's photos", (await one(dbA.from('photos').select('id').eq('session_id', sB))).length === 0)
  check("A can't read B's takes", (await one(dbA.from('takes').select('id').eq('session_id', sB))).length === 0)
  const tplSeen = (await one(dbA.from('templates').select('id'))).map((r) => r.id)
  check('A sees Potreka frames', tplSeen.includes(potrekaPhoto) && tplSeen.includes(potrekaBook))
  check("A can't read B's frames", !tplSeen.includes(tplB.data.id) && !tplSeen.includes(designB.data.id))
  const studioSeen = (await one(dbA.from('studios').select('id'))).map((r) => r.id)
  check('A sees only its own studio', studioSeen.length === 1 && studioSeen[0] === A)
  const loginsSeen = await one(dbA.from('studio_logins').select('user_id, studio_id'))
  check('A sees only its own login row', loginsSeen.length === 1 && loginsSeen[0].user_id === a.id)

  const insB = await dbA.from('sessions').insert({ slug: `isox${run}`, name: 'x', studio_id: B }).select()
  check("A can't add a session to B", !!insB.error)
  // Since phase 5 sessions are made through the API (plan limits), never straight in the database
  const insOwn = await dbA.from('sessions').insert({ slug: `isoy${run}`, name: 'y' }).select().single()
  if (insOwn.data) made.sessions.push(insOwn.data.id)
  check("logins can't add sessions directly", !!insOwn.error)
  const updB = await dbA.from('sessions').update({ name: 'hacked' }).eq('id', sB).select()
  const nameB = (await one(sb.from('sessions').select('name').eq('id', sB).single())).name
  check("A can't rename B's session", (updB.data ?? []).length === 0 && nameB === 'iso B')
  check("A can't move its session to B", !!(await dbA.from('sessions').update({ studio_id: B }).eq('id', sA)).error)
  check("A can't mark a session purged", !!(await dbA.from('sessions').update({ purged_at: new Date().toISOString() }).eq('id', sA)).error)
  const renameDirect = await dbA.from('sessions').update({ name: 'iso A2' }).eq('id', sA)
  check("logins can't rename sessions directly", !!renameDirect.error && (await one(sb.from('sessions').select('name').eq('id', sA).single())).name === 'iso A')
  check("logins can't extend sessions directly", !!(await dbA.from('sessions').update({ expires_at: '2099-01-01' }).eq('id', sA)).error)
  for (const tbl of ['subscriptions', 'payments', 'subscription_events']) {
    const r = await dbA.from(tbl).select('*')
    check(`A can't read ${tbl}`, !!r.error || (r.data ?? []).length === 0)
  }
  const selfUpgrade = await dbA.from('subscriptions').update({ plan: 'pro' }).eq('studio_id', A).select()
  check("A can't change its own plan", !!selfUpgrade.error || (selfUpgrade.data ?? []).length === 0)
  await dbA.from('sessions').delete().eq('id', sA)
  await dbA.from('sessions').delete().eq('id', sB)
  const stillThere = await one(sb.from('sessions').select('id').in('id', [sA, sB]))
  check("logins can't delete sessions directly (files would be left behind)", stillThere.length === 2)
  check("A can't add photos", !!(await dbA.from('photos').insert({ session_id: sA, kind: 'raw', storage_key: 'x', thumb_key: 'x', width: 1, height: 1 })).error)
  check("A can't add takes", !!(await dbA.from('takes').insert({ session_id: sA, fps: 12 })).error)
  check("A can't add frames directly", !!(await dbA.from('templates').insert({ name: 'x', width: 1, height: 1, overlay_key: 'x' })).error)
  check("A can't change a Potreka frame", !!(await dbA.from('templates').update({ name: 'x' }).eq('id', potrekaPhoto)).error)
  check("A can't delete a Potreka frame", !!(await dbA.from('templates').delete().eq('id', potrekaPhoto)).error)
  check("A can't change its studio row", !!(await dbA.from('studios').update({ name: 'x' }).eq('id', A)).error)
  check("A can't link itself to B", !!(await dbA.from('studio_logins').update({ studio_id: B }).eq('user_id', a.id)).error)
  check("A can't add a login to B", !!(await dbA.from('studio_logins').insert({ user_id: a.id, studio_id: B })).error)

  for (const [who, token] of [['the platform admin', platform.token], ['a login with no studio', none.token]] as const) {
    const c = asToken(token)
    const counts = await Promise.all(['sessions', 'templates', 'studios', 'photos', 'takes'].map(async (t) => (await one(c.from(t).select('id'))).length))
    check(`${who} reads nothing from the database`, counts.every((n) => n === 0), counts.join(','))
  }
  const anon = createClient(URL_, ANON, noSession)
  for (const t of ['sessions', 'templates', 'studios', 'studio_logins', 'photos', 'takes']) {
    const r = await anon.from(t).select('id')
    check(`anonymous can't read ${t}`, !!r.error || (r.data ?? []).length === 0)
  }

  // ── Rules that hold even for the service role (triggers) ──
  check('a session can never move studio', !!(await sb.from('sessions').update({ studio_id: B }).eq('id', sA)).error)
  const badPhoto = await sb.from('photos').insert({ session_id: sA, kind: 'framed', storage_key: 'x', thumb_key: 'x', width: 1, height: 1, template_id: tplB.data.id })
  check("a photo can't use another studio's frame", !!badPhoto.error)
  check("a flipbook can't use another studio's design", !!(await sb.from('takes').update({ design_template_id: designB.data.id }).eq('id', tA.data.id)).error)

  // ── API: who may call what ──
  const adminPath = `/api/admin/sessions/${sA}/takes`
  check('admin route without login → 401', (await api('POST', adminPath, undefined, { fps: 12 })).status === 401)
  check('admin route with a bad token → 401', (await api('POST', adminPath, 'nope', { fps: 12 })).status === 401)
  check('login without a studio → 403', (await api('POST', adminPath, none.token, { fps: 12 })).status === 403)
  check('platform admin on a studio route → 403', (await api('POST', adminPath, platform.token, { fps: 12 })).status === 403)
  check('studio can’t run purge → 403', (await api('POST', '/api/admin/purge', a.token)).status === 403)
  check('login without a studio can’t run purge → 403', (await api('POST', '/api/admin/purge', none.token)).status === 403)
  check('platform admin can run purge', (await api('POST', '/api/admin/purge', platform.token)).status === 200)
  check('malformed id → 404, not 500', (await api('DELETE', `/api/admin/photos/${'-'.repeat(36)}`, a.token)).status === 404)

  // ── API: studio A against B's things — all 404, nothing changes ──
  const fv = new FormData()
  fv.set('video', new Blob([new Uint8Array(16)], { type: 'video/mp4' }), 'v.mp4')
  const attempts: [string, string, FormData | object | undefined][] = [
    ['GET', `/api/admin/photos/${photoB}/full`, undefined],
    ['GET', `/api/admin/photos/${photoB}/thumb`, undefined],
    ['DELETE', `/api/admin/photos/${photoB}`, undefined],
    ['POST', `/api/admin/sessions/${sB}/photos`, photoForm('raw')],
    ['POST', `/api/admin/sessions/${sB}/takes`, { fps: 12 }],
    ['PATCH', `/api/admin/takes/${takeB}`, { cover: null }],
    ['POST', `/api/admin/takes/${takeB}/video`, fv],
    ['GET', `/api/admin/takes/${takeB}/video`, undefined],
    ['DELETE', `/api/admin/takes/${takeB}`, undefined],
    ['DELETE', `/api/admin/sessions/${sB}`, undefined],
    ['DELETE', `/api/admin/templates/${tplB.data.id}`, undefined],
    ['PATCH', `/api/admin/sessions/${sB}`, { name: 'hacked' }],
    ['PATCH', `/api/admin/sessions/${sB}`, { extend: true }],
  ]
  for (const [method, path, body] of attempts) {
    const r = await api(method, path, a.token, body)
    check(`A: ${method} ${path.replace(/[0-9a-f-]{36}/g, ':id')} on B's item → 404`, r.status === 404, String(r.status))
  }
  check("B's photo file is untouched", (await api('GET', `/api/admin/photos/${photoB}/full`, b.token)).status === 200)
  check("B's video is untouched", (await api('GET', `/api/admin/takes/${takeB}/video`, b.token)).status === 200)
  const bLeft = await Promise.all([
    one(sb.from('sessions').select('id').eq('id', sB)),
    one(sb.from('photos').select('id').eq('session_id', sB)),
    one(sb.from('takes').select('id, video_key').eq('id', takeB)),
    one(sb.from('templates').select('id').in('id', [tplB.data.id, designB.data.id])),
  ])
  check("B's rows are untouched", bLeft[0].length === 1 && bLeft[1].length === 2 && !!bLeft[2][0]?.video_key && bLeft[3].length === 2,
    bLeft.map((x) => x.length).join(','))

  // ── API: frames ──
  const withB = await api('POST', `/api/admin/sessions/${sA}/photos`, a.token, photoForm('framed', { template_id: tplB.data.id }))
  check("A can't frame a photo with B's frame", withB.status === 400, String(withB.status))
  const withBook = await api('POST', `/api/admin/sessions/${sA}/photos`, a.token, photoForm('framed', { template_id: potrekaBook }))
  check('a photo frame must be a photo frame', withBook.status === 400, String(withBook.status))
  const withPotreka = await api('POST', `/api/admin/sessions/${sA}/photos`, a.token, photoForm('framed', { template_id: potrekaPhoto }))
  check('A can frame a photo with a Potreka frame', withPotreka.status === 201, String(withPotreka.status))
  const designFromB = await api('PATCH', `/api/admin/takes/${tA.data.id}`, a.token, { design_template_id: designB.data.id })
  check("A can't use B's flipbook design", designFromB.status === 400, String(designFromB.status))
  const designPotreka = await api('PATCH', `/api/admin/takes/${tA.data.id}`, a.token, { design_template_id: potrekaBook })
  check('A can use a Potreka flipbook design', designPotreka.status === 200, String(designPotreka.status))
  check("A can't delete a Potreka frame (API)", (await api('DELETE', `/api/admin/templates/${potrekaPhoto}`, a.token)).status === 403)
  const ownTpl = await api('POST', '/api/admin/templates', a.token, templateForm('photo'))
  if (ownTpl.data?.id) made.templates.push(ownTpl.data.id)
  check('A can delete its own frame', ownTpl.status === 201 && (await api('DELETE', `/api/admin/templates/${ownTpl.data.id}`, a.token)).status === 200)

  // ── Studio settings: always the login's own studio ──
  const patched = await api('PATCH', '/api/admin/studio', a.token, {
    id: B, // ignored: the studio comes from the login
    name: `ISO A2 ${run}`,
    accent: '#7A4B2A',
    whatsapp: '0812 3456 7890',
    session_days: 14,
  })
  check('A can change its studio settings', patched.status === 200 && patched.data?.id === A, String(patched.status))
  check('settings are cleaned up (colour lowercase, 08… → 628…)', patched.data?.accent === '#7a4b2a' && patched.data?.whatsapp === '6281234567890')
  const studioB = await one(sb.from('studios').select('name, accent, whatsapp, session_days').eq('id', B).single())
  check("B's studio is untouched by A's settings", studioB.name === `ISO B ${run}` && !studioB.accent && !studioB.whatsapp && studioB.session_days === 10)
  check("A's login can't write the studios table directly", !!(await dbA.from('studios').update({ name: 'x' }).eq('id', A).select()).error ||
    (await one(sb.from('studios').select('name').eq('id', A).single())).name === `ISO A2 ${run}`)
  for (const [what, body] of [['colour', { accent: 'red' }], ['link days', { session_days: 0 }], ['WhatsApp', { whatsapp: '0812' }], ['name', { name: ' ' }]] as const) {
    const r = await api('PATCH', '/api/admin/studio', a.token, body)
    check(`invalid ${what} → 400`, r.status === 400, String(r.status))
  }
  check('platform admin has no studio settings → 403', (await api('PATCH', '/api/admin/studio', platform.token, { name: 'x' })).status === 403)
  check('login without a studio has no studio settings → 403', (await api('PATCH', '/api/admin/studio', none.token, { name: 'x' })).status === 403)

  const lf = new FormData()
  lf.set('logo', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), 'logo.png')
  const logoA = await api('PUT', '/api/admin/studio/logo', a.token, lf)
  check("A's logo is stored under A's studio", logoA.status === 200 && String(logoA.data?.logo_key).startsWith(`studios/${A}/`), String(logoA.status))
  check("A's logo is public", (await api('GET', `/api/public/studios/${A}/logo`)).status === 200)
  check('a studio without a logo → 404', (await api('GET', `/api/public/studios/${B}/logo`)).status === 404)
  const galA = await api('GET', `/api/public/sessions/isoa${run}`)
  const galB = await api('GET', `/api/public/sessions/isob${run}`)
  check("each gallery shows its own studio", galA.data?.studio?.name === `ISO A2 ${run}` && galA.data?.studio?.whatsapp === '6281234567890' &&
    !!galA.data?.studio?.logo && galB.data?.studio?.name === `ISO B ${run}` && galB.data?.studio?.logo === null)
  const noLogo = await api('DELETE', '/api/admin/studio/logo', a.token)
  check('removing the logo deletes its file', noLogo.status === 200 && noLogo.data?.logo_key === null && (await store.list(`studios/${A}/`)).length === 0)

  // ── Logins and the platform admin (phase 4) ──
  const meA = await api('GET', '/api/me', a.token)
  check('/api/me: a studio login gets its studio', meA.status === 200 && meA.data?.studio_id === A && meA.data?.platform === false && meA.data?.must_change_password === false)
  const meP = await api('GET', '/api/me', platform.token)
  check('/api/me: the platform admin has no studio', meP.data?.platform === true && meP.data?.studio_id === null)
  check('/api/me needs a login', (await api('GET', '/api/me')).status === 401)
  const fakeId = crypto.randomUUID()
  const platformCalls: [string, string, object | undefined][] = [
    ['GET', '/api/platform/studios', undefined],
    ['POST', '/api/platform/studios', { name: 'x', email: email('x'), password: 'abcdefgh1' }],
    ['GET', `/api/platform/studios/${A}`, undefined],
    ['PATCH', `/api/platform/studios/${A}`, { name: 'x' }],
    ['POST', `/api/platform/studios/${B}/password`, { password: 'abcdefgh1' }],
    ['PATCH', `/api/platform/studios/${A}/subscription`, { plan: 'pro' }],
    ['POST', `/api/platform/studios/${A}/payments`, { amount_idr: 1, method: 'qris' }],
    ['POST', `/api/platform/studios/${A}/pause`, { until: '2099-01-01' }],
    ['POST', `/api/platform/studios/${B}/suspend`, {}],
    ['POST', `/api/platform/studios/${B}/close`, {}],
  ]
  for (const [method, path, body] of platformCalls) {
    const label = `${method} ${path.replace(/[0-9a-f-]{36}/g, ':id')}`
    check(`studio login: ${label} → 403`, (await api(method, path, a.token, body)).status === 403)
    check(`login without a studio: ${label} → 403`, (await api(method, path, none.token, body)).status === 403)
    check(`no login: ${label} → 401`, (await api(method, path, undefined, body)).status === 401)
  }
  check("B's password wasn't reset by those calls", (await api('GET', '/api/me', b.token)).data?.must_change_password === false)

  const list = await api('GET', '/api/platform/studios', platform.token)
  const listA = (list.data ?? []).find((x: { id: string }) => x.id === A)
  const listB = (list.data ?? []).find((x: { id: string }) => x.id === B)
  check('platform admin lists studios with login and usage', list.status === 200 && listA?.login?.email === email('a') &&
    listA?.usage?.sessions_total === 1 && listA?.usage?.sessions_month === 1 && listB?.usage?.own_frames === 2,
    JSON.stringify({ a: listA?.usage, b: listB?.usage }))
  check('unknown studio → 404', (await api('GET', `/api/platform/studios/${fakeId}`, platform.token)).status === 404)

  const newEmail = email('new')
  const temp1 = `Temp1-${run}-x`
  const created = await api('POST', '/api/platform/studios', platform.token, { name: `ISO C ${run}`, email: newEmail, password: temp1 })
  const C = created.data?.id as string
  if (C) made.studios.push(C)
  const cLogin = C ? await one(sb.from('studio_logins').select('user_id, must_change_password').eq('studio_id', C)) : []
  if (cLogin[0]) made.users.push(cLogin[0].user_id)
  check('platform admin creates a studio with its login', created.status === 201 && created.data?.login?.email === newEmail &&
    cLogin[0]?.must_change_password === true, String(created.status))
  check('the same email twice → 409', (await api('POST', '/api/platform/studios', platform.token, { name: `ISO D ${run}`, email: newEmail, password: temp1 })).status === 409)
  check('a failed create leaves no studio behind', (await one(sb.from('studios').select('id').eq('name', `ISO D ${run}`))).length === 0)
  check('invalid email → 400', (await api('POST', '/api/platform/studios', platform.token, { name: 'x', email: 'nope', password: temp1 })).status === 400)
  check('short temporary password → 400', (await api('POST', '/api/platform/studios', platform.token, { name: 'x', email: email('y'), password: 'short' })).status === 400)

  let cToken = await signIn(newEmail, temp1)
  check('a temporary password only opens the password step', (await api('PATCH', '/api/admin/studio', cToken, { name: 'x' })).status === 403)
  check('/api/me says to choose a password', (await api('GET', '/api/me', cToken)).data?.must_change_password === true)
  check('too short own password → 400', (await api('POST', '/api/me/password', cToken, { password: 'short' })).status === 400)
  const own = `Own-${run}-password`
  const changed = await api('POST', '/api/me/password', cToken, { password: own })
  const flag = C ? (await one(sb.from('studio_logins').select('must_change_password').eq('studio_id', C)))[0]?.must_change_password : null
  check('the studio chooses its own password', changed.status === 200 && flag === false, String(changed.status))
  check('changing the password signs the old token out', (await api('GET', '/api/me', cToken)).status === 401)
  cToken = await signIn(newEmail, own)
  const renamedOwn = await api('PATCH', '/api/admin/studio', cToken, { name: `ISO C2 ${run}` })
  check('with its own password the studio routes open (own studio only)', renamedOwn.status === 200 && renamedOwn.data?.id === C)

  const temp2 = `Temp2-${run}-x`
  const reset = await api('POST', `/api/platform/studios/${C}/password`, platform.token, { password: temp2 })
  check('a reset sets a temporary password again', reset.status === 200 && reset.data?.login?.must_change_password === true)
  check('a reset signs the studio out', (await api('GET', '/api/me', cToken)).status === 401)
  check("the old password doesn't work after a reset", await signIn(newEmail, own).then(() => false, () => true))
  check('after a reset only the password step is open', (await api('PATCH', '/api/admin/studio', await signIn(newEmail, temp2), { name: 'x' })).status === 403)
  const renamed = await api('PATCH', `/api/platform/studios/${C}`, platform.token, { name: `ISO C3 ${run}` })
  check('platform admin renames a studio', renamed.status === 200 && renamed.data?.name === `ISO C3 ${run}`)
  check('renaming an unknown studio → 404', (await api('PATCH', `/api/platform/studios/${fakeId}`, platform.token, { name: 'x' })).status === 404)
  check('resetting a studio without a login → 404', (await api('POST', `/api/platform/studios/${fakeId}/password`, platform.token, { password: temp2 })).status === 404)

  // ── Plans and account status (phase 5) ──
  const DAY = 86_400_000
  const iso = (ms: number) => new Date(ms).toISOString()
  const setSub = (patch: Record<string, unknown>) => one(sb.from('subscriptions').update(patch).eq('studio_id', A).select('studio_id'))
  const fresh = { plan: 'studio', cycle: 'month', price_idr: 299000, trial_ends_at: null, paid_until: iso(Date.now() + 20 * DAY),
    paused_at: null, pause_until: null, suspended_at: null, cancelled_at: null, overrides: {} }
  const subC = await one(sb.from('subscriptions').select('plan, trial_ends_at').eq('studio_id', C))
  check('a new studio starts a 14-day Studio trial', subC[0]?.plan === 'studio' && Date.parse(subC[0]?.trial_ends_at) > Date.now() + 13 * DAY)
  const planA = await api('GET', '/api/admin/plan', a.token)
  check('studio sees its plan summary (trial, Studio limits)', planA.status === 200 && planA.data?.status === 'trial' && planA.data?.limits?.flipbook === true && !('price_idr' in (planA.data ?? {})))

  const madeA = await api('POST', '/api/admin/sessions', a.token, { name: 'iso API' })
  if (madeA.data?.id) made.sessions.push(madeA.data.id)
  const daysA = (Date.parse(madeA.data?.expires_at) - Date.now()) / DAY
  check('A creates a session through the API; it belongs to A', madeA.status === 201 && madeA.data?.studio_id === A && /^[A-Za-z0-9]{10}$/.test(madeA.data?.slug))
  check('its link follows the studio setting (14 days)', daysA > 13.9 && daysA < 14.1, daysA.toFixed(2))
  check('A renames its session through the API', (await api('PATCH', `/api/admin/sessions/${sA}`, a.token, { name: 'iso A3' })).data?.name === 'iso A3')
  const beforeExt = (await one(sb.from('sessions').select('expires_at').eq('id', sA).single())).expires_at
  const ext = await api('PATCH', `/api/admin/sessions/${sA}`, a.token, { extend: true })
  check('+30 days through the API', ext.status === 200 && Math.round((Date.parse(ext.data?.expires_at) - Math.max(Date.now(), Date.parse(beforeExt))) / DAY) === 30)

  // View only: look, download, extend and delete; nothing new
  await setSub({ ...fresh, paid_until: null, trial_ends_at: iso(Date.now() - DAY) })
  const vo = (r: { status: number; data: { code?: string } | null }) => r.status === 403 && r.data?.code === 'view_only'
  check('view only: no new session', vo(await api('POST', '/api/admin/sessions', a.token, { name: 'x' })))
  check('view only: no upload', vo(await api('POST', `/api/admin/sessions/${sA}/photos`, a.token, photoForm('raw'))))
  check('view only: no flipbook', vo(await api('POST', `/api/admin/sessions/${sA}/takes`, a.token, { fps: 12 })))
  check('view only: no new frame', vo(await api('POST', '/api/admin/templates', a.token, templateForm('photo'))))
  check('view only: can still extend', (await api('PATCH', `/api/admin/sessions/${sA}`, a.token, { extend: true })).status === 200)
  check('view only: can still download', (await api('GET', `/api/admin/photos/${pA.data.id}/full`, a.token)).status === 200)
  check('view only: can still delete', (await api('DELETE', `/api/admin/photos/${withPotreka.data.id}`, a.token)).status === 200)
  check("view only: customers' gallery still works", (await api('GET', `/api/public/sessions/isoa${run}`)).data?.status === 'ok')
  // Paused: same as view only
  await setSub({ ...fresh, paused_at: iso(Date.now() - DAY), pause_until: iso(Date.now() + 20 * DAY) })
  const pz = await api('POST', `/api/admin/sessions/${sA}/photos`, a.token, photoForm('raw'))
  check('paused: no upload (code paused)', pz.status === 403 && pz.data?.code === 'paused')
  // Due: still works
  await setSub({ ...fresh, paid_until: iso(Date.now() - 2 * DAY) })
  const dueUp = await api('POST', `/api/admin/sessions/${sA}/photos`, a.token, photoForm('raw'))
  check('payment due: everything still works', dueUp.status === 201, String(dueUp.status))

  // Starter: plan limits
  await setSub({ ...fresh, plan: 'starter', price_idr: 149000 })
  const nf = await api('POST', `/api/admin/sessions/${sA}/takes`, a.token, { fps: 12 })
  check('Starter: no flipbook', nf.status === 403 && nf.data?.code === 'no_flipbook')
  const nfr = await api('POST', `/api/admin/sessions/${sA}/photos`, a.token, photoForm('frame', { take_id: tA.data.id, frame_index: '1' }))
  check('Starter: no flipbook pages either', nfr.status === 403 && nfr.data?.code === 'no_flipbook')
  check('Starter: no flipbook design', (await api('POST', '/api/admin/templates', a.token, templateForm('flipbook'))).data?.code === 'no_flipbook')
  check('Starter: own colour refused', (await api('PATCH', '/api/admin/studio', a.token, { accent: '#112233' })).data?.code === 'no_accent')
  check('Starter: removing the colour is fine', (await api('PATCH', '/api/admin/studio', a.token, { accent: null })).status === 200)
  check('Starter: links up to 10 days', (await api('PATCH', '/api/admin/studio', a.token, { session_days: 20 })).data?.code === 'link_days')
  const shortLink = await api('POST', '/api/admin/sessions', a.token, { name: 'iso starter' })
  if (shortLink.data?.id) made.sessions.push(shortLink.data.id)
  const shortDays = (Date.parse(shortLink.data?.expires_at) - Date.now()) / DAY
  check('Starter: a new link is capped at 10 days (setting says 14)', shortLink.status === 201 && shortDays > 9.9 && shortDays < 10.1, shortDays.toFixed(2))
  for (let i = 0; i < 3; i++) {
    const r = await api('POST', '/api/admin/templates', a.token, templateForm('photo'))
    if (r.data?.id) made.templates.push(r.data.id)
  }
  const fourth = await api('POST', '/api/admin/templates', a.token, templateForm('photo'))
  if (fourth.data?.id) made.templates.push(fourth.data.id)
  check('Starter: 3 own frames, the 4th is refused', fourth.status === 403 && fourth.data?.code === 'frame_limit', String(fourth.status))
  await sb.from('studios').update({ accent: '#7a4b2a' }).eq('id', A)
  check("Starter: the gallery doesn't use a saved colour", (await api('GET', `/api/public/sessions/isoa${run}`)).data?.studio?.accent === null)
  // A deal switches single things on
  await setSub({ ...fresh, plan: 'starter', overrides: { flipbook: true } })
  const dealTake = await api('POST', `/api/admin/sessions/${sA}/takes`, a.token, { fps: 12 })
  check('a deal can switch flipbook on for Starter', dealTake.status === 201, String(dealTake.status))
  // Session limit: only double the limit blocks
  const monthCount = (await one(sb.from('sessions').select('id').eq('studio_id', A))).length
  await setSub({ ...fresh, overrides: { sessions: monthCount } })
  const over = await api('POST', '/api/admin/sessions', a.token, { name: 'iso over' })
  if (over.data?.id) made.sessions.push(over.data.id)
  check('over the session limit: still works', over.status === 201, String(over.status))
  await setSub({ ...fresh, overrides: { sessions: Math.floor((monthCount + 1) / 2) } })
  const blocked = await api('POST', '/api/admin/sessions', a.token, { name: 'iso blocked' })
  if (blocked.data?.id) made.sessions.push(blocked.data.id)
  check('at double the limit: new sessions stop', blocked.status === 403 && blocked.data?.code === 'session_limit', String(blocked.status))
  // Pro: colour back, Potreka footer off
  await setSub({ ...fresh, plan: 'pro' })
  const proGallery = (await api('GET', `/api/public/sessions/isoa${run}`)).data
  check('Pro: gallery uses the colour and hides "Dibuat dengan Potreka"', proGallery?.studio?.accent === '#7a4b2a' && proGallery?.studio?.brand === false)
  check('Studio plan shows "Dibuat dengan Potreka"', (await api('GET', `/api/public/sessions/isob${run}`)).data?.studio?.brand === true)
  // Suspended: no login, galleries closed
  await setSub({ ...fresh, suspended_at: iso(Date.now()) })
  const susp = await api('GET', '/api/admin/plan', a.token)
  check('suspended: studio routes refused', susp.status === 403 && susp.data?.code === 'suspended')
  check('suspended: /api/me says blocked', (await api('GET', '/api/me', a.token)).data?.blocked === 'suspended')
  check('suspended: gallery closed', (await api('GET', `/api/public/sessions/isoa${run}`)).data?.status === 'expired')
  check('suspended: photos closed', (await api('GET', `/api/public/photos/${pA.data.id}/thumb`)).status === 410)
  // Closed: no login, galleries stay until their own date
  await setSub({ ...fresh, cancelled_at: iso(Date.now() - 1000) })
  check('closed: studio routes refused', (await api('POST', '/api/admin/sessions', a.token, { name: 'x' })).data?.code === 'closed')
  check('closed: gallery still open until its date', (await api('GET', `/api/public/sessions/isoa${run}`)).data?.status === 'ok')
  check('closed: photos still served', (await api('GET', `/api/public/photos/${pA.data.id}/thumb`)).status === 200)

  // ── Platform: payments, plan, deal, pause ──
  const P = (path: string, body: object = {}) => api('POST', `/api/platform/studios/${A}/${path}`, platform.token, body)
  await setSub({ ...fresh, paid_until: null, trial_ends_at: iso(Date.now() + 5 * DAY) })
  check('pause refused during a trial', (await P('pause', { until: '2099-01-01' })).status === 409)
  const pay = await P('payments', { amount_idr: 299000, method: 'qris', reference: 'iso' })
  const paidTo = Date.parse(pay.data?.subscription?.paid_until)
  check('recording a payment moves the paid date (after the trial, one month)', pay.status === 200 && paidTo > Date.now() + 33 * DAY && paidTo < Date.now() + 37 * DAY && pay.data?.status === 'active')
  check('the payment and history are listed', pay.data?.payments?.length === 1 && pay.data?.events?.[0]?.action === 'payment')
  check('a wrong payment method → 400', (await P('payments', { amount_idr: 1, method: 'gold' })).status === 400)
  const day = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10)
  check('a 10-day pause → 400', (await P('pause', { until: day(Date.now() + 10 * DAY) })).status === 400)
  check('a 95-day pause → 400', (await P('pause', { until: day(Date.now() + 95 * DAY) })).status === 400)
  const paused = await P('pause', { until: day(Date.now() + 30 * DAY) })
  const shifted = Date.parse(paused.data?.subscription?.paid_until) - paidTo
  check('a 30-day pause keeps the paid days (paid date +~30 days)', paused.data?.status === 'paused' && shifted > 29 * DAY && shifted < 31.5 * DAY, String(paused.status))
  const resumed = await P('resume')
  const back = Math.abs(Date.parse(resumed.data?.subscription?.paid_until) - paidTo)
  check('resuming early gives the unused days back', resumed.data?.status === 'active' && back < 1.1 * DAY, String(back / DAY))
  await sb.from('subscription_events').insert({ studio_id: A, action: 'pause', details: { days: 80 }, actor: 'iso' })
  check('at most 90 pause days in 12 months', (await P('pause', { until: day(Date.now() + 20 * DAY) })).status === 400)
  const toPro = await api('PATCH', `/api/platform/studios/${A}/subscription`, platform.token, { plan: 'pro', cycle: 'year' })
  check('changing plan takes that plan’s price', toPro.data?.subscription?.price_idr === 4990000 && toPro.data?.limits?.linkDays === 90)
  const founderDeal = await api('PATCH', `/api/platform/studios/${A}/subscription`, platform.token, {
    plan: 'studio', cycle: 'month', overrides: { price_idr: 200000, label: 'harga founder', until: '2099-12-31' },
  })
  check('a founder deal sets the price now', founderDeal.data?.price_now === 200000 && founderDeal.data?.subscription?.price_idr === 299000)
  check('an unknown deal field → 400', (await api('PATCH', `/api/platform/studios/${A}/subscription`, platform.token, { overrides: { free: true } })).status === 400)
  check('the studio sees the deal label, no price', (await api('GET', '/api/admin/plan', a.token)).data?.deal?.label === 'harga founder')
  const closedA = await P('close')
  check('platform closes and reopens a studio', closedA.data?.status === 'closed' && (await P('reopen')).data?.status === 'active')
  const suspB = await api('POST', `/api/platform/studios/${B}/suspend`, platform.token)
  check('platform suspends and lifts it', suspB.data?.status === 'suspended' && (await api('POST', `/api/platform/studios/${B}/unsuspend`, platform.token)).data?.status !== 'suspended')
} catch (e) {
  failures.push(`crashed: ${e instanceof Error ? e.message : JSON.stringify(e)}`)
} finally {
  // ── Clean up everything this run made ──
  // Every session of the test studios, also ones a broken API made without the test noticing
  if (made.studios.length) {
    for (const row of await one(sb.from('sessions').select('id').in('studio_id', made.studios))) {
      if (!made.sessions.includes(row.id)) made.sessions.push(row.id)
    }
  }
  const keys: string[] = []
  for (const id of made.sessions) keys.push(...(await store.list(`sessions/${id}/`)))
  for (const id of made.studios) keys.push(...(await store.list(`studios/${id}/`)))
  const tpls = made.templates.filter(Boolean)
  if (tpls.length) keys.push(...(await one(sb.from('templates').select('overlay_key').in('id', tpls))).map((t) => t.overlay_key))
  await store.remove(keys)
  if (made.sessions.length) await sb.from('sessions').delete().in('id', made.sessions)
  if (tpls.length) await sb.from('templates').delete().in('id', tpls)
  if (made.studios.length) await sb.from('studios').delete().in('id', made.studios)
  for (const id of made.users) await sb.auth.admin.deleteUser(id)
  let left = 0
  for (const id of made.sessions) left += (await store.list(`sessions/${id}/`)).length
  const rowsLeft = (await one(sb.from('studios').select('id').in('id', made.studios.length ? made.studios : [crypto.randomUUID()]))).length
  if (left || rowsLeft) failures.push(`cleanup left ${left} file(s) and ${rowsLeft} studio row(s)`)
  await vite.close()
}

console.log(`\nisolation: ${passed} passed, ${failures.length} failed`)
for (const f of failures) console.log(`  ✗ ${f}`)
process.exit(failures.length ? 1 : 0)
