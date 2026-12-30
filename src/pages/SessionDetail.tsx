import { useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { AdminImage } from '../components/AdminImage'
import { Composer } from '../components/Composer'
import { QrCode } from '../components/QrCode'
import { TakeCard } from '../components/TakeCard'
import { link as linkClass } from '../components/styles'
import { Button, Card, ErrorText, Spinner } from '../components/ui'
import { Uploader } from '../components/Uploader'
import { useAllowed } from '../components/useStudio'
import { VideoImporter } from '../components/VideoImporter'
import { adminApi } from '../lib/api'
import { downloadBlob } from '../lib/download'
import { shareSingles } from '../lib/share'
import { daysLeft, formatDate, publicLink } from '../lib/format'
import { ownFirst } from '../lib/frames'
import { EXTEND_DAYS, type Photo, type Session, type Take, type Template } from '../lib/shared'
import { supabase } from '../lib/supabase'
import { t } from '../lib/text'

export function SessionDetail() {
  const { id } = useParams() as { id: string }
  const allowed = useAllowed()
  const navigate = useNavigate()
  const [session, setSession] = useState<Session | null>(null)
  const [photos, setPhotos] = useState<Photo[]>([])
  const [templates, setTemplates] = useState<Template[]>([])
  const [takes, setTakes] = useState<Take[]>([])
  /** Video currently being turned into flipbook pages */
  const [importing, setImporting] = useState<File | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [showQr, setShowQr] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    Promise.all([
      supabase.from('sessions').select('*').eq('id', id).single(),
      supabase.from('photos').select('*').eq('session_id', id).order('created_at'),
      supabase.from('templates').select('*').order('created_at'),
      supabase.from('takes').select('*').eq('session_id', id).order('created_at'),
    ]).then(([s, p, t, k]) => {
      const err = s.error ?? p.error ?? t.error ?? k.error
      if (err) return setError(err)
      setSession(s.data)
      setPhotos(p.data ?? [])
      setTemplates(t.data ?? [])
      setTakes(k.data ?? [])
    })
  }, [id])

  if (error && !session) return <ErrorText error={error} />
  if (!session) return <Spinner />

  const link = publicLink(session.slug)
  const raw = photos.filter((p) => p.kind === 'raw')
  const framed = photos.filter((p) => p.kind === 'framed')
  const photoFrames = ownFirst(templates.filter((t) => t.kind === 'photo'))
  const flipbookDesigns = ownFirst(templates.filter((t) => t.kind === 'flipbook'))
  const replaceTake = (t: Take) => setTakes((all) => all.map((x) => (x.id === t.id ? t : x)))
  const framesOf = (takeId: string) =>
    photos.filter((p) => p.take_id === takeId).sort((a, b) => (a.frame_index ?? 0) - (b.frame_index ?? 0))
  const purged = !!session.purged_at

  async function extend() {
    if (!session) return
    try {
      setSession(await adminApi.extendSession(session.id))
    } catch (e) {
      setError(e)
    }
  }

  async function rename() {
    if (!session) return
    const name = window.prompt(t.session.renamePrompt, session.name)
    if (name === null) return
    try {
      setSession(await adminApi.renameSession(session.id, name.trim()))
    } catch (e) {
      setError(e)
    }
  }

  async function remove() {
    if (!session || !window.confirm(t.session.confirmDelete)) return
    try {
      await adminApi.deleteSession(session.id)
      navigate('/admin')
    } catch (e) {
      setError(e)
    }
  }

  async function removePhoto(p: Photo) {
    if (!window.confirm(t.session.confirmDeletePhoto)) return
    try {
      await adminApi.deletePhoto(p.id)
      setPhotos((all) => all.filter((x) => x.id !== p.id))
    } catch (e) {
      setError(e)
    }
  }

  async function removeTake(take: Take) {
    if (!window.confirm(t.session.confirmDeleteTake)) return
    try {
      await adminApi.deleteTake(take.id)
      setTakes((all) => all.filter((t) => t.id !== take.id))
      setPhotos((all) => all.filter((p) => p.take_id !== take.id))
    } catch (e) {
      setError(e)
    }
  }

  async function copy() {
    await navigator.clipboard.writeText(link)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const open = !purged && daysLeft(session.expires_at) > 0
  const created = formatDate(session.created_at)
  const until = formatDate(session.expires_at)

  // Layout from the approved mockup (Session detail · desktop). Rename/delete aren't in it, so they sit
  // quietly next to the back link; the big QR opens from the QR itself and the gallery from the link.
  return (
    <div className="mx-auto max-w-[1040px]">
      <div className="-mt-2 flex items-center gap-5 text-[15px] leading-[18px] font-semibold">
        <Link to="/admin" className={`${linkClass} mr-auto`}>
          {t.session.back}
        </Link>
        <button type="button" onClick={rename} className="text-muted hover:text-ink">
          {t.session.rename}
        </button>
        <button type="button" onClick={remove} className="text-danger hover:underline">
          {t.session.delete}
        </button>
      </div>
      <h1 className="font-display mt-3.5 text-[36px] leading-[42px] font-extrabold tracking-tight break-words sm:text-5xl sm:leading-[58px]">
        {session.name || t.session.untitled}
      </h1>
      <p className="mt-1 leading-[19px] text-muted">{open ? t.session.meta(created, until) : t.session.metaClosed(created, until)}</p>

      <ErrorText error={error} />

      <div className="mt-[31px] flex flex-col gap-5 rounded-xl bg-white p-5 ring-1 ring-line ring-inset sm:p-6 md:flex-row md:items-center md:gap-7">
        <button
          type="button"
          onClick={() => setShowQr(true)}
          title={t.session.showQrTitle}
          aria-label={t.session.showQr}
          className="shrink-0 cursor-zoom-in self-start"
        >
          <QrCode value={link} size={128} className="rounded-lg" />
        </button>
        <div className="min-w-0 flex-1 self-start md:pt-1">
          <h2 className="font-display text-xl leading-6 font-bold">{t.session.link}</h2>
          <a
            href={link}
            target="_blank"
            rel="noreferrer"
            title={t.session.open}
            className="mt-2.5 block truncate text-lg leading-[22px] font-semibold text-cobalt hover:underline"
          >
            {link.replace(/^https?:\/\//, '')}
          </a>
          <p className="mt-2.5 text-[15px] leading-[18px] text-muted">{t.session.linkHint}</p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-3 md:mr-14">
          <Button variant="secondary" onClick={copy}>
            {copied ? t.session.copied : t.session.copy}
          </Button>
          <Button variant="secondary" onClick={extend} disabled={purged}>
            {t.session.extend(EXTEND_DAYS)}
          </Button>
        </div>
      </div>

      {purged ? (
        <p className="mt-9 text-muted">{t.session.purged}</p>
      ) : (
        <>
          <Section title={t.session.photosTitle}>
            {allowed.create ? (
              <Uploader
                sessionId={session.id}
                onUploaded={(p) => setPhotos((all) => [...all, p])}
                // A plan without flipbooks still takes photos; a video gets the plan note instead of the importer
                onVideo={allowed.flipbook ? setImporting : () => setError(new Error(t.plan.noFlipbook))}
              />
            ) : (
              <PlanNote>{t.plan.cantCreate}</PlanNote>
            )}
            {importing && (
              <VideoImporter
                key={`${importing.name}-${importing.lastModified}-${importing.size}`}
                file={importing}
                sessionId={session.id}
                sessionName={session.name}
                designs={flipbookDesigns}
                onTakeChange={replaceTake}
                onDone={(take, frames) => {
                  setTakes((all) => [...all, take])
                  setPhotos((all) => [...all, ...frames])
                }}
                onClose={() => setImporting(null)}
              />
            )}
            {raw.length > 0 && <PhotoGrid photos={raw} onDelete={removePhoto} />}
          </Section>

          <Section title={t.session.flipbookTitle}>
            {takes.length === 0 ? (
              <p className="text-muted">{t.session.flipbookEmpty}</p>
            ) : (
              takes.map((tk) => (
                <TakeCard
                  key={tk.id}
                  take={tk}
                  frames={framesOf(tk.id)}
                  designs={flipbookDesigns}
                  sessionName={session.name}
                  onChange={replaceTake}
                  onDelete={() => removeTake(tk)}
                />
              ))
            )}
          </Section>

          {/* Below the mockup's fold: same plain section style */}
          <Section title={t.session.frameTitle}>
            {allowed.create ? (
              <Card>
                <Composer
                  sessionId={session.id}
                  rawPhotos={raw}
                  templates={photoFrames}
                  onSaved={(p) => setPhotos((all) => [...all, p])}
                />
              </Card>
            ) : (
              <PlanNote>{t.plan.cantCreate}</PlanNote>
            )}
          </Section>

          <Section title={t.session.resultsTitle}>
            {framed.length === 0 ? (
              <p className="text-muted">{t.session.resultsEmpty}</p>
            ) : (
              <PhotoGrid photos={framed} onDelete={removePhoto} large />
            )}
          </Section>
        </>
      )}

      {showQr && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-white p-6"
          onClick={() => setShowQr(false)}
          role="dialog"
          aria-label="QR"
        >
          <div className="text-center">
            <p className="font-display text-[32px] leading-[36px] font-extrabold tracking-tight sm:text-[40px] sm:leading-[44px]">
              {t.session.qrTitle}
            </p>
            <QrCode value={link} size={Math.min(window.innerWidth, window.innerHeight) * 0.6} className="mx-auto my-6" />
            <p className="text-muted">{t.session.qrNote(formatDate(session.expires_at))}</p>
          </div>
        </div>
      )}
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-9 space-y-3.5">
      <h2 className="font-display text-[28px] leading-[34px] font-extrabold tracking-tight">{title}</h2>
      {children}
    </section>
  )
}

function PhotoGrid({ photos, onDelete, large }: { photos: Photo[]; onDelete: (p: Photo) => void; large?: boolean }) {
  return (
    <div className={`grid gap-2 sm:gap-4 ${large ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3 sm:grid-cols-6'}`}>
      {photos.map((p) => (
        <PhotoTile key={p.id} photo={p} onDelete={onDelete} large={large} />
      ))}
    </div>
  )
}

function PhotoTile({ photo, onDelete, large }: { photo: Photo; onDelete: (p: Photo) => void; large?: boolean }) {
  // Phones: the share sheet's "Save Image" puts the photo in Photos (a download lands in Files on iPhone).
  // share() needs a fresh tap, so if fetching the photo took too long, a second tap opens the sheet.
  const [ready, setReady] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const name = `${photo.kind}-${photo.id.slice(0, 8)}.jpg`

  async function share(file: File) {
    try {
      await navigator.share({ files: [file] })
      setReady(null)
    } catch (e) {
      // NotAllowedError = the tap expired while the photo was loading: wait for a second tap
      setReady(e instanceof DOMException && e.name === 'NotAllowedError' ? file : null)
    }
  }

  async function save() {
    if (ready) return share(ready)
    setBusy(true)
    try {
      const blob = await adminApi.photoBlob(photo.id, 'full')
      if (shareSingles) await share(new File([blob], name, { type: 'image/jpeg' }))
      else downloadBlob(blob, name)
    } finally {
      setBusy(false)
    }
  }
  const label = ready ? t.session.photoSaveTap : shareSingles ? t.session.photoSavePhone : t.session.photoSave
  return (
    <div className="group relative overflow-hidden rounded-lg bg-quiet">
      <AdminImage
        id={photo.id}
        className={`w-full ${large ? 'object-contain' : 'aspect-square object-cover'}`}
      />
      <div className="absolute inset-x-1 bottom-1 flex justify-end gap-1 opacity-0 transition-opacity group-hover:opacity-100 pointer-coarse:opacity-100">
        <button
          type="button"
          onClick={save}
          disabled={busy}
          className="rounded-full bg-white px-3 py-1 text-xs font-bold text-ink shadow disabled:opacity-60"
        >
          {busy ? '…' : label}
        </button>
        <button
          type="button"
          onClick={() => onDelete(photo)}
          className="rounded-full bg-white px-3 py-1 text-xs font-bold text-danger shadow"
        >
          {t.session.photoDelete}
        </button>
      </div>
    </div>
  )
}

/** Why something can't be added right now (the plan or the account's status) */
function PlanNote({ children }: { children: ReactNode }) {
  return <p className="rounded-xl bg-white p-5 text-[15px] leading-5 text-muted ring-1 ring-line ring-inset">{children}</p>
}
