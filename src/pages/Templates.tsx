import { useEffect, useState, type CSSProperties } from 'react'
import { field, fieldSm } from '../components/styles'
import { Button, Card, ErrorText, Field, Spinner } from '../components/ui'
import { useAllowed, useStudio } from '../components/useStudio'
import { adminApi, publicApi } from '../lib/api'
import { FRAME_GROUPS, isPotreka } from '../lib/frames'
import { detectSlots, loadImage, toBlob } from '../lib/image'
import type { Slot, Template, TemplateKind } from '../lib/shared'
import { supabase } from '../lib/supabase'
import { t } from '../lib/text'


export function Templates() {
  const { reloadPlan } = useStudio()
  const [templates, setTemplates] = useState<Template[] | null>(null)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    supabase
      .from('templates')
      .select('*')
      .order('created_at')
      .then(({ data, error }) => (error ? setError(error) : setTemplates(data)))
  }, [])

  async function remove(tpl: Template) {
    if (!window.confirm(t.frames.confirmDelete(tpl.name, tpl.kind))) return
    try {
      await adminApi.deleteTemplate(tpl.id)
      setTemplates((all) => all?.filter((x) => x.id !== tpl.id) ?? null)
      reloadPlan()
    } catch (e) {
      setError(e)
    }
  }

  return (
    <div className="space-y-10">
      <h1 className="font-display text-[40px] leading-[44px] font-extrabold tracking-tight sm:text-5xl sm:leading-[52px]">
        {t.nav.frames}
      </h1>
      <NewTemplate
        onCreated={(tpl) => {
          setTemplates((all) => [...(all ?? []), tpl])
          reloadPlan()
        }}
      />
      <ErrorText error={error} />
      {!templates ? (
        <Spinner />
      ) : (
        (['photo', 'flipbook'] as const).map((kind) => {
          const ofKind = templates.filter((tpl) => tpl.kind === kind)
          return (
            <section key={kind} className="space-y-5">
              <h2 className="font-display text-2xl leading-[30px] font-bold">{t.frames.kind[kind]}</h2>
              {FRAME_GROUPS.map((g) => {
                const list = ofKind.filter((tpl) => isPotreka(tpl) === g.potreka)
                return (
                  <div key={g.label} className="space-y-3">
                    <h3 className="text-sm font-semibold">
                      {g.label} <span className="font-normal text-muted">({list.length})</span>
                    </h3>
                    {g.potreka && list.length > 0 && <p className="text-[13px] leading-[18px] text-muted">{t.frames.potrekaNote}</p>}
                    {list.length === 0 ? (
                      <p className="text-sm text-muted">{g.potreka ? t.frames.none : t.frames.noneYet}</p>
                    ) : (
                      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                        {list.map((tpl) => (
                          <div key={tpl.id} className="space-y-2">
                            <img
                              src={publicApi.overlayUrl(tpl.id)}
                              alt={tpl.name}
                              className="checker w-full rounded-lg object-contain ring-1 ring-line"
                              style={{ aspectRatio: `${tpl.width} / ${tpl.height}` }}
                            />
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold">{tpl.name}</p>
                                <p className="text-[13px] leading-[18px] text-muted">
                                  {t.frames.size(tpl.width, tpl.height)}
                                  {tpl.kind === 'photo' ? t.frames.slots(tpl.slots.length) : ''}
                                </p>
                              </div>
                              {!isPotreka(tpl) && (
                                <button type="button" onClick={() => remove(tpl)} className="text-[13px] font-semibold text-danger hover:underline">
                                  {t.common.delete}
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </section>
          )
        })
      )}
    </div>
  )
}

interface Draft {
  name: string
  kind: TemplateKind
  png: Blob
  previewUrl: string
  width: number
  height: number
  slots: Slot[]
}

/** Upload a PNG/SVG frame with transparent holes → slots are detected automatically. */
function NewTemplate({ onCreated }: { onCreated: (tpl: Template) => void }) {
  const { plan } = useStudio()
  const allowed = useAllowed()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  async function load(src: string, name: string, kind: TemplateKind) {
    setError(null)
    try {
      const img = await loadImage(src)
      const width = img.naturalWidth
      const height = img.naturalHeight
      if (!width || !height) throw new Error(t.frames.noSize)
      // Rasterise to PNG at native size so SVG/WebP all end up the same.
      const c = document.createElement('canvas')
      c.width = width
      c.height = height
      c.getContext('2d')!.drawImage(img, 0, 0)
      const slots = detectSlots(c)
      const png = await toBlob(c, 'image/png')
      setDraft({ name, kind, png, previewUrl: URL.createObjectURL(png), width, height, slots })
      if (!slots.length) setError(t.frames.noHoles)
    } catch (e) {
      setError(e)
    }
  }

  function updateSlot(i: number, key: keyof Slot, value: number) {
    setDraft((d) => d && { ...d, slots: d.slots.map((s, j) => (j === i ? { ...s, [key]: value } : s)) })
  }

  async function save() {
    if (!draft) return
    setBusy(true)
    setError(null)
    try {
      const created = await adminApi.createTemplate({
        name: draft.name.trim() || t.frames.untitled,
        kind: draft.kind,
        overlay: draft.png,
        width: draft.width,
        height: draft.height,
        slots: draft.slots,
      })
      onCreated(created)
      setDraft(null)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display mr-auto text-2xl leading-[30px] font-bold">{t.frames.addTitle}</h2>
        {allowed.frame && (
        <label className="inline-flex min-h-12 cursor-pointer items-center rounded-full bg-cobalt-gradient px-6 py-3 text-base font-bold text-white hover:bg-cobalt-gradient-dark focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-cobalt">
          {t.frames.upload}
          <input
            type="file"
            accept="image/png,image/svg+xml,image/webp"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) load(URL.createObjectURL(f), f.name.replace(/\.\w+$/, ''), 'photo')
              e.target.value = ''
            }}
          />
        </label>
        )}
      </div>
      <p className="max-w-[30rem] text-sm text-muted">
        {allowed.frame ? t.frames.help : allowed.create ? t.plan.frameLimit(plan.limits.ownFrames ?? 0) : t.plan.cantCreate}
      </p>

      <ErrorText error={error} />

      {draft && (
        <div className="grid gap-6 md:grid-cols-[auto_minmax(0,1fr)]">
          {/* Phones: as wide as the screen allows (capped at 420px tall); desktop: 420px tall */}
          <div
            className="checker relative mx-auto w-[min(100%,var(--preview-w))] overflow-hidden rounded-lg ring-1 ring-line md:h-[420px] md:w-auto"
            style={{ aspectRatio: `${draft.width} / ${draft.height}`, '--preview-w': `${(420 * draft.width) / draft.height}px` } as CSSProperties}
          >
            <img src={draft.previewUrl} alt="" className="absolute inset-0 size-full" />
            {draft.slots.map((s, i) => (
              <div
                key={i}
                className="absolute grid place-items-center border-2 border-cobalt bg-cobalt/15"
                style={{
                  left: `${(s.x / draft.width) * 100}%`,
                  top: `${(s.y / draft.height) * 100}%`,
                  width: `${(s.w / draft.width) * 100}%`,
                  height: `${(s.h / draft.height) * 100}%`,
                }}
              >
                <span className="rounded-full bg-cobalt px-2 text-xs font-bold text-white">{i + 1}</span>
              </div>
            ))}
          </div>

          <div className="space-y-4">
            <Field label={t.frames.name}>
              <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={field} />
            </Field>
            <fieldset className="flex flex-wrap gap-4 text-sm">
              {(['photo', 'flipbook'] as const).map((k) => (
                <label key={k} className="flex items-center gap-2">
                  <input
                    type="radio"
                    checked={draft.kind === k}
                    disabled={k === 'flipbook' && !plan.limits.flipbook}
                    onChange={() => setDraft({ ...draft, kind: k })}
                    className="size-4 accent-cobalt"
                  />
                  {k === 'photo' ? t.frames.kindPhoto : t.frames.kindFlipbook}
                  {k === 'flipbook' && !plan.limits.flipbook && <span className="text-muted">({t.plan.noFlipbook})</span>}
                </label>
              ))}
            </fieldset>
            <p className="text-sm text-muted">{t.frames.found(draft.width, draft.height, draft.slots.length)}</p>
            {draft.kind === 'flipbook' && draft.slots.length !== 1 && (
              <p className="rounded-xl bg-warn-tint px-4 py-3 text-sm text-warn">{t.frames.needOne(draft.slots.length)}</p>
            )}
            {draft.slots.length > 0 && (
              <table className="w-full text-sm">
                <thead className="text-left text-[13px] text-muted">
                  <tr>
                    <th className="py-1">#</th>
                    {(['x', 'y', 'w', 'h'] as const).map((k) => (
                      <th key={k} className="py-1">
                        {k}
                      </th>
                    ))}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {draft.slots.map((s, i) => (
                    <tr key={i}>
                      <td className="py-1 pr-2 font-semibold">{i + 1}</td>
                      {(['x', 'y', 'w', 'h'] as const).map((k) => (
                        <td key={k} className="py-1 pr-2">
                          <input
                            type="number"
                            value={s[k]}
                            onChange={(e) => updateSlot(i, k, Number(e.target.value))}
                            className={`${fieldSm} w-full px-2 tabular-nums sm:w-20`}
                          />
                        </td>
                      ))}
                      <td>
                        <button
                          type="button"
                          onClick={() => setDraft({ ...draft, slots: draft.slots.filter((_, j) => j !== i) })}
                          className="px-1 py-2 text-[13px] font-semibold text-danger hover:underline"
                        >
                          {t.frames.remove}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="flex gap-2">
              <Button onClick={save} disabled={busy || draft.slots.length === 0 || (draft.kind === 'flipbook' && draft.slots.length !== 1)}>
                {busy ? t.common.saving : t.frames.saveFrame}
              </Button>
              <Button variant="ghost" onClick={() => setDraft(null)}>
                {t.common.cancel}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Card>
  )
}
