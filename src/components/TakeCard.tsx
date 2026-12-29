import { useEffect, useState } from 'react'
import { adminApi } from '../lib/api'
import { downloadBlob } from '../lib/download'
import { defaultCover, loadDesign, renderCover, renderPage } from '../lib/flipbook'
import type { Paper } from '../lib/flipbookPdf'
import { decode, toBlob } from '../lib/image'
import { prefetch } from '../lib/prefetch'
import type { FlipbookCover, Photo, Take, Template } from '../lib/shared'
import { DesignOptions } from './DesignOptions'
import { FlipbookPlayer } from './FlipbookPlayer'
import { Button, ErrorText, Spinner } from './ui'
import { t } from '../lib/text'
import { fieldSm } from './styles'

const PREVIEW_WIDTH = 480
const PREF_PAPER = 'flipbook:paper'

type Busy = { what: 'saving' | 'video' | 'pdf' | 'gif'; done: number; total: number } | null

/** Staff GIF width: sharper than the customer one (made from thumbnails), still a sendable size */
const GIF_WIDTH = 720

function readPaper(): Paper {
  try {
    const saved = localStorage.getItem(PREF_PAPER)
    return saved === 'letter' || saved === '4r' ? saved : 'a4'
  } catch {
    return 'a4'
  }
}

const safeName = (s: string) => (s || 'flipbook').replace(/[^\w-]+/g, '-').slice(0, 30)

/**
 * One video take in the admin: design + cover (applied on top, pages stay untouched), animated
 * preview, the customer MP4 (rendered here, stored with the take) and the print PDF.
 */
export function TakeCard({
  take,
  frames,
  designs,
  sessionName,
  onChange,
  onDelete,
}: {
  take: Take
  frames: Photo[]
  designs: Template[]
  sessionName: string
  onChange: (t: Take) => void
  onDelete: () => void
}) {
  const savedCover = take.cover ?? { ...defaultCover(sessionName), enabled: false }
  const [designId, setDesignId] = useState<string | null>(take.design_template_id)
  const [cover, setCover] = useState<FlipbookCover>(savedCover)
  // The saved design/cover can change from outside (the importer sets them right after this card
  // appears). When they do, reset the edit fields to match instead of showing stale "unsaved" edits.
  const savedKey = `${take.design_template_id}|${JSON.stringify(take.cover)}`
  const [syncedKey, setSyncedKey] = useState(savedKey)
  if (savedKey !== syncedKey) {
    setSyncedKey(savedKey)
    setDesignId(take.design_template_id)
    setCover(savedCover)
  }
  const [preview, setPreview] = useState<{ key: string; urls: string[] } | null>(null)
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<unknown>(null)
  const [paper, setPaper] = useState<Paper>(readPaper)
  const [editing, setEditing] = useState(false)

  const design = designs.find((d) => d.id === designId) ?? null
  const dirty = designId !== take.design_template_id || JSON.stringify(cover) !== JSON.stringify(savedCover)
  const ids = frames.map((f) => f.id).join(',')
  const previewKey = `${ids}|${designId}|${JSON.stringify(cover)}`

  // Designed preview from the thumbnails (cheap), redrawn when the design or cover changes.
  useEffect(() => {
    let alive = true
    let created: string[] = []
    const timer = setTimeout(async () => {
      try {
        const d = await loadDesign(design)
        const thumbs = await Promise.all(ids.split(',').filter(Boolean).map((id) => adminApi.photoBlob(id, 'thumb')))
        const pages: Blob[] = []
        for (const [i, blob] of thumbs.entries()) {
          const bmp = await decode(blob)
          if (i === 0 && cover.enabled) pages.push(await toBlob(await renderCover(bmp, d, cover, PREVIEW_WIDTH), 'image/jpeg', 0.8))
          pages.push(await toBlob(renderPage(bmp, d, PREVIEW_WIDTH), 'image/jpeg', 0.8))
          bmp.close()
          if (!alive) return
        }
        created = pages.map((b) => URL.createObjectURL(b))
        if (alive) setPreview({ key: previewKey, urls: created })
        else created.forEach((u) => URL.revokeObjectURL(u))
      } catch (e) {
        if (alive) setError(e)
      }
    }, 150) // let quick typing in the cover fields settle
    return () => {
      alive = false
      clearTimeout(timer)
      created.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [ids, design, cover, previewKey])

  /** Full-size pages for one job (video/PDF/GIF), downloaded a few ahead of where the job is */
  function pageLoader() {
    const blobs = prefetch(frames.map((f) => () => adminApi.photoBlob(f.id, 'full')))
    return async (i: number) => decode(await blobs[i])
  }

  async function makeVideo(current: Take) {
    setBusy({ what: 'video', done: 0, total: frames.length })
    // Loaded on demand: the encoder library is only needed here.
    const { makeFlipbookVideo } = await import('../lib/flipbookVideo')
    const blob = await makeFlipbookVideo({
      count: frames.length,
      getPage: pageLoader(),
      design: await loadDesign(designs.find((d) => d.id === current.design_template_id) ?? null),
      cover: current.cover,
      fps: current.fps,
      onProgress: (done, total) => setBusy({ what: 'video', done, total }),
    })
    onChange(await adminApi.uploadTakeVideo(current.id, blob))
  }

  async function run(task: () => Promise<void>) {
    setError(null)
    try {
      await task()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }

  const save = () =>
    run(async () => {
      setBusy({ what: 'saving', done: 0, total: 0 })
      const updated = await adminApi.updateTake(take.id, { design_template_id: designId, cover })
      onChange(updated)
      setEditing(false)
      await makeVideo(updated)
    })

  function cancelEdit() {
    setDesignId(take.design_template_id)
    setCover(savedCover)
    setEditing(false)
  }

  const downloadVideo = () =>
    run(async () => downloadBlob(await adminApi.takeVideoBlob(take.id), `${safeName(sessionName)}-flipbook.mp4`))

  const printPdf = () =>
    run(async () => {
      setBusy({ what: 'pdf', done: 0, total: frames.length })
      const { makeFlipbookPdf } = await import('../lib/flipbookPdf')
      const pdf = await makeFlipbookPdf({
        count: frames.length,
        getPage: pageLoader(),
        design: await loadDesign(design),
        cover,
        title: sessionName || t.flipbook.defaultTitle,
        paper,
        onProgress: (done, total) => setBusy({ what: 'pdf', done, total }),
      })
      downloadBlob(pdf, `${safeName(sessionName)}-flipbook-print.pdf`)
    })

  const downloadGif = () =>
    run(async () => {
      setBusy({ what: 'gif', done: 0, total: frames.length })
      const { makeFlipbookGif } = await import('../lib/flipbookGif')
      const gif = await makeFlipbookGif({
        count: frames.length,
        getPage: pageLoader(),
        design: await loadDesign(design),
        cover,
        fps: take.fps,
        width: GIF_WIDTH,
        onProgress: (done, total) => setBusy({ what: 'gif', done, total }),
      })
      downloadBlob(gif, `${safeName(sessionName)}-flipbook.gif`)
    })

  function choosePaper(p: Paper) {
    setPaper(p)
    try {
      localStorage.setItem(PREF_PAPER, p)
    } catch {
      /* not remembered */
    }
  }

  const urls = preview?.key === previewKey ? preview.urls : null
  const busyLabel = busy && (busy.what === 'saving' ? t.take.saving : `${t.take.making[busy.what]} ${busy.done}/${busy.total}…`)

  const savedDesign = designs.find((d) => d.id === take.design_template_id)
  const showEditor = editing || dirty

  // Layout from the approved mockup (Session detail · desktop, take card)
  return (
    <div className="min-w-0 rounded-xl bg-white p-4 ring-1 ring-line ring-inset sm:p-6">
      <div className="flex flex-col gap-6 md:flex-row md:gap-11">
        <div className="w-full shrink-0 pr-4 md:w-[300px] md:pr-0">
          {urls ? (
            <FlipbookPlayer
              frames={urls}
              fps={take.fps}
              behind={<div className="absolute inset-0 translate-x-3 rotate-3 rounded-lg bg-tomato-gradient" aria-hidden="true" />}
            />
          ) : (
            <div className="grid aspect-video place-items-center rounded-lg bg-quiet">
              <Spinner />
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col">
          <p className="font-display text-xl leading-6 font-bold">{t.take.pages(frames.length, Math.round(take.fps * 100) / 100)}</p>
          <p className="mt-2 text-[15px] leading-[18px] text-muted">
            {t.take.summary(savedDesign?.name ?? null, take.cover?.enabled ? take.cover.title || sessionName : null)}
            {!showEditor && !busy && (
              <>
                {' · '}
                <button type="button" onClick={() => setEditing(true)} className="font-semibold text-cobalt hover:underline">
                  {t.take.edit}
                </button>
              </>
            )}
          </p>
          <p className={`mt-3.5 text-[15px] leading-[18px] font-semibold ${take.video_key ? 'text-cobalt' : 'text-muted'}`}>
            {take.video_key ? t.take.hasVideo : t.take.noVideo}
          </p>

          {showEditor && (
            <div className="mt-5 max-w-md space-y-3 border-t border-line pt-4 text-sm">
              <label className="flex items-center gap-3">
                <span className="w-16 shrink-0 font-semibold">{t.take.design}</span>
                <select
                  value={designId ?? ''}
                  onChange={(e) => setDesignId(e.target.value || null)}
                  disabled={!!busy}
                  className={`${fieldSm} min-w-0 flex-1`}
                >
                  <option value="">{t.take.plain}</option>
                  <DesignOptions designs={designs} />
                </select>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={cover.enabled}
                  onChange={(e) => setCover({ ...cover, enabled: e.target.checked })}
                  disabled={!!busy}
                  className="size-4 accent-cobalt"
                />
                {t.take.cover}
              </label>
              {cover.enabled && (
                <div className="grid gap-2">
                  <input
                    value={cover.title}
                    onChange={(e) => setCover({ ...cover, title: e.target.value })}
                    placeholder={t.take.coverTitle}
                    aria-label={t.take.coverTitle}
                    maxLength={80}
                    disabled={!!busy}
                    className={fieldSm}
                  />
                  <input
                    value={cover.subtitle}
                    onChange={(e) => setCover({ ...cover, subtitle: e.target.value })}
                    placeholder={t.take.coverSubtitle}
                    aria-label={t.take.coverSubtitle}
                    maxLength={80}
                    disabled={!!busy}
                    className={fieldSm}
                  />
                </div>
              )}
              {!busy && (
                <div className="flex flex-wrap gap-2">
                  {dirty && (
                    <Button size="sm" onClick={save} className="whitespace-normal">
                      {t.take.saveRemake}
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={cancelEdit}>
                    {t.take.cancel}
                  </Button>
                </div>
              )}
            </div>
          )}

          <ErrorText error={error} />

          {busy ? (
            <p className="mt-5 flex items-center gap-2 text-sm text-muted">
              <Spinner className="size-4" /> {busyLabel}
            </p>
          ) : (
            !showEditor && (
              <div className="mt-6 md:mt-auto md:pt-6">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex gap-2">
                    <Button onClick={printPdf}>{t.take.printPdf}</Button>
                    <select
                      value={paper}
                      onChange={(e) => choosePaper(e.target.value as Paper)}
                      className={`${fieldSm.replace('h-10', 'h-12')} text-base`}
                      aria-label={t.take.paper}
                    >
                      <option value="a4">A4</option>
                      <option value="letter">Letter</option>
                      <option value="4r">4R</option>
                    </select>
                  </div>
                  {take.video_key ? (
                    <Button variant="secondary" onClick={downloadVideo}>
                      {t.take.downloadVideo}
                    </Button>
                  ) : (
                    <Button variant="secondary" onClick={() => run(() => makeVideo(take))}>
                      {t.take.makeVideo}
                    </Button>
                  )}
                  <Button variant="secondary" onClick={downloadGif}>
                    {t.take.downloadGif}
                  </Button>
                  <Button variant="danger" onClick={onDelete} className="sm:ml-auto">
                    {t.common.delete}
                  </Button>
                </div>
                {paper === '4r' && <p className="mt-3 text-[13px] leading-[18px] text-muted">{t.take.hint4r}</p>}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  )
}
