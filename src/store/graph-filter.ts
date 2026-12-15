import type { GraphFilterTerm, GraphSnapshot, WorkspaceMap, WorkspaceState } from '@nesso-how/core'
import type { GraphOverlay } from '@nesso-how/knowledge-graph/overlay'
import { fail } from './settings.ts'
import type { HostOperation, HostState } from './types.ts'

const noTerms: readonly GraphFilterTerm[] = []

const hues = 8

const hash = (id: string) => {
  let value = 0
  for (const char of id) value = Math.imul(value ^ char.codePointAt(0)!, 0x01000193)
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b)
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35)
  return (value ^ (value >>> 16)) >>> 0
}

export const outlineColors = (ids: readonly string[]): string[] => {
  const used = new Set<number>()
  let parity: number | undefined
  return ids.map((id) => {
    const start = hash(id) % hues
    const order = Array.from({ length: hues }, (_, step) => (start + step) % hues)
    const free = order.filter((slot) => !used.has(slot))
    const slot = free.find((slot) => slot % 2 === (parity ?? slot % 2)) ?? free[0] ?? start
    parity ??= slot % 2
    used.add(slot)
    return `oklch(0.68 0.08 ${25 + (360 / hues) * slot})`
  })
}

export const filterTerms = (workspace: WorkspaceState): readonly GraphFilterTerm[] =>
  workspace.graphFilterTerms ?? noTerms

const findTerm = (
  terms: readonly GraphFilterTerm[],
  kind: GraphFilterTerm['kind'],
  id: string | null,
) => terms.find((term) => term.kind === kind && term.id === id)

const matchingConceptIds = (
  concepts: GraphSnapshot['concepts'],
  maps: readonly WorkspaceMap[],
  mapped: ReadonlySet<string>,
  terms: readonly GraphFilterTerm[],
): ReadonlySet<string> | null => {
  if (!terms.length) return null
  const includes = terms.some(({ exclude }) => !exclude)
  const keeps = (map: WorkspaceMap | null) => {
    const own = findTerm(terms, 'map', map?.id ?? null)
    const group = map && findTerm(terms, 'group', map.groupId ?? null)
    return !own?.exclude && !group?.exclude && (!includes || !!own || !!group)
  }
  const kept = new Set(maps.flatMap((map) => (keeps(map) ? map.members.map(({ id }) => id) : [])))
  const unmapped = keeps(null)
  return new Set(
    concepts.flatMap(({ id }) => ((mapped.has(id) ? kept.has(id) : unmapped) ? [id] : [])),
  )
}

export const cycleTerm = (
  terms: readonly GraphFilterTerm[],
  kind: GraphFilterTerm['kind'],
  id: string | null,
): GraphFilterTerm[] => {
  const term = findTerm(terms, kind, id)
  const rest = terms.filter((item) => item !== term)
  return term?.exclude ? rest : [...rest, { kind, id, exclude: !!term }]
}

export const termState = (
  terms: readonly GraphFilterTerm[],
  kind: GraphFilterTerm['kind'],
  id: string | null,
): 'include' | 'exclude' | undefined => {
  const term = findTerm(terms, kind, id)
  return term && (term.exclude ? 'exclude' : 'include')
}

const withFilterField = <K extends 'graphFilterTerms' | 'collapsedFilterGroupIds'>(
  workspace: WorkspaceState,
  key: K,
  items: NonNullable<WorkspaceState[K]>,
): WorkspaceState => {
  if (items.length) return { ...workspace, [key]: items }
  if (workspace[key] === undefined) return workspace
  const next = { ...workspace }
  delete next[key]
  return next
}

export const applyGraphFilterOperation = (
  workspace: WorkspaceState,
  operation: Extract<HostOperation, { kind: 'graph-filter.set' | 'graph-filter.setGroupOpen' }>,
  exists: Record<GraphFilterTerm['kind'], (id: string) => boolean>,
): WorkspaceState => {
  if (operation.kind === 'graph-filter.set') {
    for (const { kind, id } of operation.terms)
      if (id !== null && !exists[kind](id))
        fail('graph-filter.terms', kind === 'map' ? 'Unknown map' : 'Unknown group')
    return withFilterField(workspace, 'graphFilterTerms', [...operation.terms])
  }
  const { id, open } = operation
  if (!exists.group(id)) fail('map-group.id', 'Unknown group')
  if (typeof open !== 'boolean') fail('map-group.open', 'Expected a boolean')
  const collapsed = workspace.collapsedFilterGroupIds ?? []
  if (!collapsed.includes(id) === open) return workspace
  return withFilterField(
    workspace,
    'collapsedFilterGroupIds',
    open ? collapsed.filter((item) => item !== id) : [...collapsed, id],
  )
}

export const pruneGraphFilter = (workspace: WorkspaceState): WorkspaceState => {
  const { graphFilterTerms, collapsedFilterGroupIds } = workspace
  if (!graphFilterTerms?.length && !collapsedFilterGroupIds?.length) return workspace
  const maps = new Set(workspace.maps.map(({ id }) => id))
  const groups = new Set(workspace.mapGroups.map(({ id }) => id))
  const terms = (graphFilterTerms ?? []).filter(
    ({ kind, id }) => id === null || (kind === 'map' ? maps : groups).has(id),
  )
  const collapsed = (collapsedFilterGroupIds ?? []).filter((id) => groups.has(id))
  return terms.length === (graphFilterTerms?.length ?? 0) &&
    collapsed.length === (collapsedFilterGroupIds?.length ?? 0)
    ? workspace
    : withFilterField(
        withFilterField(workspace, 'graphFilterTerms', terms),
        'collapsedFilterGroupIds',
        collapsed,
      )
}

const outlinedMapIds = (
  terms: readonly GraphFilterTerm[],
  highlightedMapId: string | null,
): string[] => {
  const ids = terms.flatMap(({ kind, id, exclude }) =>
    kind === 'map' && id !== null && !exclude ? [id] : [],
  )
  return highlightedMapId === null || ids.includes(highlightedMapId)
    ? ids
    : [...ids, highlightedMapId]
}

const overlays = new WeakMap<
  readonly GraphFilterTerm[],
  {
    concepts: GraphSnapshot['concepts']
    maps: readonly WorkspaceMap[]
    highlightedMapId: string | null
    value: GraphOverlay
  }
>()

export const graphOverlay = ({ graph, workspace, highlightedMapId }: HostState): GraphOverlay => {
  const { maps } = workspace
  const terms = filterTerms(workspace)
  const cached = overlays.get(terms)
  const sameGraph = cached?.concepts === graph.concepts && cached.maps === maps
  if (sameGraph && cached.highlightedMapId === highlightedMapId) return cached.value
  const members = (id: string | null) =>
    new Set(maps.find((map) => map.id === id)?.members.map(({ id }) => id))
  const mapped = new Set(maps.flatMap((map) => map.members.map(({ id }) => id)))
  const filtered = sameGraph
    ? cached.value.filtered
    : matchingConceptIds(graph.concepts, maps, mapped, terms)
  const outlined = outlinedMapIds(terms, highlightedMapId)
  const value: GraphOverlay = {
    filtered,
    focus: highlightedMapId === null ? filtered : members(highlightedMapId),
    outlines: outlineColors(outlined).map((color, index) => ({
      id: outlined[index],
      color,
      members: members(outlined[index]),
    })),
    unmapped: new Set(graph.concepts.flatMap(({ id }) => (mapped.has(id) ? [] : [id]))),
  }
  overlays.set(terms, { concepts: graph.concepts, maps, highlightedMapId, value })
  return value
}
