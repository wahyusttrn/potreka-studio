import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { useParams } from 'react-router'
import { FlipbookPlayer } from '../components/FlipbookPlayer'
import { Mark } from '../components/Logo'
import { Spinner } from '../components/ui'
import { ApiError, publicApi } from '../lib/publicApi'
import { downloadBlob } from '../lib/download'
import { accentVars } from '../lib/color'
import { formatDayMonth } from '../lib/format'
import { type PublicSession, type PublicStudio, type PublicTake } from '../lib/shared'
import { t } from '../lib/text'
import { zipFiles } from '../lib/zip'

type GalleryPhoto = Extract<PublicSession, { status: 'ok' }>['photos'][number]

/** Can this device hand files to the native share sheet ("Save to Photos" on phones)? */
const canShareFiles = (() => {
  try {
    return !!navigator.canShare?.({ files: [new File([''], 'x.jpg', { type: 'image/jpeg' })] })
  } catch {
    return false
  }
})()

/**
 * Phones/tablets: single photos go through the share sheet too, whose "Save Image" puts them in
 * Photos (a download link lands in Files on iPhone). Computers keep a plain download.
 */
const shareSingles = canShareFiles && matchMedia('(pointer: coarse)').matches

export function Gallery() {
  const { slug } = useParams() as { slug: string }
  const [data, setData] = useState<PublicSession | null>(null)
  const [error, setError] = useState<ApiError | Error | null>(null)
  const [open, setOpen] = useState<number | null>(null)

  useEffect(() => {
    publicApi.session(slug).then(setData, setError)
  }, [slug])

  if (error) {
    const notFound = error instanceof ApiError && error.status === 404
    return (
      <Shell>
        <Message title={notFound ? t.gallery.notFound : t.common.error}>
          {notFound ? t.gallery.notFoundBody : error.message}
        </Message>
      </Shell>
    )
  }
  if (!data) {
    return (
      <Shell>
        <div className="grid place-items-center py-24">
          <Spinner />
        </div>
      </Shell>
    )
  }
  if (data.status === 'expired') {
    const wa = data.studio.whatsapp
    return (
      <Shell studio={data.studio}>
        {/* Layout from the approved mockup (Gallery · expired) */}
        <div className="mx-auto max-w-md px-6 pt-[60px] pb-16">
          <StudioMark studio={data.studio} />
          <div className="relative mx-auto mt-[144px] h-[156px] w-[120px]" aria-hidden="true">
            <div className="absolute inset-0 -translate-x-[15px] translate-y-2 -rotate-10 rounded-xl bg-line" />
            <div className="absolute inset-0 translate-x-[5px] rotate-4 rounded-xl bg-white ring-1 ring-line" />
          </div>
          <h1 className="font-display mt-[62px] text-center text-[32px] leading-[38px] font-extrabold tracking-tight">
            {t.gallery.expiredTitle}
          </h1>
          <p className="mt-3 text-center leading-6 text-muted">
            {t.gallery.expiredBody(data.name, formatDayMonth(data.expires_at), data.studio.name)}
          </p>
          {wa && (
            <a
              href={`https://wa.me/${wa}?text=${encodeURIComponent(t.gallery.whatsappMessage(data.name))}`}
              className={`${primaryBtn} mt-10 w-full`}
            >
              {t.gallery.whatsapp}
            </a>
          )}
        </div>
      </Shell>
    )
  }

  const framed = data.photos.filter((p) => p.kind === 'framed')
  const raw = data.photos.filter((p) => p.kind === 'raw')
  const ordered = [...framed, ...raw] // lightbox + "save all" order (flipbook pages are separate)
  const takes = data.takes
    .map((tk) => ({
      ...tk,
      pages: data.photos
        .filter((p) => p.kind === 'frame' && p.take_id === tk.id)
        .sort((a, b) => (a.frame_index ?? 0) - (b.frame_index ?? 0)),
    }))
    .filter((tk) => tk.pages.length > 0)

  return (
    <Shell studio={data.studio} rule>
      {/* Layout from the approved mockup (Gallery · phone) */}
      <header className="mx-auto max-w-3xl px-6 pt-[60px] pb-[26px]">
        <StudioMark studio={data.studio} />
        <h1 className="font-display mt-3 text-[40px] leading-[44px] font-extrabold tracking-tight break-words">
          {data.name || t.gallery.untitled}
        </h1>
        <p className="mt-2 leading-6 text-muted">{t.gallery.saveBefore(formatDayMonth(data.expires_at))}</p>
      </header>

      {data.photos.length === 0 && <Message title={t.gallery.onTheWay}>{t.gallery.onTheWayBody}</Message>}

      {takes.length > 0 && (
        <section className="mx-auto max-w-3xl px-6 pb-10">
          <h2 className="sr-only">{t.gallery.flipbook}</h2>
          <div className={`grid gap-10 ${takes.length > 1 ? 'sm:grid-cols-2 sm:gap-8' : ''}`}>
            {takes.map((tk) => (
              <GalleryTake key={tk.id} take={tk} pages={tk.pages} name={data.name} />
            ))}
          </div>
        </section>
      )}

      {framed.length > 0 && (
        <section className="mx-auto max-w-3xl px-6 pb-10">
          <h2 className="font-display mb-[15px] text-2xl leading-[29px] font-bold">{t.gallery.framed}</h2>
          <div className="grid grid-cols-2 gap-4">
            {framed.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setOpen(ordered.indexOf(p))}
                className={framed.length === 1 ? 'col-span-2 mx-auto w-full max-w-sm' : ''}
              >
                {/* Framed photos are the hero (and few), so show full size: thumbs look soft on phones */}
                <img
                  src={publicApi.photoUrl(p.id, 'full')}
                  alt={t.gallery.framedAlt}
                  loading="lazy"
                  className="w-full rounded-lg ring-1 ring-line"
                  style={{ aspectRatio: `${p.width} / ${p.height}` }}
                />
              </button>
            ))}
          </div>
        </section>
      )}

      {raw.length > 0 && (
        <section className="mx-auto max-w-3xl px-6 pb-8">
          <h2 className="font-display mb-[15px] text-2xl leading-[29px] font-bold">{t.gallery.allPhotos(raw.length)}</h2>
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
            {raw.map((p) => (
              <button key={p.id} type="button" onClick={() => setOpen(ordered.indexOf(p))}>
                <img
                  src={publicApi.photoUrl(p.id, 'thumb')}
                  alt={t.gallery.photoAlt}
                  loading="lazy"
                  className="aspect-square w-full rounded-lg object-cover"
                />
              </button>
            ))}
          </div>
        </section>
      )}

      {ordered.length > 0 && (
        <div className="mx-auto max-w-3xl px-6 pb-16">
          <SaveAll photos={ordered} name={data.name} />
        </div>
      )}

      {open !== null && <Lightbox photos={ordered} index={open} onChange={setOpen} name={data.name} />}
    </Shell>
  )
}

/** Main button in the studio's colour (text turns dark on a light colour) */
const primaryBtn =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-accent-gradient px-6 py-3 text-base font-bold text-(--on-accent) disabled:opacity-60 active:scale-[0.98]'
const secondaryBtn =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-white px-6 py-3 text-base font-bold text-ink ring-1 ring-field ring-inset disabled:opacity-60 active:scale-[0.98]'

/** Studio colours as CSS variables, Potreka cobalt + tomato when the studio has none (or on a 404). */
function Shell({ studio, rule = false, children }: { studio?: PublicStudio; rule?: boolean; children: ReactNode }) {
  const style = accentVars(studio?.accent ?? null) as CSSProperties
  return (
    <div className="flex min-h-dvh flex-col bg-paper" style={style}>
      <div className="flex-1">{children}</div>
      {/* Pro can hide "Dibuat dengan Potreka"; the 404 page (no studio) always shows it */}
      {studio?.brand === false ? (
        <div className="pb-[max(2.5rem,env(safe-area-inset-bottom))]" />
      ) : (
        <footer className={`flex items-center justify-center gap-2 px-5 pt-9 ${rule ? 'border-t border-line' : ''} pb-[max(2.5rem,env(safe-area-inset-bottom))] text-[13px] text-muted`}>
          <Mark className="h-4 w-auto" />
          {t.brand.madeWith}
        </footer>
      )}
    </div>
  )
}

/** The studio's logo, or its name in its colour */
function StudioMark({ studio }: { studio: PublicStudio }) {
  if (studio.logo) {
    return (
      <img
        src={studio.logo}
        alt={studio.name}
        className="h-14 w-auto max-w-[220px] object-contain object-left"
      />
    )
  }
  return <p className="text-[15px] leading-[18px] font-semibold text-(--accent-text)">{studio.name}</p>
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-md px-6 py-20 text-center">
      <h1 className="font-display text-[32px] leading-[36px] font-extrabold tracking-tight">{title}</h1>
      <p className="mt-3 text-muted">{children}</p>
    </div>
  )
}

/** Customer GIF width: built from the 480 px thumbnails, so a designed page (photo ≈ 78% of it) at 600 px is sharp enough */
const GIF_WIDTH = { designed: 600, plain: 480 }

type SaveKind = 'video' | 'gif'
type SaveState =
  | { step: 'idle' }
  | { step: 'busy'; kind: SaveKind; done?: number; total?: number }
  | { step: 'ready'; kind: SaveKind; file: File }
  | { step: 'error'; kind: SaveKind }

function GalleryTake({ take, pages, name }: { take: PublicTake; pages: GalleryPhoto[]; name: string }) {
  const [state, setState] = useState<SaveState>({ step: 'idle' })
  const base = `${(name || 'flipbook').replace(/[^\w-]+/g, '-').slice(0, 30)}-flipbook`

  // Phones: prepare the file, then a second tap opens the share sheet (share needs a fresh tap).
  // Computers: a normal download.
  async function saveVideo() {
    if (!canShareFiles) {
      window.location.href = publicApi.takeVideoUrl(take.id, true)
      return
    }
    setState({ step: 'busy', kind: 'video' })
    try {
      const res = await fetch(publicApi.takeVideoUrl(take.id))
      if (!res.ok) throw new Error()
      setState({ step: 'ready', kind: 'video', file: new File([await res.blob()], `${base}.mp4`, { type: 'video/mp4' }) })
    } catch {
      setState({ step: 'error', kind: 'video' })
    }
  }

  // Built on this phone from the page thumbnails, with the same design + cover as the video.
  async function saveGif() {
    setState({ step: 'busy', kind: 'gif', done: 0, total: pages.length })
    try {
      const [{ makeFlipbookGif }, { loadDesign }, { decode }, { prefetch }] = await Promise.all([
        import('../lib/flipbookGif'),
        import('../lib/flipbook'),
        import('../lib/image'),
        import('../lib/prefetch'),
      ])
      const thumbs = prefetch(
        pages.map((p) => async () => {
          const res = await fetch(publicApi.photoUrl(p.id, 'thumb'))
          if (!res.ok) throw new Error(t.gallery.pageFailed(res.status))
          return res.blob()
        }),
      )
      const blob = await makeFlipbookGif({
        count: pages.length,
        getPage: async (i) => decode(await thumbs[i]),
        design: await loadDesign(take.design),
        cover: take.cover,
        fps: take.fps,
        width: take.design ? GIF_WIDTH.designed : GIF_WIDTH.plain,
        onProgress: (done, total) => setState({ step: 'busy', kind: 'gif', done, total }),
      })
      const file = new File([blob], `${base}.gif`, { type: 'image/gif' })
      if (canShareFiles) setState({ step: 'ready', kind: 'gif', file })
      else {
        downloadBlob(file, file.name)
        setState({ step: 'idle' })
      }
    } catch {
      setState({ step: 'error', kind: 'gif' })
    }
  }

  async function share(file: File) {
    try {
      await navigator.share({ files: [file] })
    } catch {
      /* cancelled */
    }
    setState({ step: 'idle' })
  }

  const label = (kind: SaveKind, text: string) => {
    if (state.step === 'busy' && state.kind === kind) {
      return state.total ? t.gallery.makingGif(state.done ?? 0, state.total) : t.gallery.preparing
    }
    if (state.step === 'error' && state.kind === kind) return t.gallery.retry
    return text
  }

  return (
    <div>
      <div className="relative mr-4">
        {/* The tilted page behind the flipbook, in the studio's colour */}
        <div className="absolute inset-0 translate-x-4 translate-y-1 rotate-3 rounded-xl bg-page-gradient" aria-hidden="true" />
        <div className="relative overflow-hidden rounded-xl bg-quiet ring-1 ring-line">
          {take.has_video ? (
            <video src={publicApi.takeVideoUrl(take.id)} autoPlay loop muted playsInline className="block w-full" />
          ) : (
            // Video not made yet: plain animated preview of the pages
            <FlipbookPlayer frames={pages.map((p) => publicApi.photoUrl(p.id, 'thumb'))} fps={take.fps} className="bg-white p-2" />
          )}
        </div>
      </div>
      <div className="mt-[30px] grid grid-cols-2 gap-3">
        {state.step === 'ready' ? (
          <button type="button" onClick={() => share(state.file)} className={`${primaryBtn} col-span-2`}>
            {t.gallery.tapToSave(state.kind)}
          </button>
        ) : (
          <>
            {take.has_video && (
              <button type="button" onClick={saveVideo} disabled={state.step === 'busy'} className={primaryBtn}>
                {label('video', t.gallery.saveVideo)}
              </button>
            )}
            <button type="button" onClick={saveGif} disabled={state.step === 'busy'} className={take.has_video ? secondaryBtn : `${primaryBtn} col-span-2`}>
              {label('gif', t.gallery.saveGif)}
            </button>
          </>
        )}
      </div>
    </div>
  )
}

function SaveAll({ photos, name }: { photos: GalleryPhoto[]; name: string }) {
  const [state, setState] = useState<
    { step: 'idle' } | { step: 'loading'; done: number } | { step: 'ready'; files: File[] } | { step: 'error'; msg: string }
  >({ step: 'idle' })
  const base = (name || 'flipbook').replace(/[^\w-]+/g, '-').slice(0, 30)

  async function fetchAll() {
    setState({ step: 'loading', done: 0 })
    try {
      let done = 0
      const files = await Promise.all(
        photos.map(async (p, i) => {
          const res = await fetch(publicApi.photoUrl(p.id, 'full'))
          if (!res.ok) throw new Error(t.gallery.downloadFailed)
          const blob = await res.blob()
          setState({ step: 'loading', done: ++done })
          return new File([blob], `${base}-${p.kind}-${String(i + 1).padStart(2, '0')}.jpg`, { type: 'image/jpeg' })
        }),
      )
      if (canShareFiles) {
        // Share needs a fresh tap, so ask for one more click.
        setState({ step: 'ready', files })
      } else {
        downloadBlob(await zipFiles(files.map((f) => ({ name: f.name, blob: f }))), `${base}.zip`)
        setState({ step: 'idle' })
      }
    } catch (e) {
      setState({ step: 'error', msg: e instanceof Error ? e.message : t.gallery.downloadFailed })
    }
  }

  async function share(files: File[]) {
    try {
      await navigator.share({ files })
    } catch {
      /* user cancelled */
    }
    setState({ step: 'idle' })
  }

  if (state.step === 'loading') {
    return (
      <button type="button" disabled className={`${secondaryBtn} w-full sm:w-auto`}>
        <Spinner className="size-4" /> {t.gallery.preparingAll(state.done, photos.length)}
      </button>
    )
  }
  if (state.step === 'ready') {
    return (
      <button type="button" onClick={() => share(state.files)} className={`${primaryBtn} w-full sm:w-auto`}>
        {t.gallery.tapToSaveAll(state.files.length)}
      </button>
    )
  }
  return (
    <div>
      <button type="button" onClick={fetchAll} className={`${secondaryBtn} w-full sm:w-auto`}>
        {canShareFiles ? t.gallery.saveAllPhone : t.gallery.saveAllZip}
      </button>
      {state.step === 'error' && <p className="mt-2 text-sm text-danger">{state.msg}</p>}
    </div>
  )
}

function Lightbox({
  photos,
  index,
  onChange,
  name,
}: {
  photos: GalleryPhoto[]
  index: number
  onChange: (i: number | null) => void
  name: string
}) {
  const photo = photos[index]
  // Fetched as soon as the photo shows (the <img> already loaded it, so this is from cache), so
  // the Save tap can open the share sheet straight away: share() needs the tap, not a fetch first.
  const [saved, setSaved] = useState<{ id: string; file: File | null }>({ id: '', file: null })
  const file = saved.id === photo.id ? saved.file : null
  const failed = saved.id === photo.id && !saved.file

  useEffect(() => {
    if (!shareSingles) return
    let alive = true
    const base = (name || 'flipbook').replace(/[^\w-]+/g, '-').slice(0, 30)
    fetch(publicApi.photoUrl(photo.id, 'full'))
      .then((res) => (res.ok ? res.blob() : Promise.reject(new Error())))
      .then(
        (blob) => new File([blob], `${base}-${photo.kind}-${String(index + 1).padStart(2, '0')}.jpg`, { type: 'image/jpeg' }),
      )
      .then(
        (f) => alive && setSaved({ id: photo.id, file: f }),
        () => alive && setSaved({ id: photo.id, file: null }),
      )
    return () => {
      alive = false
    }
  }, [photo.id, photo.kind, index, name])

  async function share(f: File) {
    try {
      await navigator.share({ files: [f] })
    } catch {
      /* cancelled */
    }
  }
  const prev = () => onChange((index - 1 + photos.length) % photos.length)
  const next = () => onChange((index + 1) % photos.length)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onChange(null)
      if (e.key === 'ArrowLeft') onChange((index - 1 + photos.length) % photos.length)
      if (e.key === 'ArrowRight') onChange((index + 1) % photos.length)
    }
    window.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [index, photos.length, onChange])

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white" role="dialog" aria-label={t.gallery.viewer}>
      <div className="flex items-center justify-between p-3 text-sm">
        <span className="tabular-nums opacity-70">
          {index + 1} / {photos.length}
        </span>
        <button type="button" onClick={() => onChange(null)} className="rounded-full px-4 py-2 font-semibold hover:bg-white/10">
          {t.common.close}
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-2">
        <img
          key={photo.id}
          src={publicApi.photoUrl(photo.id, 'full')}
          alt=""
          className="max-h-full max-w-full object-contain"
        />
        {photos.length > 1 && (
          <>
            <button type="button" onClick={prev} aria-label={t.gallery.prev} className="absolute inset-y-0 left-0 w-1/4" />
            <button type="button" onClick={next} aria-label={t.gallery.next} className="absolute inset-y-0 right-0 w-1/4" />
          </>
        )}
      </div>
      <div className="flex justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {shareSingles && !failed ? (
          <button
            type="button"
            onClick={() => file && share(file)}
            disabled={!file}
            className="min-h-12 rounded-full bg-white px-6 py-3 text-base font-bold text-ink disabled:opacity-60"
          >
            {file ? t.gallery.savePhoto : t.gallery.preparing}
          </button>
        ) : (
          <a
            href={publicApi.photoUrl(photo.id, 'full', true)}
            className="inline-flex min-h-12 items-center rounded-full bg-white px-6 py-3 text-base font-bold text-ink"
          >
            {t.gallery.download}
          </a>
        )}
      </div>
    </div>
  )
}
