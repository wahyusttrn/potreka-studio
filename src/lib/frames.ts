// Frames (templates) come in two groups: the studio's own and Potreka frames (studio_id null),
// which every studio can use and none can change. The database only returns those two groups.
import type { Template } from './shared'

export const isPotreka = (t: Template) => t.studio_id === null

/** The studio's own frames first (so they're the default), then Potreka frames; order kept within each. */
export function ownFirst(list: Template[]): Template[] {
  return [...list.filter((t) => !isPotreka(t)), ...list.filter(isPotreka)]
}

export const FRAME_GROUPS = [
  { potreka: false, label: 'Your frames', designLabel: 'Your designs' },
  { potreka: true, label: 'Potreka frames', designLabel: 'Potreka designs' },
] as const
