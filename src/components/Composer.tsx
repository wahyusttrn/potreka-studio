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
  const template = templates.find((t) => t.id === templateId) ?? null
  const [assigned, setAssigned] = useState<(string | null)[]>([])
  const [crops, setCrops] = useState<(Crop | undefined)[]>([])
  const [active, setActive] = useState(0)
  const [overlay, setOverlay] = useState<{ id: string; img: HTMLImageElement } | null>(null)
  // Decoded thumbnails for the live preview, kept so dragging can redraw on every move
  const [thumbs, setThumbs] = useState<ReadonlyMap<string, ImageBitmap>>(new Map())
  const [saving, setSaving] = useState(false)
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
      setActive(0)
    } catch (e) {
      setError(e)
    } finally {
      setSaving(false)
    }
  }

  if (templates.length === 0) {
    return <p className="text-sm text-stone-500">No frames yet. Add one under Frames first.</p>
  }
  if (rawPhotos.length === 0) {
    return <p className="text-sm text-stone-500">Upload photos first, then pick them for the frame here.</p>
  }

  const filled = slots.filter(Boolean).length
  const activeFilled = !!slots[active]

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        {FRAME_GROUPS.map((g) => {
          const list = templates.filter((t) => isPotreka(t) === g.potreka)
          if (!list.length) return null
          return (
            <div key={g.label} className="flex flex-wrap items-center gap-2">
              {/* Only label the groups when the studio has frames of its own */}
              {templates.some((t) => !isPotreka(t)) && <span className="w-full text-xs text-stone-500">{g.label}</span>}
              {list.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => chooseTemplate(t.id)}
                  className={`rounded-lg px-3 py-1.5 text-sm ring-1 ${
                    t.id === templateId ? 'bg-stone-900 text-white ring-stone-900' : 'bg-white ring-stone-300 hover:bg-stone-100'
                  }`}
                >
                  {t.name} <span className="opacity-60">· {t.slots.length}</span>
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
              className="relative w-full overflow-hidden rounded-lg shadow-md ring-1 ring-stone-200"
              style={{ aspectRatio: `${template.width} / ${template.height}` }}
            >
              <canvas ref={canvasRef} aria-label="Frame preview" className="absolute inset-0 size-full" />
              {!ready && (
                <div className="absolute inset-0 grid place-items-center bg-stone-100">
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
                    aria-label={`Slot ${i + 1}`}
                    className={`absolute grid place-items-center transition-shadow ${
                      i === active ? 'ring-4 ring-amber-400 ring-inset' : 'hover:ring-2 hover:ring-white/80 hover:ring-inset'
                    } ${pannable ? 'cursor-move touch-none' : ''}`}
                    style={{
                      left: `${(s.x / template.width) * 100}%`,
                      top: `${(s.y / template.height) * 100}%`,
                      width: `${(s.w / template.width) * 100}%`,
                      height: `${(s.h / template.height) * 100}%`,
                    }}
                  >
                    {!slots[i] && (
                      <span className="rounded-full bg-stone-900/70 px-2 py-0.5 text-xs font-medium text-white">
                        {i + 1}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
            {activeFilled && (
              <div className="flex items-center gap-2 text-sm text-stone-600">
                <span className="shrink-0">Zoom</span>
                <input
                  type="range"
                  min={1}
                  max={MAX_ZOOM}
                  step={0.01}
                  value={cropOf(active).zoom}
                  onChange={(e) => setCrop(active, { ...cropOf(active), zoom: Number(e.target.value) })}
                  aria-label={`Zoom slot ${active + 1}`}
                  className="min-w-0 flex-1 accent-stone-900"
                />
                <button
                  type="button"
                  onClick={() => setCrop(active, CENTER_CROP)}
                  className="shrink-0 rounded px-2 py-1 hover:bg-stone-100"
                >
                  Reset
                </button>
              </div>
            )}
          </div>

          {/* Photo picker */}
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <p className="mr-auto text-sm text-stone-600">
                Slot <b>{active + 1}</b> selected, so tap a photo to place it.{' '}
                {activeFilled
                  ? 'Drag it in the frame to move it, and use Zoom to enlarge it.'
                  : filled > 0 && 'Tap a filled slot to move or zoom its photo.'}{' '}
                {filled}/{slotCount} filled.
              </p>
              <Button variant="ghost" onClick={autofill}>
                Auto-fill
              </Button>
              <Button variant="ghost" onClick={clear} disabled={!filled}>
                Clear
              </Button>
            </div>
            <div className="grid max-h-[480px] grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-4 xl:grid-cols-5">
              {rawPhotos.map((p) => {
                const at = slots.indexOf(p.id)
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => assign(p.id)}
                    className={`relative aspect-square overflow-hidden rounded-lg ring-2 ${
                      at >= 0 ? 'ring-amber-400' : 'ring-transparent hover:ring-stone-400'
                    }`}
                  >
                    <AdminImage id={p.id} className="size-full object-cover" />
                    {at >= 0 && (
                      <span className="absolute top-1 left-1 rounded-full bg-amber-400 px-1.5 text-xs font-semibold">
                        {at + 1}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
            <ErrorText error={error} />
            <Button onClick={save} disabled={saving || filled === 0} className="w-full sm:w-auto">
              {saving ? 'Rendering…' : filled < slotCount ? `Save framed photo (${slotCount - filled} empty)` : 'Save framed photo'}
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
