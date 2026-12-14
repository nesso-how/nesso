import type { GraphSnapshot, WorkspaceMap } from '@nesso-how/core'
import { revealConceptOperations } from '../store/maps.ts'
import type { HostOperation, HostState, HostStore } from '../store/types.ts'
import { normalizeSearchText, rankSearch } from './rank-search.ts'

export type SearchResult = { readonly label: string; readonly notes?: string } & (
  | { readonly kind: 'map'; readonly id: string | null; readonly count: number }
  | { readonly kind: 'concept'; readonly id: string; readonly color?: string }
)

const mapResult = ({ id, name, members }: WorkspaceMap): SearchResult => ({
  kind: 'map',
  id,
  label: name,
  count: members.length,
})

export function searchGraph(
  graph: GraphSnapshot,
  maps: readonly WorkspaceMap[],
  query: string,
  graphLabel: string,
  activeMapId: string | null = null,
): SearchResult[] {
  const colors = new Map(
    maps.find(({ id }) => id === activeMapId)?.members.map(({ id, color }) => [id, color]),
  )
  const hasQuery = normalizeSearchText(query) !== ''
  const rank = (items: SearchResult[]) =>
    hasQuery ? rankSearch(items, query, ({ label }) => label) : items.slice(0, 3)
  return [
    ...rank([
      { kind: 'map', id: null, label: graphLabel, count: graph.concepts.length },
      ...maps.map((map) => ({ ...mapResult(map), notes: map.notes })),
    ]),
    ...rank(
      graph.concepts.map((concept) => ({
        kind: 'concept',
        id: concept.id,
        label: concept.label,
        notes: concept.notes,
        color: colors.get(concept.id),
      })),
    ),
  ]
}

export function withContainingMaps(
  results: readonly SearchResult[],
  maps: readonly WorkspaceMap[],
): SearchResult[] {
  const listed = new Set(results.flatMap((result) => (result.kind === 'map' ? [result.id] : [])))
  const found = new Set(results.flatMap((result) => (result.kind === 'concept' ? [result.id] : [])))
  return [
    ...results,
    ...maps
      .filter((map) => !listed.has(map.id) && map.members.some(({ id }) => found.has(id)))
      .map(mapResult),
  ]
}

export function conceptHomes(maps: readonly WorkspaceMap[], conceptId: string) {
  const homes = maps.filter(({ members }) => members.some(({ id }) => id === conceptId))
  return { homes, color: homes[0]?.members.find(({ id }) => id === conceptId)?.color }
}

export function noteExcerpt(label: string, notes: string | undefined, query: string) {
  const name = normalizeSearchText(label)
  const token = normalizeSearchText(query)
    .split(/\s+/)
    .find((word) => word && !name.includes(word))
  if (!token || !notes) return undefined
  const markdown = notes.normalize('NFC').replace(/\s+/g, ' ').trim()
  let text = markdown.replace(/[*_`#>[\]]/g, '').trim()
  let index = normalizeSearchText(text).indexOf(token)
  if (index < 0) {
    text = markdown
    index = normalizeSearchText(text).indexOf(token)
  }
  if (index < 0) return undefined

  let start = 0
  let end = 0
  let foldedOffset = 0
  for (const char of text) {
    if (foldedOffset >= index + token.length + 56) break
    if (foldedOffset <= index - 24) start = end
    end += char.length
    foldedOffset += char === ' ' ? 1 : normalizeSearchText(char).length
  }
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

export function addToActiveMap(
  store: HostStore,
  renderer: { readonly addToMap: (id: string) => void } | null,
  id: string,
): void {
  const { graph, workspace } = store.getState()
  const mapId = workspace.activeMapId
  if (mapId === null || !graph.concepts.some((concept) => concept.id === id)) return
  if (renderer) renderer.addToMap(id)
  else store.applyOperations([{ kind: 'map.membership', mapId, conceptId: id, included: true }])
  store.applyOperations([{ kind: 'selection.set', value: [{ kind: 'concept', id }] }])
}

export function openConcept(store: HostStore, id: string): void {
  const state = store.getState()
  const { graph, workspace } = state
  if (!graph.concepts.some((concept) => concept.id === id)) return
  const holds = (map: WorkspaceMap | undefined) => !!map?.members.some((member) => member.id === id)
  const byId = (mapId: string | null) => workspace.maps.find((map) => map.id === mapId)
  const mapId =
    (holds(byId(workspace.activeMapId)) ? workspace.activeMapId : undefined) ??
    workspace.maps.find(holds)?.id ??
    null
  store.applyOperations(showConceptOperations(state, id, mapId))
}

function showConceptOperations(
  state: HostState,
  id: string,
  mapId: string | null,
): HostOperation[] {
  return [
    { kind: 'map.activate', id: mapId },
    ...(mapId === null ? revealConceptOperations(state, id) : []),
    { kind: 'selection.set', value: [{ kind: 'concept', id }] },
  ]
}

export function openSearchResult(store: HostStore, result: SearchResult): void {
  const state = store.getState()
  const { graph, workspace } = state
  if (result.kind === 'map') {
    if (result.id !== null && !workspace.maps.some(({ id }) => id === result.id)) return
    store.setMap(result.id)
  } else {
    if (!graph.concepts.some(({ id }) => id === result.id)) return
    const current = workspace.maps.find(({ id }) => id === workspace.activeMapId)
    const mapId = current?.members.some(({ id }) => id === result.id) ? current.id : null
    store.applyOperations(showConceptOperations(state, result.id, mapId))
  }
}
