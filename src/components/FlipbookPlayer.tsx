import { useEffect, useState, type ReactNode } from 'react'
import { Spinner } from './ui'
import { t } from '../lib/text'

/**
 * Plays flipbook pages as an animation (a digital preview of the printed flipbook).
 * Tap to pause/play; drag the slider to flip page by page.
 */
export function FlipbookPlayer({
  frames,
  fps,
  className = '',
  dark = false,
  behind,
}: {
  frames: string[]
  fps: number
  className?: string
  dark?: boolean
  /** Drawn behind the pages only (not the slider), e.g. the tilted page from the mockups */
  behind?: ReactNode
}) {
  const [page, setPage] = useState(0)
  const [playing, setPlaying] = useState(true)
  const framesKey = frames.join('|')
  // Which set of frames has finished preloading (ready = the current set has)
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const ready = loadedKey === framesKey

  // Preload every page so playback doesn't stutter while images download.
  useEffect(() => {
    let alive = true
    Promise.all(
      framesKey
        .split('|')
        .filter(Boolean)
        .map((src) => {
          const img = new Image()
          img.src = src
          return img.decode().catch(() => {})
        }),
    ).then(() => alive && setLoadedKey(framesKey))
    return () => {
      alive = false
    }
  }, [framesKey])

  useEffect(() => {
    if (!playing || !ready || frames.length < 2) return
    const id = setInterval(() => setPage((p) => (p + 1) % frames.length), 1000 / fps)
    return () => clearInterval(id)
  }, [playing, ready, fps, frames.length])

  if (frames.length === 0) return null
  const current = page % frames.length
  const muted = dark ? 'text-white/70' : 'text-muted'

  return (
    <div className={className}>
      <div className="relative">
        {behind}
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          className="relative block w-full overflow-hidden rounded-lg bg-quiet"
          aria-label={playing ? t.player.pauseLabel : t.player.playLabel}
        >
          <img src={frames[current]} alt={t.player.page(current + 1)} className="block w-full" draggable={false} />
          {!ready && (
            <span className="absolute inset-0 grid place-items-center bg-white/40">
              <Spinner />
            </span>
          )}
          {ready && !playing && (
            <span className="absolute inset-0 grid place-items-center bg-black/20">
              <span className="rounded-full bg-white px-5 py-2 text-sm font-bold text-ink">{t.player.play}</span>
            </span>
          )}
        </button>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <input
          type="range"
          min={0}
          max={frames.length - 1}
          value={current}
          onChange={(e) => {
            setPlaying(false)
            setPage(Number(e.target.value))
          }}
          className="flex-1 accent-cobalt"
          aria-label={t.player.flip}
        />
        <span className={`text-xs tabular-nums ${muted}`}>
          {current + 1}/{frames.length}
        </span>
      </div>
    </div>
  )
}
