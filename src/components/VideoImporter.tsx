import { useEffect, useRef, useState } from 'react'
import { adminApi } from '../lib/api'
import { defaultCover, loadDesign } from '../lib/flipbook'
import { decode } from '../lib/image'
import { DEFAULT_FLIPBOOK_FPS, FRAME_MAX_EDGE, MAX_TAKE_FRAMES, type Photo, type Take, type Template } from '../lib/shared'
import { openVideo, planFrames, type ExtractedFrame, type VideoReader } from '../lib/video'
import { DesignOptions } from './DesignOptions'
import { FlipbookPlayer } from './FlipbookPlayer'
import { Button, ErrorText, Spinner } from './ui'
import { t } from '../lib/text'
import { fieldSm } from './styles'

type Mode = 'auto' | 'pick'
type Phase = 'loading' | 'ready' | 'extracting' | 'review' | 'uploading' | 'video'

const RATE_OPTIONS = [8, 10, 12, 15, 24]
const UPLOAD_CONCURRENCY = 4
const PREF_RATE = 'flipbook:rate'
const PREF_MODE = 'flipbook:mode'
const PREF_DESIGN = 'flipbook:design'
const PREF_COVER = 'flipbook:cover'

function readPref(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* private mode: just don't remember */
  }
}

const secs = (n: number) => `${n.toFixed(1).replace('.', ',')} ${t.importer.seconds}`

/**
 * Video take → flipbook pages, on this computer. Only the chosen frames are uploaded;
 * the video file itself never leaves the browser.
 */
export function VideoImporter({
  file,
  sessionId,
  sessionName,
  designs,
  onDone,
  onTakeChange,
  onClose,
}: {
  file: File
  sessionId: string
  sessionName: string
  /** Flipbook page designs to choose from */
  designs: Template[]
  onDone: (take: Take, frames: Photo[]) => void
  /** The take got its design/cover or its video */
  onTakeChange: (take: Take) => void
  onClose: () => void
}) {
  /** Object URL of the file, for the visible preview (set once the video has loaded) */
  const [url, setUrl] = useState<string | null>(null)
  const preview = useRef<HTMLVideoElement>(null)
  const worker = useRef<VideoReader | null>(null)
  const abort = useRef<AbortController | null>(null)

  const [phase, setPhase] = useState<Phase>('loading')
  const [error, setError] = useState<unknown>(null)
  const [duration, setDuration] = useState(0)
  const [sourceFps, setSourceFps] = useState<number | null>(null)
  const [targetFps, setTargetFps] = useState(() => Number(readPref(PREF_RATE)) || DEFAULT_FLIPBOOK_FPS)
  const [mode, setMode] = useState<Mode>(() => (readPref(PREF_MODE) === 'pick' ? 'pick' : 'auto'))
  const [designId, setDesignId] = useState<string | null>(() => {
    const saved = readPref(PREF_DESIGN)
    return designs.some((d) => d.id === saved) ? saved : null
  })
  const [withCover, setWithCover] = useState(() => readPref(PREF_COVER) !== 'off')
  const [note, setNote] = useState<string | null>(null)
  const [start, setStart] = useState(0)
  const [end, setEnd] = useState(0)
  const [frames, setFrames] = useState<ExtractedFrame[]>([])
  const [selected, setSelected] = useState<boolean[]>([])
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [failed, setFailed] = useState<string[]>([])

  // Open the video for extraction and read its frame rate. The object URL is created and
  // revoked by this same effect, so React's dev double-mount can't leave a revoked URL behind.
  useEffect(() => {
    let alive = true
    let reader: VideoReader | null = null
    const objectUrl = URL.createObjectURL(file)
    ;(async () => {
      reader = await openVideo(file, objectUrl)
      if (!alive) return reader.dispose()
      worker.current = reader
      setUrl(objectUrl)
      setDuration(reader.duration)
      setEnd(reader.duration)
      setSourceFps(reader.fps)
      setPhase('ready')
    })().catch((e) => alive && setError(e))
    return () => {
      alive = false
      abort.current?.abort()
      reader?.dispose()
      worker.current = null
      URL.revokeObjectURL(objectUrl)
    }
  }, [file])

  // Free frame thumbnails when the importer goes away.
  const framesRef = useRef<ExtractedFrame[]>([])
  useEffect(() => {
    framesRef.current = frames
  }, [frames])
  useEffect(() => () => framesRef.current.forEach((f) => URL.revokeObjectURL(f.thumbUrl)), [])

  const plan = planFrames({ sourceFps, targetFps, start, end })
  const pageCount = plan.times.length
  const tooMany = pageCount > MAX_TAKE_FRAMES

  function chooseRate(n: number) {
    setTargetFps(n)
    writePref(PREF_RATE, String(n))
  }
  function chooseMode(m: Mode) {
    setMode(m)
    writePref(PREF_MODE, m)
  }

  async function extract() {
    const reader = worker.current
    if (!reader || pageCount === 0 || tooMany) return
    setError(null)
    frames.forEach((f) => URL.revokeObjectURL(f.thumbUrl))
    setFrames([])
    setPhase('extracting')
    setProgress({ done: 0, total: pageCount })
    abort.current = new AbortController()
    const got: ExtractedFrame[] = []
    try {
      await reader.extract(plan.times, {
        maxEdge: FRAME_MAX_EDGE,
        signal: abort.current.signal,
        onFrame: (f) => {
          got.push(f)
          setProgress({ done: got.length, total: pageCount })
        },
      })
    } catch (e) {
      got.forEach((f) => URL.revokeObjectURL(f.thumbUrl))
      if ((e as Error).name !== 'AbortError') setError(e)
      setPhase('ready')
      return
    }
    setFrames(got)
    setSelected(got.map(() => true))
    if (mode === 'auto') await upload(got)
    else setPhase('review')
  }

  async function upload(list: ExtractedFrame[]) {
    if (!list.length) return
    setPhase('uploading')
    setFailed([])
    setProgress({ done: 0, total: list.length })
    try {
      const take = await adminApi.createTake(sessionId, Math.round(plan.rate * 1000) / 1000, file.name)
      const uploaded: Photo[] = []
      const errors: string[] = []
      let next = 0
      let done = 0
      const runner = async () => {
        while (next < list.length) {
          const order = next++
          const f = list[order]
          try {
            uploaded.push(
              await adminApi.uploadPhoto({
                sessionId,
                kind: 'frame',
                full: f.full,
                thumb: f.thumb,
                width: f.width,
                height: f.height,
                takeId: take.id,
                frameIndex: order,
              }),
            )
          } catch (e) {
            errors.push(t.importer.pageFailed(order + 1, e instanceof Error ? e.message : t.uploader.failed))
          }
          setProgress({ done: ++done, total: list.length })
        }
      }
      await Promise.all(Array.from({ length: UPLOAD_CONCURRENCY }, runner))
      uploaded.sort((a, b) => (a.frame_index ?? 0) - (b.frame_index ?? 0))
      onDone(take, uploaded)
      if (errors.length) {
        setFailed(errors)
        setPhase('review')
        return
      }
      // Design + cover, then the customer video, made from the frames we already have in memory.
      const cover = { ...defaultCover(sessionName), enabled: withCover }
      const designed = await adminApi.updateTake(take.id, { design_template_id: designId, cover })
      onTakeChange(designed)
      try {
        setPhase('video')
        setProgress({ done: 0, total: list.length })
        const { makeFlipbookVideo } = await import('../lib/flipbookVideo')
        const video = await makeFlipbookVideo({
          count: list.length,
          getPage: (i) => decode(list[i].full),
          design: await loadDesign(designs.find((d) => d.id === designId) ?? null),
          cover,
          fps: designed.fps,
          onProgress: (done, total) => setProgress({ done, total }),
        })
        onTakeChange(await adminApi.uploadTakeVideo(take.id, video))
        onClose()
      } catch (e) {
        setNote(t.importer.videoFailed(e instanceof Error ? e.message : String(e)))
        setPhase('review')
      }
    } catch (e) {
      setError(e)
      setPhase(mode === 'pick' ? 'review' : 'ready')
    }
  }

  function setFromPreview(which: 'start' | 'end') {
    const time = preview.current?.currentTime ?? 0
    if (which === 'start') setStart(Math.min(time, end))
    else setEnd(Math.max(time, start))
  }

  const busy = phase === 'extracting' || phase === 'uploading' || phase === 'video' || phase === 'loading'
  const chosen = frames.filter((_, i) => selected[i])

  return (
    <div className="space-y-5 border-t-4 border-cobalt pt-5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-display text-xl font-bold">{t.importer.title}</p>
          <p className="truncate text-sm text-muted">{t.importer.note(file.name)}</p>
        </div>
        {phase === 'extracting' ? (
          <Button variant="ghost" size="sm" onClick={() => abort.current?.abort()}>
            {t.importer.stop}
          </Button>
        ) : (
          <Button variant="ghost" size="sm" onClick={onClose} disabled={phase === 'uploading' || phase === 'video'}>
            {t.common.close}
          </Button>
        )}
      </div>

      <ErrorText error={error} />

      {!error || phase !== 'loading' ? (
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          {url ? (
            <video ref={preview} src={url} controls muted playsInline className="max-h-80 w-full rounded-lg bg-black" />
          ) : (
            <div className="grid aspect-video w-full place-items-center rounded-lg bg-quiet">
              <Spinner />
            </div>
          )}

          <div className="space-y-4 text-sm">
            {phase === 'loading' ? (
              <p className="flex items-center gap-2 text-muted">
                <Spinner className="size-4" /> {t.importer.reading}
              </p>
            ) : (
              <>
                <p className="text-muted">
                  {sourceFps ? t.importer.fps(sourceFps) : t.importer.unknownFps} · {secs(duration)}
                </p>

                <label className="flex items-center gap-2 sm:gap-3">
                  <span className="w-24 shrink-0 font-semibold sm:w-32">{t.importer.rate}</span>
                  <select
                    value={targetFps}
                    onChange={(e) => chooseRate(Number(e.target.value))}
                    disabled={busy}
                    className={fieldSm}
                  >
                    {RATE_OPTIONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                        {r === DEFAULT_FLIPBOOK_FPS ? t.importer.recommended : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="space-y-2">
                  <TrimRow label={t.importer.start} value={start} min={0} max={end} disabled={busy} onChange={setStart} onUseCurrent={() => setFromPreview('start')} />
                  <TrimRow label={t.importer.end} value={end} min={start} max={duration} disabled={busy} onChange={setEnd} onUseCurrent={() => setFromPreview('end')} />
                </div>

                <p className={`rounded-xl px-4 py-3 ${tooMany || pageCount === 0 ? 'bg-warn-tint text-warn' : 'bg-white ring-1 ring-line ring-inset'}`}>
                  {plan.step ? `${t.importer.every(plan.step)} → ` : ''}
                  <b>{t.importer.summary(Math.round(plan.rate * 100) / 100, pageCount)}</b>
                  {tooMany && t.importer.tooMany(MAX_TAKE_FRAMES)}
                  {pageCount === 0 && t.importer.none}
                </p>

                <label className="flex items-center gap-2 sm:gap-3">
                  <span className="w-24 shrink-0 font-semibold sm:w-32">{t.importer.design}</span>
                  <select
                    value={designId ?? ''}
                    onChange={(e) => {
                      setDesignId(e.target.value || null)
                      writePref(PREF_DESIGN, e.target.value)
                    }}
                    disabled={busy}
                    className={`${fieldSm} flex-1`}
                  >
                    <option value="">{t.importer.plain}</option>
                    <DesignOptions designs={designs} />
                  </select>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={withCover}
                    onChange={(e) => {
                      setWithCover(e.target.checked)
                      writePref(PREF_COVER, e.target.checked ? 'on' : 'off')
                    }}
                    disabled={busy}
                    className="size-4 accent-cobalt"
                  />
                  {t.importer.cover}
                </label>

                <fieldset className="space-y-1.5">
                  <legend className="mb-1 font-semibold">{t.importer.afterExtract}</legend>
                  <label className="flex items-center gap-2">
                    <input type="radio" checked={mode === 'auto'} onChange={() => chooseMode('auto')} disabled={busy} className="size-4 accent-cobalt" />
                    {t.importer.auto}
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="radio" checked={mode === 'pick'} onChange={() => chooseMode('pick')} disabled={busy} className="size-4 accent-cobalt" />
                    {t.importer.pick}
                  </label>
                </fieldset>

                {(phase === 'ready' || phase === 'review') && (
                  <Button onClick={extract} disabled={pageCount === 0 || tooMany}>
                    {phase === 'review' ? t.importer.extractAgain : mode === 'auto' ? t.importer.extractUpload(pageCount) : t.importer.extract(pageCount)}
                  </Button>
                )}

                {(phase === 'extracting' || phase === 'uploading' || phase === 'video') && (
                  <div className="space-y-1.5">
                    <p className="flex items-center gap-2 text-muted">
                      <Spinner className="size-4" />
                      {phase === 'extracting' ? t.importer.extracting : phase === 'uploading' ? t.importer.uploading : t.importer.makingVideo}{' '}
                      {progress.done}/{progress.total}…
                    </p>
                    <div className="h-1.5 overflow-hidden rounded-full bg-line">
                      <div
                        className="h-full bg-cobalt transition-all"
                        style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }}
                      />
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      ) : null}

      {note && <p className="rounded-xl bg-warn-tint px-4 py-3 text-sm text-warn">{note}</p>}

      {failed.length > 0 && (
        <ul className="space-y-1 rounded-xl bg-danger-tint px-4 py-3 text-sm text-danger">
          <li className="font-semibold">{t.importer.someFailed}</li>
          {failed.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      )}

      {phase === 'review' && frames.length > 0 && failed.length === 0 && !note && (
        <div className="space-y-4 border-t border-line pt-5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="mr-auto text-sm text-muted">{t.importer.selected(chosen.length, frames.length)}</p>
            <Button variant="ghost" size="sm" onClick={() => setSelected(frames.map(() => true))}>
              {t.importer.selectAll}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setSelected(frames.map(() => false))}>
              {t.importer.selectNone}
            </Button>
            <Button size="sm" onClick={() => upload(chosen)} disabled={chosen.length === 0}>
              {t.importer.uploadChosen(chosen.length)}
            </Button>
          </div>
          <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
            <FlipbookPlayer frames={chosen.map((f) => f.thumbUrl)} fps={plan.rate} className="w-full max-w-60" />
            <div className="grid max-h-[420px] grid-cols-4 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-6 xl:grid-cols-8">
              {frames.map((f, i) => (
                <button
                  key={f.index}
                  type="button"
                  onClick={() => setSelected((s) => s.map((v, j) => (j === i ? !v : v)))}
                  className={`relative overflow-hidden rounded-md ring-2 ${selected[i] ? 'ring-cobalt' : 'opacity-35 ring-transparent'}`}
                  title={t.importer.pageTitle(i + 1, f.time.toFixed(2))}
                >
                  <img src={f.thumbUrl} alt="" className="block w-full" draggable={false} />
                  <span className="absolute bottom-0.5 left-0.5 rounded bg-black/60 px-1 text-[10px] text-white tabular-nums">
                    {i + 1}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function TrimRow({
  label,
  value,
  min,
  max,
  disabled,
  onChange,
  onUseCurrent,
}: {
  label: string
  value: number
  min: number
  max: number
  disabled: boolean
  onChange: (v: number) => void
  onUseCurrent: () => void
}) {
  return (
    <div className="flex items-center gap-2 sm:gap-3">
      <span className="w-24 shrink-0 font-semibold sm:w-32">{label}</span>
      <input
        type="number"
        step={0.1}
        min={min}
        max={max}
        value={Math.round(value * 10) / 10}
        disabled={disabled}
        onChange={(e) => onChange(Math.min(max, Math.max(min, Number(e.target.value) || 0)))}
        className={`${fieldSm} w-18 tabular-nums sm:w-20`}
      />
      <span className="text-muted">{t.importer.seconds}</span>
      <button type="button" onClick={onUseCurrent} disabled={disabled} className="py-2 text-[13px] font-semibold whitespace-nowrap text-cobalt underline-offset-4 hover:underline disabled:opacity-40">
        {t.importer.useCurrent}
      </button>
    </div>
  )
}
