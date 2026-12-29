import { FRAME_GROUPS, isPotreka } from '../lib/frames'
import type { Template } from '../lib/shared'

/** <option>s for a flipbook design <select>: grouped when the studio has its own designs. */
export function DesignOptions({ designs }: { designs: Template[] }) {
  const groups = FRAME_GROUPS.map((g) => ({ ...g, list: designs.filter((d) => isPotreka(d) === g.potreka) }))
  const options = (list: Template[]) =>
    list.map((d) => (
      <option key={d.id} value={d.id}>
        {d.name}
      </option>
    ))
  if (groups.some((g) => g.list.length === 0)) return <>{options(designs)}</>
  return (
    <>
      {groups.map((g) => (
        <optgroup key={g.label} label={g.designLabel}>
          {options(g.list)}
        </optgroup>
      ))}
    </>
  )
}
