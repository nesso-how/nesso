import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import type { WorkspaceMap, WorkspaceState } from '@nesso-how/core'
import { NessoError } from '@nesso-how/errors'
import { relationKey, type Graph } from '@nesso-how/schema'
import {
  conceptIds,
  graphArbitrary,
  label,
  position,
  typeIds,
} from '../../packages/schema/test/arbitraries.ts'
import { workspaceArbitrary } from './arbitraries.ts'
import type { Change } from './delta.ts'
import { maxConceptLabelLength, maxRelationLabelLength, parseWorkspace } from './settings.ts'
import {
  checkGraph,
  checkGraphChanges,
  checkWorkspace,
  checkWorkspaceChanges,
  type GraphChanges,
} from './validation.ts'

const graph: Graph = {
  concepts: [
    { id: 'urn:n1', label: 'One' },
    { id: 'urn:n2', label: 'Two' },
  ],
  relationTypes: [{ id: 'urn:links', label: 'links' }],
  relations: [{ source: 'urn:n1', predicate: 'urn:links', target: 'urn:n2' }],
}
const workspace: WorkspaceState = {
  activeMapId: null,
  pinnedMapIds: [],
  mapGroups: [],
  maps: [
    {
      id: 'urn:map',
      name: 'Map',
      members: graph.concepts.map(({ id }) => ({ id, position: { x: 0, y: 0 } })),
    },
  ],
  viewports: {},
}
const removal: GraphChanges = {
  concepts: [{ id: 'urn:n2', before: { index: 1, value: graph.concepts[1] } }],
  relations: [],
  relationTypes: [],
}

const issues = (check: () => void): NessoError['issues'] => {
  try {
    check()
  } catch (error) {
    if (error instanceof NessoError) return error.issues
    throw error
  }
  return assert.fail('Expected validation to fail')
}

test('incremental checks report full issues when a removal breaks unchanged references', () => {
  const removed = { ...graph, concepts: [graph.concepts[0]] }
  assert.deepEqual(
    issues(() => checkGraphChanges(removed, removal)),
    issues(() => checkGraph(removed)),
  )
  const pruned = { ...removed, relations: [] }
  checkGraphChanges(pruned, removal)
  assert.deepEqual(
    issues(() => checkWorkspaceChanges(pruned, workspace, workspace, removal)),
    issues(() => checkWorkspace(pruned, workspace)),
  )
})

const anyId = fc.constantFrom(...conceptIds, ...typeIds, 'not an IRI')
const at = fc.nat()
const pick = <T>(items: readonly T[], index: number): T | undefined => items[index % items.length]
const without = <T>(items: readonly T[], item: T | undefined) => items.filter((x) => x !== item)

const graphEdit = fc.oneof(
  fc.record({ kind: fc.constant('removeConcept'), at, cascade: fc.boolean() }),
  fc.record({ kind: fc.constant('removeType'), at, cascade: fc.boolean() }),
  fc.record({ kind: fc.constant('removeRelation'), at, bent: fc.boolean() }),
  fc.record({ kind: fc.constant('copyRelation'), at }),
  fc.record({
    kind: fc.constant('addConcept'),
    id: anyId,
    label: fc.oneof(label, fc.constant('x'.repeat(maxConceptLabelLength + 1))),
  }),
  fc.record({
    kind: fc.constant('addType'),
    id: anyId,
    label: fc.oneof(label, fc.constant('x'.repeat(maxRelationLabelLength + 1))),
  }),
  fc.record({ kind: fc.constant('addRelation'), source: anyId, predicate: anyId, target: anyId }),
  fc.record({
    kind: fc.constant('relabel'),
    at,
    label: fc.oneof(label, fc.constant('x'.repeat(maxConceptLabelLength + 1))),
  }),
)

const editGraph = (
  graph: Graph,
  edit: typeof graphEdit extends fc.Arbitrary<infer T> ? T : never,
  bent: ReadonlySet<string>,
): Graph => {
  switch (edit.kind) {
    case 'removeConcept': {
      const concept = pick(graph.concepts, edit.at)
      return {
        ...graph,
        concepts: without(graph.concepts, concept),
        relations: edit.cascade
          ? graph.relations.filter((r) => r.source !== concept?.id && r.target !== concept?.id)
          : graph.relations,
      }
    }
    case 'removeType': {
      const type = pick(graph.relationTypes, edit.at)
      return {
        ...graph,
        relationTypes: without(graph.relationTypes, type),
        relations: edit.cascade
          ? graph.relations.filter((r) => r.predicate !== type?.id)
          : graph.relations,
      }
    }
    case 'removeRelation': {
      const candidates = edit.bent
        ? graph.relations.filter((relation) => bent.has(relationKey(relation)))
        : graph.relations
      return { ...graph, relations: without(graph.relations, pick(candidates, edit.at)) }
    }
    case 'copyRelation': {
      const relation = pick(graph.relations, edit.at)
      return relation ? { ...graph, relations: [...graph.relations, { ...relation }] } : graph
    }
    case 'addConcept':
      return { ...graph, concepts: [...graph.concepts, { id: edit.id, label: edit.label }] }
    case 'addType':
      return {
        ...graph,
        relationTypes: [...graph.relationTypes, { id: edit.id, label: edit.label }],
      }
    case 'addRelation': {
      const { source, predicate, target } = edit
      return { ...graph, relations: [...graph.relations, { source, predicate, target }] }
    }
    case 'relabel': {
      const concept = pick(graph.concepts, edit.at)
      return {
        ...graph,
        concepts: graph.concepts.map((c) => (c === concept ? { ...c, label: edit.label } : c)),
      }
    }
  }
}

const mapEdit = fc.oneof(
  fc.record({ kind: fc.constant('removeMap'), at }),
  fc.record({ kind: fc.constant('addMember'), at, id: anyId, position }),
  fc.record({ kind: fc.constant('removeMember'), at, member: at }),
  fc.record({
    kind: fc.constant('addBend'),
    at,
    relation: fc.oneof(at, fc.record({ source: anyId, predicate: anyId, target: anyId })),
  }),
  fc.record({ kind: fc.constant('prune'), at }),
)

const editMap = (
  graph: Graph,
  map: WorkspaceMap,
  edit: typeof mapEdit extends fc.Arbitrary<infer T> ? T : never,
): WorkspaceMap | undefined => {
  switch (edit.kind) {
    case 'removeMap':
      return undefined
    case 'addMember':
      return { ...map, members: [...map.members, { id: edit.id, position: edit.position }] }
    case 'removeMember':
      return { ...map, members: without(map.members, pick(map.members, edit.member)) }
    case 'addBend': {
      const relation =
        typeof edit.relation === 'number' ? pick(graph.relations, edit.relation) : edit.relation
      if (!relation) return map
      const { source, predicate, target } = relation
      const bend = { source, predicate, target, bend: 1 }
      return { ...map, relationBends: [...(map.relationBends ?? []), bend] }
    }
    case 'prune': {
      const concepts = new Set(graph.concepts.map(({ id }) => id))
      const relations = new Set(graph.relations.map(relationKey))
      const members = map.members.filter(({ id }) => concepts.has(id))
      const ids = new Set(members.map(({ id }) => id))
      const relationBends = map.relationBends?.filter(
        (bend) => relations.has(relationKey(bend)) && ids.has(bend.source) && ids.has(bend.target),
      )
      return { ...map, members, ...(relationBends && { relationBends }) }
    }
  }
}

const editWorkspace = (
  graph: Graph,
  workspace: WorkspaceState,
  edits: readonly (typeof mapEdit extends fc.Arbitrary<infer T> ? T : never)[],
): WorkspaceState => {
  let maps = workspace.maps
  for (const edit of edits) {
    const map = pick(maps, edit.at)
    if (!map) continue
    const next = editMap(graph, map, edit)
    maps = next ? maps.map((item) => (item === map ? next : item)) : without(maps, map)
  }
  const activeMapId = maps.some(({ id }) => id === workspace.activeMapId)
    ? workspace.activeMapId
    : null
  return { ...workspace, activeMapId, maps }
}

const diff = <T>(before: readonly T[], after: readonly T[], key: (item: T) => string) =>
  [...new Set([...before, ...after].map(key))].flatMap((id): Change<T>[] => {
    const old = before.filter((item) => key(item) === id)
    const next = after.filter((item) => key(item) === id)
    if (old.length === next.length && old.every((item, index) => item === next[index])) return []
    const oldIndex = before.findIndex((item) => key(item) === id)
    const newIndex = after.findLastIndex((item) => key(item) === id)
    return [
      {
        id,
        ...(oldIndex >= 0 && { before: { index: oldIndex, value: before[oldIndex] } }),
        ...(newIndex >= 0 && { after: { index: newIndex, value: after[newIndex] } }),
      },
    ]
  })

const rejects = (check: () => void): boolean => {
  try {
    check()
    return false
  } catch (error) {
    if (error instanceof NessoError) return true
    throw error
  }
}

test('incremental checks reject exactly what full checks reject after edits to a valid document', () => {
  fc.assert(
    fc.property(
      graphArbitrary.chain((graph) =>
        fc.record({
          graph: fc.constant(graph),
          workspace: workspaceArbitrary(graph),
          graphEdits: fc.array(graphEdit, { maxLength: 4 }),
          mapEdits: fc.array(mapEdit, { maxLength: 4 }),
        }),
      ),
      ({ graph, workspace, graphEdits, mapEdits }) => {
        const bent = new Set(
          workspace.maps.flatMap(({ relationBends }) => (relationBends ?? []).map(relationKey)),
        )
        const edited = graphEdits.reduce((next, edit) => editGraph(next, edit, bent), graph)
        const changes: GraphChanges = {
          concepts: diff(graph.concepts, edited.concepts, ({ id }) => id),
          relations: diff(graph.relations, edited.relations, relationKey),
          relationTypes: diff(graph.relationTypes, edited.relationTypes, ({ id }) => id),
        }
        const invalidGraph = rejects(() => checkGraph(edited))
        assert.equal(
          rejects(() => checkGraphChanges(edited, changes)),
          invalidGraph,
        )
        if (invalidGraph) return
        const next = editWorkspace(edited, workspace, mapEdits)
        assert.equal(
          rejects(() => checkWorkspaceChanges(edited, next, workspace, changes)),
          rejects(() => checkWorkspace(edited, parseWorkspace(next))),
        )
      },
    ),
    { numRuns: 1000 },
  )
})
