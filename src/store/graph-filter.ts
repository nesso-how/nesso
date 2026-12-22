import type { GraphFilterTerm, GraphSnapshot, WorkspaceMap, WorkspaceState } from '@nesso-how/core'
import type { GraphOverlay } from '@nesso-how/knowledge-graph/overlay'
import { fail } from './settings.ts'
import type { GraphHighlight, HostOperation, HostState } from './types.ts'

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

export const toggleTerm = (
  terms: readonly GraphFilterTerm[],
  { kind, id, exclude }: GraphFilterTerm,
): GraphFilterTerm[] => {
  const term = findTerm(terms, kind, id)
  const rest = terms.filter((item) => item !== term)
  return term?.exclude === exclude ? rest : [...rest, { kind, id, exclude }]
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
  if (id !== null && !exists.group(id)) fail('map-group.id', 'Unknown group')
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
  const collapsed = (collapsedFilterGroupIds ?? []).filter((id) => id === null || groups.has(id))
  return terms.length === (graphFilterTerms?.length ?? 0) &&
    collapsed.length === (collapsedFilterGroupIds?.length ?? 0)
    ? workspace
    : withFilterField(
        withFilterField(workspace, 'graphFilterTerms', terms),
        'collapsedFilterGroupIds',
        collapsed,
      )
}

export const applyGraphHighlight = (
  current: GraphHighlight | null,
  term: GraphHighlight | null,
  exists: Record<GraphFilterTerm['kind'], (id: string) => boolean>,
): GraphHighlight | null => {
  if (!term) return null
  if (term.kind !== 'map' && term.kind !== 'group')
    fail('graph-filter.highlight', 'Unknown term kind')
  if (term.id !== null && !exists[term.kind](term.id))
    fail('graph-filter.highlight', term.kind === 'map' ? 'Unknown map' : 'Unknown group')
  return current?.kind === term.kind && current.id === term.id
    ? current
    : { kind: term.kind, id: term.id }
}

export const pruneGraphHighlight = (
  { maps, mapGroups }: WorkspaceState,
  highlight: GraphHighlight | null,
): GraphHighlight | null =>
  highlight?.id == null ||
  (highlight.kind === 'map' ? maps : mapGroups).some(({ id }) => id === highlight.id)
    ? highlight
    : null

export const pruneHoveredConcept = (
  { concepts }: GraphSnapshot,
  id: string | null,
): string | null => (id !== null && concepts.some((concept) => concept.id === id) ? id : null)

const outlinedMapIds = (
  terms: readonly GraphFilterTerm[],
  maps: readonly WorkspaceMap[],
): string[] =>
  terms.flatMap(({ kind, id, exclude }) => {
    if (kind !== 'map' || id === null || exclude) return []
    const groupId = maps.find((map) => map.id === id)?.groupId ?? null
    return findTerm(terms, 'group', groupId)?.exclude ? [] : [id]
  })

const overlays = new WeakMap<
  readonly GraphFilterTerm[],
  {
    concepts: GraphSnapshot['concepts']
    maps: readonly WorkspaceMap[]
    highlight: GraphHighlight | null
    value: GraphOverlay
  }
>()

export const graphOverlay = ({ graph, workspace, graphHighlight }: HostState): GraphOverlay => {
  const { maps } = workspace
  const terms = filterTerms(workspace)
  const cached = overlays.get(terms)
  const sameGraph = cached?.concepts === graph.concepts && cached.maps === maps
  if (sameGraph && cached.highlight === graphHighlight) return cached.value
  const membersOf = (chosen: readonly WorkspaceMap[]) =>
    new Set(chosen.flatMap((map) => map.members.map(({ id }) => id)))
  const members = (id: string) => membersOf(maps.filter((map) => map.id === id))
  const mapped = membersOf(maps)
  const unmapped = new Set(graph.concepts.flatMap(({ id }) => (mapped.has(id) ? [] : [id])))
  const hiddenConceptIds = () => {
    const shown = matchingConceptIds(
      graph.concepts,
      maps,
      mapped,
      terms.filter(({ exclude }) => exclude),
    )
    return new Set(graph.concepts.flatMap(({ id }) => (shown && !shown.has(id) ? [id] : [])))
  }
  const filtered = sameGraph
    ? cached.value.filtered
    : matchingConceptIds(graph.concepts, maps, mapped, terms)
  const hidden = sameGraph ? cached.value.hidden : hiddenConceptIds()
  const outlined = outlinedMapIds(terms, maps)
  const value: GraphOverlay = {
    filtered,
    hidden,
    focus: !graphHighlight
      ? filtered
      : graphHighlight.kind === 'group'
        ? membersOf(maps.filter((map) => (map.groupId ?? null) === graphHighlight.id))
        : graphHighlight.id === null
          ? unmapped
          : members(graphHighlight.id),
    outlines: outlineColors(outlined).map((color, index) => ({
      id: outlined[index],
      color,
      members: members(outlined[index]),
    })),
    unmapped,
  }
  overlays.set(terms, { concepts: graph.concepts, maps, highlight: graphHighlight, value })
  return value
}
