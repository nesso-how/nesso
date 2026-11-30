import type { GraphSnapshot, WorkspaceMap } from '@nesso-how/core'
import { revealConceptOperations } from '../store/maps.ts'
import type { HostOperation, HostState, HostStore } from '../store/types.ts'

export type SearchResult = { readonly label: string } & (
  | { readonly kind: 'map'; readonly id: string | null; readonly count: number }
  | {
      readonly kind: 'concept'
      readonly id: string
      readonly notes?: string
      readonly color?: string
    }
)

const normalize = (value: string) =>
  value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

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
  const text = normalize(query)
  const tokens = text.split(/\s+/)
  const rank = (items: SearchResult[]) => {
    if (!text) return items.slice(0, 3)
    return items
      .map((item) => {
        const label = normalize(item.label)
        const notes = normalize(item.kind === 'concept' ? (item.notes ?? '') : '')
        const score = !tokens.every((token) => label.includes(token) || notes.includes(token))
          ? 0
          : label === text
            ? 5
            : label.startsWith(text)
              ? 4
              : label.includes(text)
                ? 3
                : tokens.every((token) => label.includes(token))
                  ? 2
                  : 1
        return { item, score }
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .map(({ item }) => item)
  }
  return [
    ...rank([
      { kind: 'map', id: null, label: graphLabel, count: graph.concepts.length },
      ...maps.map((map) => ({
        kind: 'map' as const,
        id: map.id,
        label: map.name,
        count: map.members.length,
      })),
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
      .map((map) => ({
        kind: 'map' as const,
        id: map.id,
        label: map.name,
        count: map.members.length,
      })),
  ]
}

export function conceptHomes(maps: readonly WorkspaceMap[], conceptId: string) {
  const homes = maps.filter(({ members }) => members.some(({ id }) => id === conceptId))
  return { homes, color: homes[0]?.members.find(({ id }) => id === conceptId)?.color }
}

export function noteExcerpt(label: string, notes: string | undefined, query: string) {
  const name = normalize(label)
  const token = normalize(query)
    .split(/\s+/)
    .find((word) => word && !name.includes(word))
  if (!token || !notes) return undefined
  const plain = notes
    .normalize('NFC')
    .replace(/[*_`#>[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const folded = plain.replace(/[\s\S]/g, (char) => char.normalize('NFD')[0].toLowerCase()[0])
  const index = folded.indexOf(token)
  if (index < 0) return undefined
  const start = Math.max(0, index - 24)
  const end = Math.min(plain.length, index + token.length + 56)
  return `${start > 0 ? '…' : ''}${plain.slice(start, end)}${end < plain.length ? '…' : ''}`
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
    store.applyOperations([
      ...showConceptOperations(state, result.id, mapId),
      { kind: 'preferences.inspectorTab', value: 'details' },
    ])
  }
}
