import type {
  GraphSnapshot,
  NessoOperation,
  Preferences,
  WorkspaceMap,
  WorkspaceMapGroup,
  Selection,
  MapGraphSnapshot,
  WorkspaceState,
} from '@nesso-how/core'
import { shortcutActions, viewportKey } from '@nesso-how/core'
import {
  newIri,
  relationKey,
  SchemaError,
  type Graph,
  type Relation,
  type RelationType,
} from '@nesso-how/schema'
import { aiChatLimits } from '@nesso-how/ai'
import { fail, parseConversation, parsePreferences } from './settings.ts'
import { checkGraphChanges, checkWorkspaceChanges, type GraphChanges } from './validation.ts'
import type { HostOperation, HostState, MapVisibility } from './types.ts'
import {
  indexOf,
  ListEdit,
  sameBends,
  sameConcept,
  sameMembers,
  sameType,
  sameMap,
  sameMapGroup,
  sameIds,
  mapChanges,
} from './delta.ts'
import { applyPluginStorage } from './plugin-storage.ts'
import { applyPreferenceOperation, type OperationRegistry } from './preference-operations.ts'

export const conceptPlacementOffset = Object.freeze({ x: 160, y: 100 })

type Removal = Extract<HostOperation, { kind: 'concept.remove' | 'relation.remove' }>
type Member = WorkspaceMap['members'][number]
const isRemoval = (operation: HostOperation): operation is Removal =>
  operation.kind === 'concept.remove' || operation.kind === 'relation.remove'

const byId = ({ id }: { readonly id: string }) => id

const keepSelection = (
  selected: Selection,
  available: (item: Selection[number]) => boolean,
): Selection => {
  if (selected.length === 0) return selected
  const seen = new Set<string>()
  const next = selected.filter((item) => {
    const key = `${item.kind} ${item.id}`
    if (seen.has(key) || !available(item)) return false
    seen.add(key)
    return true
  })
  return next.length === selected.length ? selected : next
}

export const reconcileSelection = (graph: GraphSnapshot, selected: Selection): Selection =>
  keepSelection(selected, ({ kind, id }) =>
    kind === 'concept'
      ? indexOf(graph.concepts, byId).has(id)
      : indexOf(graph.relations, relationKey).has(id),
  )

type Adjacency = {
  readonly base: GraphSnapshot['relations']
  readonly positions: ReadonlyMap<string, readonly number[]>
  readonly updates: ReadonlyMap<string, Relation | undefined>
}

const adjacency = new WeakMap<GraphSnapshot['relations'], Adjacency>()

const incident = (relations: GraphSnapshot['relations']): Adjacency => {
  let index = adjacency.get(relations)
  if (!index) {
    const next = new Map<string, number[]>()
    const add = (id: string, at: number) => {
      const list = next.get(id)
      if (list) list.push(at)
      else next.set(id, [at])
    }
    relations.forEach(({ source, target }, at) => {
      add(source, at)
      add(target, at)
    })
    index = { base: relations, positions: next, updates: new Map() }
    adjacency.set(relations, index)
  }
  return index
}

const carryAdjacency = (
  before: GraphSnapshot['relations'] | undefined,
  relations: GraphSnapshot['relations'],
  changes: GraphChanges['relations'] | undefined,
): void => {
  if (!before || !changes || before === relations || adjacency.has(relations)) return
  const previous = adjacency.get(before)
  if (!previous) return
  const updates = new Map(previous.updates)
  for (const { id, after } of changes) updates.set(id, after?.value)
  if (updates.size <= 256) adjacency.set(relations, { ...previous, updates })
}

const allVisible: MapVisibility = { hiddenMapGroupIds: [], hiddenMapIds: [] }

const showsAll = ({ hiddenMapGroupIds, hiddenMapIds }: MapVisibility): boolean =>
  !hiddenMapGroupIds.length && !hiddenMapIds.length

export const hiddenConceptIds = (
  graph: GraphSnapshot,
  maps: readonly WorkspaceMap[],
  hidden: MapVisibility,
): Set<string> => {
  if (showsAll(hidden)) return new Set()
  const isHidden = ({ id, groupId }: WorkspaceMap) =>
    hidden.hiddenMapGroupIds.includes(groupId ?? null) || hidden.hiddenMapIds.includes(id)
  const members = (list: readonly WorkspaceMap[]) =>
    list.flatMap((map) => map.members.map(({ id }) => id))
  const visible = new Set(members(maps.filter((map) => !isHidden(map))))
  const candidates = hidden.hiddenMapIds.includes(null)
    ? graph.concepts.map(({ id }) => id)
    : members(maps.filter(isHidden))
  return new Set(candidates.filter((id) => !visible.has(id)))
}

export const graphConceptCount = (state: HostState): number =>
  state.workspace.activeMapId === null && !state.groupGraphId
    ? state.mapGraph.concepts.length
    : state.graph.concepts.length - hiddenConceptIds(state.graph, state.workspace.maps, state).size

const visibleGraph = (
  graph: GraphSnapshot,
  workspace: WorkspaceState,
  hidden: MapVisibility,
  previous?: HostState,
): GraphSnapshot => {
  if (showsAll(hidden)) return graph
  if (
    previous?.workspace.activeMapId === null &&
    previous.graph === graph &&
    previous.workspace.maps === workspace.maps &&
    previous.hiddenMapGroupIds === hidden.hiddenMapGroupIds &&
    previous.hiddenMapIds === hidden.hiddenMapIds
  )
    return previous.mapGraph
  const excluded = hiddenConceptIds(graph, workspace.maps, hidden)
  if (!excluded.size) return graph
  const last = previous?.workspace.activeMapId === null ? previous.mapGraph : graph
  const reuse = <T>(next: readonly T[], prior: readonly T[]) =>
    sameItems(next, prior, () => false) ? prior : next
  const concepts = reuse(
    graph.concepts.filter(({ id }) => !excluded.has(id)),
    last.concepts,
  )
  const relations = reuse(
    graph.relations.filter(({ source, target }) => !excluded.has(source) && !excluded.has(target)),
    last.relations,
  )
  return last.concepts === concepts &&
    last.relations === relations &&
    last.relationTypes === graph.relationTypes
    ? last
    : { concepts, relations, relationTypes: graph.relationTypes }
}

const pruneHidden = (
  hidden: readonly (string | null)[],
  items: readonly { readonly id: string }[],
  previous: readonly (string | null)[],
): readonly (string | null)[] => {
  const kept = hidden.filter((id) => id === null || items.some((item) => item.id === id))
  return kept.length === previous.length && kept.every((id) => previous.includes(id))
    ? previous
    : kept
}

export const pruneMapVisibility = (
  hidden: MapVisibility,
  workspace: WorkspaceState,
  previous: MapVisibility = hidden,
): MapVisibility => ({
  hiddenMapGroupIds: pruneHidden(
    hidden.hiddenMapGroupIds,
    workspace.mapGroups,
    previous.hiddenMapGroupIds,
  ),
  hiddenMapIds: pruneHidden(hidden.hiddenMapIds, workspace.maps, previous.hiddenMapIds),
})

const setHidden = (
  hidden: readonly (string | null)[],
  id: string | null,
  visible: boolean,
): readonly (string | null)[] =>
  hidden.includes(id) !== visible
    ? hidden
    : visible
      ? hidden.filter((item) => item !== id)
      : [...hidden, id]

const relationPositions = (
  relations: GraphSnapshot['relations'],
  members: ReadonlySet<string>,
  previous?: {
    readonly relations: readonly Relation[]
    readonly presentation: ReadonlyMap<string, unknown>
    readonly changes?: GraphChanges
  },
): number[] => {
  const found = new Set<number>()
  const include = (relation: Relation, position?: number) => {
    if (!members.has(relation.source) || !members.has(relation.target)) return
    const at = position ?? indexOf(relations, relationKey).get(relationKey(relation))
    if (at !== undefined) found.add(at)
  }
  for (const relation of previous?.relations ?? []) include(relation)
  for (const { after } of previous?.changes?.relations ?? [])
    if (after) include(after.value, after.index)
  const created = new Set(
    previous?.changes?.concepts.flatMap(({ id, before }) => (before ? [] : [id])),
  )
  let adjacent: Adjacency | undefined
  for (const id of members) {
    if (previous?.presentation.has(id) || created.has(id)) continue
    adjacent ??= incident(relations)
    for (const at of adjacent.positions.get(id) ?? [])
      include(adjacent.base[at], adjacent.base === relations ? at : undefined)
  }
  for (const relation of adjacent?.updates.values() ?? []) if (relation) include(relation)
  return [...found].sort((a, b) => a - b)
}

const incidentKeys = (relations: readonly Relation[], conceptIds: ReadonlySet<string>) =>
  relations.flatMap((relation) =>
    conceptIds.has(relation.source) || conceptIds.has(relation.target)
      ? [relationKey(relation)]
      : [],
  )

export const materialize = (
  graph: GraphSnapshot,
  workspace: WorkspaceState,
  previous?: HostState,
  hidden: MapVisibility = previous ?? allVisible,
  changes?: GraphChanges,
  groupGraphId: string | null = previous?.groupGraphId ?? null,
): MapGraphSnapshot => {
  carryAdjacency(previous?.graph.relations, graph.relations, changes?.relations)
  if (workspace.activeMapId === null) {
    if (groupGraphId && workspace.mapGroups?.some((g) => g.id === groupGraphId)) {
      if (
        previous?.groupGraphId === groupGraphId &&
        previous.graph === graph &&
        previous.workspace.maps === workspace.maps &&
        previous.hiddenMapIds === hidden.hiddenMapIds
      )
        return previous.mapGraph
      const ids = new Set(
        workspace.maps
          .filter((m) => m.groupId === groupGraphId && !hidden.hiddenMapIds.includes(m.id))
          .flatMap((m) => m.members.map((b) => b.id)),
      )
      return {
        ...graph,
        concepts: graph.concepts.filter((c) => ids.has(c.id)),
        relations: graph.relations.filter((r) => ids.has(r.source) && ids.has(r.target)),
      }
    }
    return visibleGraph(graph, workspace, hidden, previous?.groupGraphId ? undefined : previous)
  }
  const map = workspace.maps.find(({ id }) => id === workspace.activeMapId)
  const previousMap =
    previous?.workspace.activeMapId === workspace.activeMapId
      ? previous.workspace.maps.find(({ id }) => id === workspace.activeMapId)
      : undefined
  const members = map?.members ?? []
  const previousMembers = previousMap?.members
  const samePresentation = !!previousMembers && sameMembers(members, previousMembers)
  const sameRelationPresentation = sameBends(map?.relationBends, previousMap?.relationBends)
  if (samePresentation && sameRelationPresentation && graph === previous!.graph)
    return previous!.mapGraph
  const scoped =
    !!previousMembers &&
    members.length === previousMembers.length &&
    members.every(({ id }, index) => id === previousMembers[index].id)
  const previousPresentation = new Map(previousMembers?.map((member) => [member.id, member]))
  const sameRelations = graph.relations === previous?.graph.relations
  const mapConcepts = () => {
    const index = indexOf(graph.concepts, byId)
    const previousConcepts = previousMembers ? previous!.graph.concepts : undefined
    const previousView = previousMembers ? previous!.mapGraph.concepts : undefined
    return members
      .flatMap((member) => {
        const at = index.get(member.id)
        return at === undefined ? [] : [{ at, member }]
      })
      .sort((a, b) => a.at - b.at)
      .map(({ at, member }) => {
        const concept = graph.concepts[at]
        if (previousView && previousConcepts && previousPresentation.get(concept.id) === member) {
          const before = indexOf(previousConcepts, byId).get(concept.id)
          const reused = indexOf(previousView, byId).get(concept.id)
          if (before !== undefined && previousConcepts[before] === concept && reused !== undefined)
            return previousView[reused]
        }
        const { id: _, ...style } = member
        return { ...concept, ...style }
      })
  }
  const mapRelations = () => {
    const positions = relationPositions(
      graph.relations,
      new Set(members.map(byId)),
      previousMembers && (sameRelations || changes)
        ? { relations: previous!.mapGraph.relations, presentation: previousPresentation, changes }
        : undefined,
    )
    const bends = new Map(
      map?.relationBends?.map((relation) => [relationKey(relation), relation.bend]),
    )
    if (!bends.size) return positions.map((at) => graph.relations[at])
    const previousRelations = previous?.mapGraph.relations
    return positions.map((at) => {
      const relation = graph.relations[at]
      const id = relationKey(relation)
      const bend = bends.get(id)
      if (bend === undefined) return relation
      const before = previousRelations && indexOf(previousRelations, relationKey).get(id)
      const reused = before === undefined ? undefined : previousRelations?.[before]
      return reused?.bend === bend ? reused : { ...relation, bend }
    })
  }
  return {
    concepts:
      samePresentation && graph.concepts === previous!.graph.concepts
        ? previous!.mapGraph.concepts
        : mapConcepts(),
    relations:
      scoped && sameRelationPresentation && sameRelations
        ? previous!.mapGraph.relations
        : mapRelations(),
    relationTypes: graph.relationTypes,
  }
}

export const defaultMapName = 'Map 1'

export const newDocument = (
  conceptId: string,
  mapId: string,
): { graph: Graph; workspace: WorkspaceState } => ({
  graph: { concepts: [{ id: conceptId, label: 'Concept 1' }], relationTypes: [], relations: [] },
  workspace: {
    activeMapId: mapId,
    maps: [
      {
        id: mapId,
        name: defaultMapName,
        members: [{ id: conceptId, position: { x: 0, y: 0 } }],
      },
    ],
    pinnedMapIds: [],
    mapGroups: [],
    viewports: {},
  },
})

export const newWorkspace = (): WorkspaceState => ({
  activeMapId: null,
  maps: [],
  pinnedMapIds: [],
  mapGroups: [],
  viewports: {},
})

const sameItems = <T>(
  left: readonly T[],
  right: readonly T[],
  equal: (left: T, right: T) => boolean,
): boolean =>
  left === right ||
  (left.length === right.length &&
    left.every((item, index) => item === right[index] || equal(item, right[index])))

export const sameGraph = (left: GraphSnapshot, right: GraphSnapshot): boolean =>
  sameItems(left.concepts, right.concepts, sameConcept) &&
  sameItems(left.relations, right.relations, (a, b) => relationKey(a) === relationKey(b)) &&
  sameItems(left.relationTypes, right.relationTypes, (a, b) => a.id === b.id && a.label === b.label)

export const sameWorkspace = (left: WorkspaceState, right: WorkspaceState): boolean =>
  left.activeMapId === right.activeMapId &&
  sameItems(left.maps, right.maps, sameMap) &&
  sameIds(left.pinnedMapIds, right.pinnedMapIds) &&
  sameItems(left.mapGroups, right.mapGroups, sameMapGroup) &&
  sameIds(left.collapsedMapGroupIds ?? [], right.collapsedMapGroupIds ?? []) &&
  Object.keys(left.viewports).length === Object.keys(right.viewports).length &&
  Object.entries(left.viewports).every(([id, a]) => {
    const b = right.viewports[id]
    return a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.zoom === b.zoom)
  })

export const pruneCollapsedMapGroups = (workspace: WorkspaceState): WorkspaceState => {
  const collapsed = workspace.collapsedMapGroupIds
  if (!collapsed?.length) return workspace
  const groups = new Set(workspace.mapGroups.map(({ id }) => id))
  const kept = collapsed.filter((id) => groups.has(id))
  return kept.length === collapsed.length ? workspace : { ...workspace, collapsedMapGroupIds: kept }
}

export const samePreferences = (left: Preferences, right: Preferences): boolean =>
  left.locale === right.locale &&
  left.introSeen === right.introSeen &&
  (left.mcpEnabled ?? false) === (right.mcpEnabled ?? false) &&
  sameItems(
    left.disabledBundledActionPlugins ?? [],
    right.disabledBundledActionPlugins ?? [],
    (a, b) => a === b,
  ) &&
  sameItems(left.canvasTabOrder ?? [], right.canvasTabOrder ?? [], (a, b) => a === b) &&
  left.activeVocabId === right.activeVocabId &&
  left.activeRendererId === right.activeRendererId &&
  left.activeThemeId === right.activeThemeId &&
  left.panels.explorerWidth === right.panels.explorerWidth &&
  left.panels.inspectorWidth === right.panels.inspectorWidth &&
  (left.inspectorTab ?? 'details') === (right.inspectorTab ?? 'details') &&
  (left.appearance ?? 'system') === (right.appearance ?? 'system') &&
  (left.relationGroups ?? true) === (right.relationGroups ?? true) &&
  shortcutActions.every((action) => left.shortcuts?.[action] === right.shortcuts?.[action]) &&
  sameItems(left.collapsedSections ?? [], right.collapsedSections ?? [], (a, b) => a === b)

export const applyStateOperations = (
  state: HostState,
  operations: readonly HostOperation[],
  registry: OperationRegistry,
  useSelectionForNewConcepts = true,
) => {
  let concepts = new ListEdit(state.graph.concepts, (item) => item.id, sameConcept)
  let relations = new ListEdit(
    state.graph.relations,
    relationKey,
    (a, b) => relationKey(a) === relationKey(b),
  )
  let types = new ListEdit(state.graph.relationTypes, (item) => item.id, sameType)
  let maps = new ListEdit(state.workspace.maps, (item) => item.id, sameMap)
  let pins = new ListEdit(
    state.workspace.pinnedMapIds,
    (id) => id,
    (a, b) => a === b,
  )
  let mapGroups = new ListEdit(state.workspace.mapGroups, (item) => item.id, sameMapGroup)
  const relationOrigins = new Map<string, string>()
  const originalRelations = () => indexOf(state.graph.relations, relationKey)
  const originOf = (id: string): string | undefined => {
    const origin = relationOrigins.get(id)
    if (origin !== undefined) return origin
    const at = originalRelations().get(id)
    return at !== undefined && relations.get(id) === state.graph.relations[at] ? id : undefined
  }
  const reconcile = (items: Selection) =>
    keepSelection(items, ({ kind, id }) =>
      kind === 'concept' ? !!concepts.get(id) : !!relations.get(id),
    )
  let workspace = state.workspace
  let preferences = state.preferences
  let conversation = state.conversation
  let conversationReplaced = false
  let documentId = state.documentId
  let pluginStorage = state.pluginStorage
  let selected = state.selected
  let explicitSelection = state.selected
  let hiddenMapGroupIds = state.hiddenMapGroupIds
  let groupGraphId = state.groupGraphId
  let highlightedMap = state.highlightedMap
  let showOutlines = state.showOutlines
  let hiddenMapIds = state.hiddenMapIds
  let reset = false

  const creationSource = () => {
    if (!useSelectionForNewConcepts) return undefined
    const current = reconcile(selected)
    return current.length === 1 && current[0].kind === 'concept'
      ? concepts.get(current[0].id)
      : undefined
  }

  const activeVocab = () => {
    const vocab = state.vocabs.find((item) => item.id === preferences.activeVocabId)
    if (!vocab) throw new SchemaError([{ path: 'activeVocabId', message: 'No active vocabulary' }])
    return vocab
  }

  const knownType = (id: string): Readonly<RelationType> => {
    const type = types.get(id) ?? activeVocab().relationTypes.find((item) => item.id === id)
    if (!type)
      throw new SchemaError([{ path: 'relationTypeId', message: `Unknown relation type: ${id}` }])
    return type
  }

  const withType = (type: Readonly<RelationType>): void => {
    if (!types.get(type.id)) types.add({ id: type.id, label: type.label })
  }

  const updateConcept = (
    id: string,
    update: (concept: GraphSnapshot['concepts'][number]) => GraphSnapshot['concepts'][number],
  ): void => {
    const concept = concepts.get(id) ?? fail('concept.id', 'Unknown concept')
    const next = update(concept)
    concepts.set(id, next)
  }

  const updateMembers = (ids: ReadonlySet<string>, update: (member: Member) => Member): void => {
    for (const id of ids) if (!concepts.get(id)) fail('concept.id', 'Unknown concept')
    const mapId = workspace.activeMapId ?? fail('workspace.activeMapId', 'No active map')
    updateMap(mapId, (map) => {
      let found = 0
      let changed = false
      const members = map.members.map((member) => {
        if (!ids.has(member.id)) return member
        found++
        const next = update(member)
        changed ||= next !== member
        return next
      })
      if (found !== ids.size) fail('map.members', 'Concept is not in the active map')
      return changed ? { ...map, members } : map
    })
  }

  const setPositions = (
    updates: Extract<NessoOperation, { kind: 'concept.positions' }>['updates'],
  ): void => {
    if (updates.length === 0) return
    const positions = new Map(updates.map(({ id, position }) => [id, position]))
    updateMembers(new Set(positions.keys()), (member) => {
      const position = positions.get(member.id)!
      return position.x === member.position.x && position.y === member.position.y
        ? member
        : { ...member, position: { x: position.x, y: position.y } }
    })
  }

  const placeMember = (
    id: string,
    members: readonly Member[],
    sources: readonly WorkspaceMap[] = [],
  ): Member => {
    for (const source of sources) {
      const copied = source.members.find((member) => member.id === id)
      if (copied) return copied
    }
    const placed = new Map(members.map((member) => [member.id, member]))
    const relation = relations.items.find(
      (relation) =>
        (relation.source === id && placed.has(relation.target)) ||
        (relation.target === id && placed.has(relation.source)),
    )
    const neighbor =
      (relation && placed.get(relation.source === id ? relation.target : relation.source)) ??
      members.reduce<Member | undefined>(
        (lowest, member) => (!lowest || member.position.y > lowest.position.y ? member : lowest),
        undefined,
      )
    return {
      id,
      position: neighbor
        ? {
            x: neighbor.position.x + conceptPlacementOffset.x,
            y: neighbor.position.y + conceptPlacementOffset.y,
          }
        : { x: 0, y: 0 },
    }
  }

  const updateRelation = (
    id: string,
    updates: Partial<Relation>,
    type?: Readonly<RelationType>,
  ): void => {
    const relation = relations.get(id) ?? fail('relation.id', 'Unknown relation')
    const next = { ...relation, ...updates }
    const triple = relationKey(next)
    if (triple === id) return
    if (relations.get(triple)) fail('relation.id', 'Duplicate relation')
    if (type) withType(type)
    const origin = originOf(id)
    relationOrigins.delete(id)
    if (origin !== undefined) relationOrigins.set(triple, origin)
    relations.set(id, next)
    if (next.source === relation.source && next.target === relation.target)
      for (const map of maps.items)
        if (map.relationBends?.some((bend) => relationKey(bend) === id))
          updateMap(map.id, (map) => ({
            ...map,
            relationBends: map.relationBends!.map((bend) =>
              relationKey(bend) === id ? { ...next, bend: bend.bend } : bend,
            ),
          }))
    selected = selected.some((item) => item.kind === 'relation' && item.id === id)
      ? selected.map((item) =>
          item.kind === 'relation' && item.id === id ? { kind: 'relation', id: triple } : item,
        )
      : [{ kind: 'relation', id: triple }]
  }

  const updateMap = (id: string, update: (map: WorkspaceMap) => WorkspaceMap): void => {
    const map = maps.get(id) ?? fail('map.id', 'Unknown map')
    const next = update(map)
    const { relationBends, ...metadata } = next
    maps.set(id, relationBends?.length === 0 ? metadata : next)
    if (maps.items !== workspace.maps) workspace = { ...workspace, maps: maps.items }
  }

  const placeMap = (id: string, groupId: string | null, beforeId: string | null): void => {
    const section = maps.items.filter((map) => (map.groupId ?? null) === groupId)
    const index = section.findIndex((map) => map.id === id)
    if (index >= 0 && (section[index + 1]?.id ?? null) === beforeId) return
    updateMap(id, (map) => {
      if (groupId !== null) return map.groupId === groupId ? map : { ...map, groupId }
      if (map.groupId === undefined) return map
      const { groupId: _group, ...ungrouped } = map
      return ungrouped
    })
    const others = maps.items.filter((map) => map.id !== id)
    const last = others.findLastIndex((map) => (map.groupId ?? null) === groupId)
    if (beforeId === null && last < 0) return
    maps.move(id, beforeId ?? others[last + 1]?.id ?? null)
    workspace = { ...workspace, maps: maps.items }
  }

  const moveItem = <T>(
    list: ListEdit<T>,
    { id, beforeId }: { readonly id: string; readonly beforeId: string | null },
    path: string,
    message: string,
  ): void => {
    if (!list.get(id)) fail(`${path}.id`, message)
    if (beforeId !== null && (beforeId === id || !list.get(beforeId)))
      fail(`${path}.beforeId`, message)
    list.move(id, beforeId)
  }

  const checkGroup = (groupId: string | null): void => {
    if (groupId !== null && !mapGroups.get(groupId)) fail('map.groupId', 'Unknown group')
  }

  const trimName = (name: string, path: string): string => {
    if (typeof name !== 'string') fail(path, 'Expected a string')
    return name.trim()
  }

  const removedConcepts = new Set<string>()
  const removedRelations = new Set<string>()
  const remove = (removals: readonly Removal[]): void => {
    const conceptIds = new Set<string>()
    const relationIds = new Set<string>()
    for (const { kind, id } of removals) {
      if (kind === 'relation.remove') {
        if (relations.get(id)) {
          relationOrigins.delete(id)
          relationIds.add(id)
        } else if (!removedRelations.has(id)) fail('relation.id', 'Unknown relation')
      } else if (concepts.get(id)) conceptIds.add(id)
      else if (!removedConcepts.has(id)) fail('concept.id', 'Unknown concept')
    }
    if (conceptIds.size + relationIds.size === 0) return
    if (conceptIds.size)
      for (const id of incidentKeys(relations.items, conceptIds)) relationIds.add(id)
    for (const id of relationIds) removedRelations.add(id)
    relations.remove(relationIds)
    if (conceptIds.size === 0) return
    concepts.remove(conceptIds)
    for (const id of conceptIds) removedConcepts.add(id)
    for (const map of maps.items)
      if (map.members.some(({ id }) => conceptIds.has(id)))
        updateMap(map.id, (map) => ({
          ...map,
          members: map.members.filter(({ id }) => !conceptIds.has(id)),
        }))
  }

  for (let index = 0; index < operations.length; index++) {
    const operation = operations[index]
    switch (operation.kind) {
      case 'plugin-storage.set':
      case 'plugin-storage.delete':
        if (operation.documentId !== documentId)
          fail('storage.documentId', 'Plugin storage belongs to another document')
        pluginStorage = applyPluginStorage(
          pluginStorage,
          operation,
          new Set(concepts.items.map(({ id }) => id)),
          new Set(maps.items.map(({ id }) => id)),
        )
        break
      case 'conversation.messages':
        conversation = parseConversation({ version: 2, messages: operation.value })
        conversationReplaced = true
        break
      case 'conversation.append': {
        if (typeof operation.text !== 'string') fail('conversation.text', 'Expected a string')
        const position = conversation.messages.findIndex((message) => message.id === operation.id)
        if (position < 0) fail('conversation.id', 'Unknown message')
        if (operation.text === '') break
        const message = conversation.messages[position]
        const content = message.content + operation.text
        if (content.length > aiChatLimits.messageLength)
          fail(
            'conversation.content',
            `Message must not exceed ${aiChatLimits.messageLength} characters`,
          )
        const messages = [...conversation.messages]
        messages[position] = { ...message, content }
        conversation = { messages }
        break
      }
      case 'conversation.clear':
        conversation = { messages: [] }
        conversationReplaced = true
        break
      case 'concept.label':
        updateConcept(operation.id, (concept) =>
          concept.label === operation.value ? concept : { ...concept, label: operation.value },
        )
        break
      case 'concept.notes':
        updateConcept(operation.id, (concept) => {
          if ((concept.notes ?? '') === operation.value) return concept
          const { notes: _, ...next } = concept
          return operation.value === '' ? next : { ...next, notes: operation.value }
        })
        break
      case 'concept.color':
        updateMembers(new Set([operation.id]), (member) => {
          const value = operation.value.toLowerCase()
          if ((member.color ?? '') === value) return member
          const { color: _, ...next } = member
          return value === '' ? next : { ...next, color: value }
        })
        break
      case 'concept.bold':
      case 'concept.italic':
      case 'concept.strikethrough':
        updateMembers(new Set([operation.id]), (member) => {
          const key =
            operation.kind === 'concept.bold'
              ? 'bold'
              : operation.kind === 'concept.italic'
                ? 'italic'
                : 'strikethrough'
          if ((member[key] ?? false) === operation.value) return member
          const next = { ...member }
          if (!operation.value) delete next[key]
          else next[key] = true
          return next
        })
        break
      case 'concept.position':
        setPositions([{ id: operation.id, position: operation.value }])
        break
      case 'concept.positions':
        setPositions(operation.updates)
        break
      case 'concept.add': {
        const source = creationSource()
        const vocab = source ? activeVocab() : null
        const type = vocab?.relationTypes.find((item) => item.id === vocab.defaultTypeId)
        if (type) withType(type)
        concepts.add({ id: operation.id, label: `Concept ${concepts.items.length + 1}` })
        if (source && vocab) {
          const relation = {
            source: source.id,
            predicate: vocab.defaultTypeId,
            target: operation.id,
          }
          relationOrigins.delete(relationKey(relation))
          relations.add(relation)
        }
        selected = [{ kind: 'concept', id: operation.id }]
        if (workspace.activeMapId !== null)
          updateMap(workspace.activeMapId, (map) => {
            if (map.members.some(({ id }) => id === operation.id)) return map
            const origin = source && map.members.find(({ id }) => id === source.id)
            const position = operation.position ?? {
              x: (origin?.position.x ?? 0) + conceptPlacementOffset.x,
              y: (origin?.position.y ?? 0) + conceptPlacementOffset.y,
            }
            return {
              ...map,
              members: [
                ...map.members,
                {
                  id: operation.id,
                  position: { x: position.x, y: position.y },
                  ...(origin?.color === undefined ? {} : { color: origin.color }),
                },
              ],
            }
          })
        break
      }
      case 'concept.remove':
      case 'relation.remove': {
        let end = index + 1
        while (end < operations.length && isRemoval(operations[end])) end++
        remove(operations.slice(index, end).filter(isRemoval))
        index = end - 1
        break
      }
      case 'relation.connect': {
        let type = 'typeId' in operation ? knownType(operation.typeId) : operation.type
        if (!operation.source || !operation.target || operation.source === operation.target) break
        if (!type) {
          const vocab = activeVocab()
          type = vocab.relationTypes.find((item) => item.id === vocab.defaultTypeId) ?? {
            id: vocab.defaultTypeId,
            label: '',
          }
        }
        const relation = { source: operation.source, predicate: type.id, target: operation.target }
        const key = relationKey(relation)
        if (relations.get(key)) break
        withType(type)
        relationOrigins.delete(key)
        relations.add(relation)
        selected = [{ kind: 'relation', id: key }]
        break
      }
      case 'relation.type': {
        const type = knownType(operation.typeId)
        updateRelation(operation.id, { predicate: type.id }, type)
        break
      }
      case 'relation.type.create': {
        const label = operation.label.trim()
        if (!label)
          throw new SchemaError([
            { path: 'label', message: 'Relation type label must not be empty' },
          ])
        if (types.get(operation.typeId)) {
          throw new SchemaError([
            { path: 'relationTypeId', message: `Duplicate relation type IRI: ${operation.typeId}` },
          ])
        }
        updateRelation(
          operation.id,
          { predicate: operation.typeId },
          { id: operation.typeId, label },
        )
        break
      }
      case 'relation.reconnect':
        if (!operation.source || !operation.target || operation.source === operation.target)
          fail('relation.target', 'Relation must connect two different concepts')
        updateRelation(operation.id, { source: operation.source, target: operation.target })
        break
      case 'relation.bend': {
        const relation = relations.get(operation.id) ?? fail('relation.id', 'Unknown relation')
        const mapId = workspace.activeMapId ?? fail('workspace.activeMapId', 'No active map')
        updateMap(mapId, (map) => {
          if (
            !map.members.some(({ id }) => id === relation.source) ||
            !map.members.some(({ id }) => id === relation.target)
          )
            fail('relation.bend', 'Relation is not in the map')
          const bend = { ...relation, bend: operation.value }
          const bends = map.relationBends ?? []
          const relationBends = bends.some((item) => relationKey(item) === operation.id)
            ? bends.map((item) => (relationKey(item) === operation.id ? bend : item))
            : [...bends, bend]
          return { ...map, relationBends: relationBends.filter((item) => item.bend !== 0) }
        })
        break
      }
      case 'document.reset': {
        const document = newDocument(operation.id, newIri())
        documentId = newIri()
        pluginStorage = []
        relationOrigins.clear()
        concepts = new ListEdit(document.graph.concepts, (item) => item.id, sameConcept)
        relations = new ListEdit([], relationKey, (a, b) => relationKey(a) === relationKey(b))
        types = new ListEdit([], (item: Readonly<RelationType>) => item.id, sameType)
        maps = new ListEdit(document.workspace.maps, (item: WorkspaceMap) => item.id, sameMap)
        pins = new ListEdit(
          document.workspace.pinnedMapIds,
          (id: string) => id,
          (a, b) => a === b,
        )
        mapGroups = new ListEdit(
          document.workspace.mapGroups,
          (item: WorkspaceMapGroup) => item.id,
          sameMapGroup,
        )
        workspace = document.workspace
        conversation = { messages: [] }
        conversationReplaced = true
        selected = []
        explicitSelection = selected
        hiddenMapGroupIds = []
        hiddenMapIds = []
        reset = true
        break
      }
      case 'selection.set':
        selected = reconcile(operation.value.map((item) => ({ ...item })))
        explicitSelection = selected
        break
      case 'group.open':
        if (!mapGroups.get(operation.id)) fail('group.id', 'Unknown map group')
        groupGraphId = operation.id
        highlightedMap = null
        selected = []
        if (workspace.activeMapId !== null) workspace = { ...workspace, activeMapId: null }
        break
      case 'map.activate':
        groupGraphId = undefined
        highlightedMap = null
        if (operation.id !== null && !workspace.maps.some((map) => map.id === operation.id))
          fail('workspace.activeMapId', 'Unknown map')
        if (workspace.activeMapId === operation.id) break
        workspace = { ...workspace, activeMapId: operation.id }
        if (selected.length)
          selected = reconcileSelection(
            materialize(
              {
                concepts: concepts.snapshot(),
                relations: relations.snapshot(),
                relationTypes: types.items,
              },
              workspace,
              undefined,
              { hiddenMapGroupIds, hiddenMapIds },
            ),
            selected,
          )
        explicitSelection = selected
        break
      case 'map.create': {
        const active = workspace.activeMapId === null ? undefined : maps.get(workspace.activeMapId)
        const sources = active ? [active, ...maps.items] : maps.items
        const members: Member[] = []
        for (const id of new Set(operation.conceptIds))
          members.push(placeMember(id, members, sources))
        maps.add({ id: operation.id, name: trimName(operation.name, 'map.name'), members })
        workspace = { ...workspace, activeMapId: operation.id, maps: maps.items }
        break
      }
      case 'map.rename':
        updateMap(operation.id, (map) => {
          const name = trimName(operation.name, 'map.name')
          return map.name === name ? map : { ...map, name }
        })
        break
      case 'map.notes':
        updateMap(operation.id, (map) => {
          if ((map.notes ?? '') === operation.value) return map
          const { notes: _, ...next } = map
          return operation.value === '' ? next : { ...next, notes: operation.value }
        })
        break
      case 'map.pin':
        if (!maps.get(operation.id)) fail('map.id', 'Unknown map')
        if (typeof operation.pinned !== 'boolean') fail('map.pinned', 'Expected a boolean')
        if (!operation.pinned) pins.remove([operation.id])
        else if (!pins.get(operation.id)) pins.add(operation.id)
        break
      case 'map.pin.move':
        moveItem(pins, operation, 'map', 'Map is not pinned')
        break
      case 'map.group': {
        const map = maps.get(operation.id) ?? fail('map.id', 'Unknown map')
        checkGroup(operation.groupId)
        if ((map.groupId ?? null) !== operation.groupId) placeMap(map.id, operation.groupId, null)
        break
      }
      case 'map.move': {
        if (!maps.get(operation.id)) fail('map.id', 'Unknown map')
        checkGroup(operation.groupId)
        const before = operation.beforeId === null ? null : maps.get(operation.beforeId)
        if (
          before !== null &&
          (!before || before.id === operation.id || (before.groupId ?? null) !== operation.groupId)
        )
          fail('map.beforeId', 'Map is not in the target group')
        placeMap(operation.id, operation.groupId, operation.beforeId)
        break
      }
      case 'map-group.create':
        if (mapGroups.get(operation.id)) fail('map-group.id', 'Duplicate group id')
        mapGroups.add({ id: operation.id, name: trimName(operation.name, 'map-group.name') })
        break
      case 'map-group.rename': {
        const group = mapGroups.get(operation.id) ?? fail('map-group.id', 'Unknown group')
        mapGroups.set(group.id, { ...group, name: trimName(operation.name, 'map-group.name') })
        break
      }
      case 'map-group.move':
        moveItem(mapGroups, operation, 'map-group', 'Unknown group')
        break
      case 'map-group.remove':
        if (!mapGroups.get(operation.id)) fail('map-group.id', 'Unknown group')
        mapGroups.remove([operation.id])
        for (const map of maps.items.filter(({ groupId }) => groupId === operation.id))
          placeMap(map.id, null, null)
        break
      case 'map-group.setOpen': {
        if (!mapGroups.get(operation.id)) fail('map-group.id', 'Unknown group')
        if (typeof operation.open !== 'boolean') fail('map-group.open', 'Expected a boolean')
        const collapsed = workspace.collapsedMapGroupIds ?? []
        if (!collapsed.includes(operation.id) === operation.open) break
        workspace = {
          ...workspace,
          collapsedMapGroupIds: operation.open
            ? collapsed.filter((id) => id !== operation.id)
            : [...collapsed, operation.id],
        }
        break
      }
      case 'map-group.setVisible': {
        if (operation.id !== null && !mapGroups.get(operation.id))
          fail('map-group.id', 'Unknown group')
        if (typeof operation.visible !== 'boolean') fail('map-group.visible', 'Expected a boolean')
        hiddenMapGroupIds = setHidden(hiddenMapGroupIds, operation.id, operation.visible)
        break
      }
      case 'overview.highlight':
        highlightedMap = operation.id
        break
      case 'overview.outlines':
        showOutlines = operation.value
        break
      case 'map.setVisible':
        if (operation.id !== null && !maps.get(operation.id)) fail('map.id', 'Unknown map')
        if (typeof operation.visible !== 'boolean') fail('map.visible', 'Expected a boolean')
        hiddenMapIds = setHidden(hiddenMapIds, operation.id, operation.visible)
        break
      case 'map.membership':
        if (!concepts.get(operation.conceptId)) fail('map.conceptId', 'Unknown concept')
        if (typeof operation.included !== 'boolean') fail('map.included', 'Expected a boolean')
        updateMap(operation.mapId, (map) =>
          map.members.some(({ id }) => id === operation.conceptId) === operation.included
            ? map
            : {
                ...map,
                members: operation.included
                  ? [...map.members, placeMember(operation.conceptId, map.members)]
                  : map.members.filter(({ id }) => id !== operation.conceptId),
              },
        )
        break
      case 'map.remove':
        if (!maps.get(operation.id)) fail('map.id', 'Unknown map')
        maps.remove([operation.id])
        pins.remove([operation.id])
        workspace = {
          ...workspace,
          activeMapId: workspace.activeMapId === operation.id ? null : workspace.activeMapId,
          maps: maps.items,
        }
        break
      case 'viewport.set': {
        if (!registry.renderers.has(operation.rendererId))
          fail('rendererId', `Unknown renderer: ${operation.rendererId}`)
        const mapId = operation.mapId === undefined ? workspace.activeMapId : operation.mapId
        if (mapId !== null && !maps.get(mapId)) fail('map.id', 'Unknown map')
        const key = viewportKey(operation.rendererId, mapId)
        workspace = {
          ...workspace,
          viewports: { ...workspace.viewports, [key]: { ...operation.value } },
        }
        break
      }
      case 'history.undo':
      case 'history.redo':
        throw new SchemaError([{ path: 'operations', message: 'Unknown operation' }])
      default:
        preferences = applyPreferenceOperation(preferences, operation, state.vocabs, registry)
    }
  }

  const conceptEdit = concepts.finish()
  const relationEdit = relations.finish()
  if (!reset && relationEdit.items !== state.graph.relations) {
    const unused = new Set(
      relationEdit.changes.flatMap((change) =>
        change.before ? [change.before.value.predicate] : [],
      ),
    )
    for (const vocab of state.vocabs) for (const type of vocab.relationTypes) unused.delete(type.id)
    for (const relation of relationEdit.items) {
      if (!unused.size) break
      unused.delete(relation.predicate)
    }
    types.remove(unused)
  }
  const typeEdit = types.finish()
  for (const map of maps.items) {
    if (!map.relationBends) continue
    const members = new Set(map.members.map(({ id }) => id))
    const kept = map.relationBends.filter(
      (bend) =>
        !!relations.get(relationKey(bend)) && members.has(bend.source) && members.has(bend.target),
    )
    if (kept.length < map.relationBends.length)
      updateMap(map.id, (map) => ({ ...map, relationBends: kept }))
  }
  const mapEdit = maps.finish()
  const pinEdit = pins.finish()
  const mapGroupEdit = mapGroups.finish()
  let candidate: GraphSnapshot = {
    concepts: conceptEdit.items,
    relations: relationEdit.items,
    relationTypes: typeEdit.items,
  }
  if (
    (candidate.concepts === state.graph.concepts &&
      candidate.relations === state.graph.relations &&
      candidate.relationTypes === state.graph.relationTypes) ||
    (reset && sameGraph(candidate, state.graph))
  ) {
    candidate = state.graph
    selected = explicitSelection
  }
  const changes = reset
    ? undefined
    : {
        concepts: conceptEdit.changes,
        relations: relationEdit.changes,
        relationTypes: typeEdit.changes,
      }
  if (candidate !== state.graph) checkGraphChanges(candidate, changes)
  if (mapEdit.items !== workspace.maps) workspace = { ...workspace, maps: mapEdit.items }
  if (pinEdit.items !== workspace.pinnedMapIds)
    workspace = { ...workspace, pinnedMapIds: pinEdit.items }
  if (mapGroupEdit.items !== workspace.mapGroups)
    workspace = pruneCollapsedMapGroups({ ...workspace, mapGroups: mapGroupEdit.items })
  if (workspace !== state.workspace) {
    checkWorkspaceChanges(candidate, workspace, state.workspace, changes)
    if (sameWorkspace(workspace, state.workspace)) workspace = state.workspace
  }
  if (preferences !== state.preferences) {
    parsePreferences(preferences)
    if (samePreferences(preferences, state.preferences)) preferences = state.preferences
  }
  const visibility = pruneMapVisibility({ hiddenMapGroupIds, hiddenMapIds }, workspace, state)
  if (
    reset ||
    workspace.activeMapId !== null ||
    !workspace.mapGroups?.some((g) => g.id === groupGraphId)
  )
    groupGraphId = undefined
  const mapGraph = materialize(
    candidate,
    workspace,
    state,
    visibility,
    changes,
    groupGraphId ?? null,
  )
  selected = reconcileSelection(mapGraph, selected)
  if (
    conversationReplaced &&
    conversation !== state.conversation &&
    JSON.stringify(conversation) === JSON.stringify(state.conversation) &&
    !state.persistenceIssues.some(({ path }) => path.startsWith('conversation'))
  )
    conversation = state.conversation
  if (sameItems(selected, state.selected, (a, b) => a.kind === b.kind && a.id === b.id))
    selected = state.selected
  if (
    pluginStorage !== state.pluginStorage &&
    JSON.stringify(pluginStorage) === JSON.stringify(state.pluginStorage)
  )
    pluginStorage = state.pluginStorage
  const unchanged =
    groupGraphId === state.groupGraphId &&
    highlightedMap === state.highlightedMap &&
    showOutlines === state.showOutlines &&
    candidate === state.graph &&
    workspace === state.workspace &&
    preferences === state.preferences &&
    selected === state.selected &&
    conversation === state.conversation &&
    documentId === state.documentId &&
    pluginStorage === state.pluginStorage &&
    visibility.hiddenMapGroupIds === state.hiddenMapGroupIds &&
    visibility.hiddenMapIds === state.hiddenMapIds
  const next = unchanged
    ? state
    : {
        ...state,
        graph: candidate,
        groupGraphId,
        highlightedMap,
        showOutlines,
        workspace,
        preferences,
        conversation,
        documentId,
        pluginStorage,
        selected,
        ...visibility,
        mapGraph,
      }
  const relationRewrites = [...relationOrigins].flatMap(([after, before]) => {
    const finalRelations = indexOf(candidate.relations, relationKey)
    return finalRelations.has(after) &&
      !finalRelations.has(before) &&
      !originalRelations().has(after)
      ? [{ before, after }]
      : []
  })
  return {
    next,
    reset,
    relationRewrites,
    delta: {
      concepts: conceptEdit.changes,
      relations: relationEdit.changes,
      relationTypes: typeEdit.changes,
      maps: mapChanges(mapEdit.changes),
      pinnedMapIds: pinEdit.changes,
      mapGroups: mapGroupEdit.changes,
    },
  }
}
