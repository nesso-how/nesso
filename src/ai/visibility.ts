import type { DocumentDelta } from '../store/delta.ts'
import type { HostState } from '../store/types.ts'

export function isVisibleEdit({
  base,
  next,
  delta,
}: {
  readonly base: HostState
  readonly next: HostState
  readonly delta: DocumentDelta
}): boolean {
  if (delta.pinnedMapIds.length || delta.mapGroups.length) return false
  const active = next.workspace.activeMapId
  if (!delta.maps.every((map) => active !== null && (map.id === active || !map.before)))
    return false
  if (active === null) return true
  const visibleIn = (state: HostState): ((id: string) => boolean) => {
    const members = new Set(
      state.workspace.maps.find(({ id }) => id === active)?.members.map(({ id }) => id),
    )
    return (id) => members.has(id)
  }
  const [before, after] = [visibleIn(base), visibleIn(next)]
  const shows = (
    visible: (id: string) => boolean,
    relation: DocumentDelta['relations'][number]['before'],
  ) => !!relation && visible(relation.value.source) && visible(relation.value.target)
  // Check the map the user will land on, looking at its old membership for removals.
  return (
    delta.concepts.every((change) => (change.after ? after : before)(change.id)) &&
    delta.relations.every((change) =>
      change.after ? shows(after, change.after) : shows(before, change.before),
    )
  )
}
