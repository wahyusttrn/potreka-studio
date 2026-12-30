import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { adminApi, publicApi } from '../lib/api'
import { FRAME_GROUPS, isPotreka } from '../lib/frames'
import {
  CENTER_CROP,
  MAX_ZOOM,
  composeFrame,
  decode,
  loadImage,
  panCrop,
  resizeToJpeg,
  toBlob,
  type Crop,
} from '../lib/image'
import { THUMB_MAX_EDGE, type Photo, type Template } from '../lib/shared'
import { AdminImage } from './AdminImage'
import { Button, ErrorText, Spinner } from './ui'
import { t } from '../lib/text'

const PREVIEW_HEIGHT = 560

const overlays = new Map<string, Promise<HTMLImageElement>>()
function overlayFor(id: string) {
  let p = overlays.get(id)
  if (!p) {
    p = loadImage(publicApi.overlayUrl(id))
    overlays.set(id, p)
  }
  return p
}

/**
 * Pick a frame, tap a slot, tap a photo to put it there, drag/zoom it inside the slot.
 * Saving renders the frame at full template resolution and uploads it as a "framed" photo.
 */
export function Composer({
  sessionId,
  rawPhotos,
  templates,
  onSaved,
}: {
  sessionId: string
  rawPhotos: Photo[]
  templates: Template[]
  onSaved: (p: Photo) => void
}) {
  const [templateId, setTemplateId] = useState<string | null>(templates[0]?.id ?? null)
  const template = templates.find((tpl) => tpl.id === templateId) ?? null
  const [assigned, setAssigned] = useState<(string | null)[]>([])
  const [crops, setCrops] = useState<(Crop | undefined)[]>([])
  const [active, setActive] = useState(0)
  const [overlay, setOverlay] = useState<{ id: string; img: HTMLImageElement } | null>(null)
  // Decoded thumbnails for the live preview, kept so dragging can redraw on every move
  const [thumbs, setThumbs] = useState<ReadonlyMap<string, ImageBitmap>>(new Map())
  const [saving, setSaving] = useState(false)
  // After a save the frame is emptied for the next one; say where the saved photo went
  const [savedNote, setSavedNote] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ i: number; x: number; y: number; crop: Crop } | null>(null)

  // One entry per slot of the current frame (photo id or empty)
  const slotCount = template?.slots.length ?? 0
  const slots = Array.from({ length: slotCount }, (_, i) => assigned[i] ?? null)
  const slotsKey = slots.join(',')
  const cropOf = (i: number) => crops[i] ?? CENTER_CROP

  useEffect(() => {
    if (!template) return
    let alive = true
    overlayFor(template.id).then((img) => alive && setOverlay({ id: template.id, img }), setError)
    return () => {
      alive = false
    }
  }, [template])

  useEffect(() => {
    const missing = slotsKey.split(',').filter((id) => id && !thumbs.has(id))
    if (!missing.length) return
    let alive = true
    Promise.all(missing.map(async (id) => [id, await decode(await adminApi.photoBlob(id, 'thumb'))] as const))
      .then((loaded) => {
        if (alive) setThumbs((prev) => new Map([...prev, ...loaded]))
      })
      .catch(setError)
    return () => {
      alive = false
    }
  }, [slotsKey, thumbs])

  // Live preview from thumbnails (fast); the saved file uses full-size photos.
  const ready = !!template && overlay?.id === template.id
  useEffect(() => {
    const c = canvasRef.current
    if (!template || !overlay || overlay.id !== template.id || !c) return
    const bitmaps = slotsKey.split(',').map((id) => (id && thumbs.get(id)) || null)
    const frame = composeFrame(template, overlay.img, bitmaps, PREVIEW_HEIGHT / template.height, crops)
    c.width = frame.width
    c.height = frame.height
    c.getContext('2d')!.drawImage(frame, 0, 0)
  }, [template, overlay, thumbs, slotsKey, crops])

  // Mouse wheel zooms the selected photo. Native listener: React's wheel handlers are passive.
  useEffect(() => {
    const el = previewRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-pan]')
      if (!target) return
      e.preventDefault()
      const i = Number(target.dataset.pan)
      setCrops((prev) => {
        const next = [...prev]
        const crop = prev[i] ?? CENTER_CROP
        next[i] = { ...crop, zoom: clampZoom(crop.zoom * Math.exp(-e.deltaY * 0.002)) }
        return next
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [ready])

  function setCrop(i: number, crop: Crop) {
    setCrops((prev) => {
      const next = [...prev]
      next[i] = crop
      return next
    })
  }

  function chooseTemplate(id: string) {
    setTemplateId(id)
    setAssigned([])
    setCrops([])
    setActive(0)
  }

  function assign(photoId: string) {
    const next = [...slots]
    next[active] = photoId
    setAssigned(next)
    setCrop(active, CENTER_CROP) // a new photo starts centred
    // jump to the next empty slot, if any
    const empty = next.findIndex((s, i) => !s && i !== active)
    if (empty >= 0) setActive(empty)
  }

  function autofill() {
    setAssigned(Array.from({ length: slotCount }, (_, i) => rawPhotos[i]?.id ?? null))
    setCrops([])
  }

  function clear() {
    setAssigned([])
    setCrops([])
  }

  // Drag the selected slot's photo to move it (a tap on another slot just selects that slot)
  function startDrag(e: PointerEvent<HTMLButtonElement>, i: number) {
    if (i !== active || !slots[i]) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { i, x: e.clientX, y: e.clientY, crop: cropOf(i) }
  }

  function moveDrag(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current
    const thumb = d && thumbs.get(slots[d.i] ?? '')
    if (!d || !thumb || !template) return
    const box = e.currentTarget.getBoundingClientRect()
    const dx = (e.clientX - d.x) / box.width
    const dy = (e.clientY - d.y) / box.height
    setCrop(d.i, panCrop(thumb, template.slots[d.i], d.crop, dx, dy))
  }

  function endDrag() {
    drag.current = null
  }

  async function save() {
    if (!template) return
    setSaving(true)
    setError(null)
    try {
      const overlay = await overlayFor(template.id)
      const bitmaps = await Promise.all(slots.map(async (id) => (id ? decode(await adminApi.photoBlob(id, 'full')) : null)))
      const canvas = composeFrame(template, overlay, bitmaps, 1, crops)
      bitmaps.forEach((b) => b?.close())
      const full = await toBlob(canvas, 'image/jpeg', 0.92)
      const thumb = await resizeToJpeg(canvas, THUMB_MAX_EDGE, 0.8)
      const photo = await adminApi.uploadPhoto({
        sessionId,
        kind: 'framed',
        full,
        thumb: thumb.blob,
        width: canvas.width,
        height: canvas.height,
        templateId: template.id,
      })
      onSaved(photo)
      clear()
      setSavedNote(true)
      setActive(0)
    } catch (e) {
      setError(e)
    } finally {
      setSaving(false)
    }
  }

  if (templates.length === 0) {
    return <p className="text-muted">{t.composer.noFrames}</p>
  }
  if (rawPhotos.length === 0) {
    return <p className="text-muted">{t.composer.noPhotos}</p>
  }

  const filled = slots.filter(Boolean).length
  const activeFilled = !!slots[active]

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        {FRAME_GROUPS.map((g) => {
          const list = templates.filter((tpl) => isPotreka(tpl) === g.potreka)
          if (!list.length) return null
          return (
            <div key={g.label} className="flex flex-wrap items-center gap-2">
              {/* Only label the groups when the studio has frames of its own */}
              {templates.some((tpl) => !isPotreka(tpl)) && <span className="w-full text-sm font-semibold text-muted">{g.label}</span>}
              {list.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => chooseTemplate(tpl.id)}
                  className={`min-h-10 rounded-full px-4 py-2 text-sm font-semibold ring-1 ring-inset ${
                    tpl.id === templateId ? 'bg-cobalt-tint text-cobalt ring-cobalt' : 'bg-white text-ink ring-field hover:bg-hover'
                  }`}
                >
                  {tpl.name} <span className="opacity-70">· {tpl.slots.length}</span>
                </button>
              ))}
            </div>
          )
        })}
      </div>

      {template && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[auto_1fr]">
          {/* Preview with clickable slots; the selected photo can be dragged and zoomed */}
          {/* Sized by width so it shrinks on a phone instead of sticking out */}
          <div className="mx-auto max-w-full space-y-2" style={{ width: (PREVIEW_HEIGHT * template.width) / template.height }}>
            <div
              ref={previewRef}
              className="relative w-full overflow-hidden rounded-lg ring-1 ring-line"
              style={{ aspectRatio: `${template.width} / ${template.height}` }}
            >
              <canvas ref={canvasRef} aria-label={t.composer.preview} className="absolute inset-0 size-full" />
              {!ready && (
                <div className="absolute inset-0 grid place-items-center bg-quiet">
                  <Spinner />
                </div>
              )}
              {template.slots.map((s, i) => {
                const pannable = i === active && !!slots[i]
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setActive(i)}
                    onPointerDown={(e) => startDrag(e, i)}
                    onPointerMove={moveDrag}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    data-pan={pannable ? i : undefined}
                    aria-label={t.composer.slot(i + 1)}
                    className={`absolute grid place-items-center transition-shadow ${
                      i === active ? 'ring-4 ring-cobalt ring-inset' : 'hover:ring-2 hover:ring-white/80 hover:ring-inset'
                    } ${pannable ? 'cursor-move touch-none' : ''}`}
                    style={{
                      left: `${(s.x / template.width) * 100}%`,
                      top: `${(s.y / template.height) * 100}%`,
                      width: `${(s.w / template.width) * 100}%`,
                      height: `${(s.h / template.height) * 100}%`,
                    }}
                  >
                    {!slots[i] && (
                      <span className="rounded-full bg-ink/75 px-2 py-0.5 text-xs font-bold text-white">
                        {i + 1}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
            {activeFilled && (
              <div className="flex items-center gap-2 text-sm">
                <span className="shrink-0 font-semibold">{t.composer.zoom}</span>
                <input
                  type="range"
                  min={1}
                  max={MAX_ZOOM}
                  step={0.01}
                  value={cropOf(active).zoom}
                  onChange={(e) => setCrop(active, { ...cropOf(active), zoom: Number(e.target.value) })}
                  aria-label={t.composer.zoomSlot(active + 1)}
                  className="min-w-0 flex-1 accent-cobalt"
                />
                <Button variant="ghost" size="sm" onClick={() => setCrop(active, CENTER_CROP)} className="shrink-0">
                  {t.composer.reset}
                </Button>
              </div>
            )}
          </div>

          {/* Photo picker */}
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <p className="mr-auto text-sm text-muted">
                {t.composer.help(active + 1)} {activeFilled ? t.composer.helpFilled : filled > 0 && t.composer.helpOthers}{' '}
                {t.composer.filled(filled, slotCount)}
              </p>
              <Button variant="ghost" size="sm" onClick={autofill}>
                {t.composer.autofill}
              </Button>
              <Button variant="ghost" size="sm" onClick={clear} disabled={!filled}>
                {t.composer.clear}
              </Button>
            </div>
            {/* The scroll box wraps the grid: a grid with its own max-height lets iPhone Safari squeeze the
                square rows to fit, so the photos piled on top of each other */}
            <div className="max-h-[480px] overflow-y-auto pr-1">
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-5">
                {rawPhotos.map((p) => {
                  const at = slots.indexOf(p.id)
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => assign(p.id)}
                      className={`relative aspect-square overflow-hidden rounded-lg ring-2 ${
                        at >= 0 ? 'ring-cobalt' : 'ring-transparent hover:ring-field'
                      }`}
                    >
                      <AdminImage id={p.id} className="absolute inset-0 size-full object-cover" />
                      {at >= 0 && (
                        <span className="absolute top-1 left-1 rounded-full bg-cobalt px-2 text-xs font-bold text-white">
                          {at + 1}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
            <ErrorText error={error} />
            {savedNote && filled === 0 && <p className="text-[15px] text-muted">{t.composer.saved}</p>}
            <Button onClick={save} disabled={saving || filled === 0} className="w-full sm:w-auto">
              {saving
                ? t.composer.rendering
                : filled > 0 && filled < slotCount
                  ? t.composer.saveEmpty(slotCount - filled)
                  : t.composer.save}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

function clampZoom(z: number) {
  return Math.min(MAX_ZOOM, Math.max(1, z))
}
