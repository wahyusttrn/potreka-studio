// Frames (templates) come in two groups: the studio's own and Potreka frames (studio_id null),
// which every studio can use and none can change. The database only returns those two groups.
import type { Template } from './shared'
import { t } from './text'

export const isPotreka = (t: Template) => t.studio_id === null

/** The studio's own frames first (so they're the default), then Potreka frames; order kept within each. */
export function ownFirst(list: Template[]): Template[] {
  return [...list.filter((t) => !isPotreka(t)), ...list.filter(isPotreka)]
}

export const FRAME_GROUPS = [
  { potreka: false, label: t.frames.yours, designLabel: t.frames.yourDesigns },
  { potreka: true, label: t.frames.potreka, designLabel: t.frames.potrekaDesigns },
] as const
