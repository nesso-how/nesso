import type { GraphSnapshot, WorkspaceMap } from '@nesso-how/core'
import { relationKey } from '@nesso-how/schema'
import {
  orderBetween,
  type Change,
  type Dot,
  type Json,
  type MergeEngine,
  type Target,
} from '@nesso-how/sync'
import type { PluginStorageNamespace } from '../store/plugin-storage.ts'
import type { SharedState } from '../store/types.ts'

type Shared = SharedState

type Fields = Record<string, Json>
type Member = WorkspaceMap['members'][number]
type Bend = NonNullable<WorkspaceMap['relationBends']>[number]
type PluginRecord = PluginStorageNamespace['records'][number]

// Structural equality that ignores key order.
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (key) =>
        Object.hasOwn(b, key) &&
        same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
    )
  )
}

const conceptFields = ({ label, notes }: GraphSnapshot['concepts'][number]): Fields => ({
  label,
  notes: notes ?? null,
})
const mapFields = ({ name, notes, groupId }: WorkspaceMap): Fields => ({
  name,
  notes: notes ?? null,
  groupId: groupId ?? null,
})
const memberFields = ({ position, color, bold, italic, strikethrough }: Member): Fields => ({
  position: { x: position.x, y: position.y },
  color: color ?? null,
  bold: bold ?? null,
  italic: italic ?? null,
  strikethrough: strikethrough ?? null,
})
const pluginTarget = (
  namespace: PluginStorageNamespace,
  { key, scope }: Pick<PluginRecord, 'key' | 'scope'>,
): Target => ({
  kind: 'plugin',
  pluginId: namespace.pluginId,
  local: namespace.local,
  ...(scope && { scope: { kind: scope.kind, id: scope.id } }),
  key,
})
const pluginKey = (
  namespace: PluginStorageNamespace,
  record: Pick<PluginRecord, 'key' | 'scope'>,
) =>
  JSON.stringify([
    namespace.pluginId,
    namespace.local,
    record.scope?.kind,
    record.scope?.id,
    record.key,
  ])

class Batch {
  private readonly changes = new Map<string, Change>()

  private key(target: Target) {
    return JSON.stringify(target)
  }

  set(action: 'create' | 'patch', target: Target, fields: Fields) {
    const key = this.key(target)
    const previous = this.changes.get(key)
    if (previous && previous.action !== 'delete' && previous.action !== 'discard-copy')
      this.changes.set(key, { ...previous, fields: { ...previous.fields, ...fields } })
    else this.changes.set(key, { action, target, fields })
  }

  delete(target: Target) {
    this.changes.set(this.key(target), { action: 'delete', target })
  }

  list(): Change[] {
    return [...this.changes.values()]
  }
}

function diff<T>(
  batch: Batch,
  previous: readonly T[],
  next: readonly T[],
  key: (item: T) => string,
  target: (item: T) => Target,
  fields: (item: T) => Fields,
) {
  if (previous === next) return
  const before = new Map(previous.map((item) => [key(item), item]))
  for (const item of next) {
    const id = key(item)
    const old = before.get(id)
    before.delete(id)
    if (old === item) continue
    const now = fields(item)
    if (old === undefined) {
      batch.set('create', target(item), now)
      continue
    }
    const was = fields(old)
    const patch = Object.fromEntries(
      Object.entries(now).filter(([name, value]) => !same(value, was[name])),
    )
    if (Object.keys(patch).length) batch.set('patch', target(item), patch)
  }
  for (const old of before.values()) batch.delete(target(old))
}

// Positions of the longest run of items that already have increasing keys.
function keptOrder(keys: readonly (string | undefined)[]): Set<number> {
  const tails: number[] = []
  const parents = new Array<number>(keys.length).fill(-1)
  keys.forEach((key, index) => {
    if (key === undefined) return
    let low = 0
    let high = tails.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (keys[tails[middle]]! < key) low = middle + 1
      else high = middle
    }
    if (low > 0) parents[index] = tails[low - 1]
    tails[low] = index
  })
  const kept = new Set<number>()
  for (let index = tails.at(-1) ?? -1; index >= 0; index = parents[index]) kept.add(index)
  return kept
}

function order(
  batch: Batch,
  ids: readonly string[],
  target: (id: string) => Target,
  current: (target: Target) => string | undefined,
  next: { dot: Dot; slot: number },
) {
  const keys = ids.map((id) => current(target(id)))
  const kept = keptOrder(keys)
  let before: string | null = null
  ids.forEach((id, index) => {
    if (kept.has(index)) {
      before = keys[index]!
      return
    }
    let after: string | null = null
    for (let at = index + 1; at < ids.length; at++)
      if (kept.has(at)) {
        after = keys[at]!
        break
      }
    const key = orderBetween(before, after, next.dot, next.slot++)
    batch.set(keys[index] === undefined ? 'create' : 'patch', target(id), { order: key })
    before = key
  })
}

const mapTarget = (id: string): Target => ({ kind: 'map', id })
const groupTarget = (id: string): Target => ({ kind: 'group', id })
const pinTarget = (mapId: string): Target => ({ kind: 'pin', mapId })

// Changes that turn the previous shared state into the next, for the operation at `dot`.
export function toChanges(
  previous: Shared,
  next: Shared,
  orderOf: (target: Target) => string | undefined,
  dot: Dot,
): Change[] {
  const batch = new Batch()
  const { graph: before, workspace: was } = previous
  const { graph: after, workspace: now } = next
  diff(
    batch,
    before.concepts,
    after.concepts,
    ({ id }) => id,
    ({ id }) => ({ kind: 'concept', id }),
    conceptFields,
  )
  diff(
    batch,
    before.relationTypes,
    after.relationTypes,
    ({ id }) => id,
    ({ id }) => ({ kind: 'type', id }),
    ({ label }) => ({ label }),
  )
  diff(
    batch,
    before.relations,
    after.relations,
    relationKey,
    ({ source, predicate, target }) => ({ kind: 'relation', source, predicate, target }),
    () => ({}),
  )
  diff(
    batch,
    was.mapGroups,
    now.mapGroups,
    ({ id }) => id,
    ({ id }) => groupTarget(id),
    ({ name }) => ({ name }),
  )
  diff(
    batch,
    was.maps,
    now.maps,
    ({ id }) => id,
    ({ id }) => mapTarget(id),
    mapFields,
  )
  diff(
    batch,
    was.pinnedMapIds,
    now.pinnedMapIds,
    (id) => id,
    pinTarget,
    () => ({}),
  )
  if (was.maps !== now.maps) {
    const oldMaps = new Map(was.maps.map((map) => [map.id, map]))
    for (const map of now.maps) {
      const old = oldMaps.get(map.id)
      if (old === map) continue
      diff(
        batch,
        old?.members ?? [],
        map.members,
        ({ id }) => id,
        ({ id }) => ({ kind: 'member', mapId: map.id, id }),
        memberFields,
      )
      diff(
        batch,
        old?.relationBends ?? [],
        map.relationBends ?? [],
        relationKey,
        ({ source, predicate, target }: Bend) => ({
          kind: 'bend',
          mapId: map.id,
          source,
          predicate,
          target,
        }),
        ({ bend }) => ({ bend }),
      )
    }
  }
  const slots = { dot, slot: 0 }
  if (was.mapGroups !== now.mapGroups)
    order(
      batch,
      now.mapGroups.map(({ id }) => id),
      groupTarget,
      orderOf,
      slots,
    )
  if (was.maps !== now.maps)
    order(
      batch,
      now.maps.map(({ id }) => id),
      mapTarget,
      orderOf,
      slots,
    )
  if (was.pinnedMapIds !== now.pinnedMapIds)
    order(batch, now.pinnedMapIds, pinTarget, orderOf, slots)
  if (previous.pluginStorage !== next.pluginStorage) {
    const records = (namespaces: readonly PluginStorageNamespace[]) =>
      namespaces.flatMap((namespace) => namespace.records.map((record) => ({ namespace, record })))
    const old = new Map(
      records(previous.pluginStorage).map((entry) => [
        pluginKey(entry.namespace, entry.record),
        entry,
      ]),
    )
    for (const { namespace, record } of records(next.pluginStorage)) {
      const key = pluginKey(namespace, record)
      const was = old.get(key)
      old.delete(key)
      if (was && same(was.record.value, record.value)) continue
      batch.set('patch', pluginTarget(namespace, record), { value: { data: record.value as Json } })
    }
    for (const { namespace, record } of old.values())
      batch.set('patch', pluginTarget(namespace, record), { value: null })
  }
  return batch.list()
}

// Keeps the current order of unordered items and appends new ones in their projected order.
function keepOrder<T>(
  current: readonly T[],
  projected: readonly T[],
  key: (item: T) => string,
  equal: (a: T, b: T) => boolean,
): readonly T[] {
  const incoming = new Map(projected.map((item) => [key(item), item]))
  const kept: T[] = []
  let changed = current.length !== projected.length
  for (const item of current) {
    const id = key(item)
    const next = incoming.get(id)
    if (next === undefined) {
      changed = true
      continue
    }
    incoming.delete(id)
    if (equal(item, next)) kept.push(item)
    else {
      kept.push(next)
      changed = true
    }
  }
  if (incoming.size) changed = true
  return changed ? [...kept, ...incoming.values()] : current
}

type Read = ReturnType<MergeEngine['read']>

// The shared state an engine projects, reusing current objects where nothing changed.
export function fromRead(read: Read, current: Shared): Shared {
  const graph: GraphSnapshot = {
    concepts: keepOrder(current.graph.concepts, read.graph.concepts, ({ id }) => id, same),
    relationTypes: keepOrder(
      current.graph.relationTypes,
      read.graph.relationTypes,
      ({ id }) => id,
      same,
    ),
    relations: keepOrder(current.graph.relations, read.graph.relations, relationKey, same),
  }
  const oldMaps = new Map(current.workspace.maps.map((map) => [map.id, map]))
  const maps = read.workspace.maps.map((projected): WorkspaceMap => {
    const old = oldMaps.get(projected.id)
    const members = keepOrder(old?.members ?? [], projected.members, ({ id }) => id, same)
    const bends = keepOrder(
      old?.relationBends ?? [],
      projected.relationBends ?? [],
      relationKey,
      same,
    )
    const map: WorkspaceMap = {
      id: projected.id,
      name: projected.name,
      ...(projected.notes !== undefined && { notes: projected.notes }),
      members,
      ...(bends.length > 0 && { relationBends: bends }),
      ...(projected.groupId !== undefined && { groupId: projected.groupId }),
    }
    return old && same(old, map) ? old : map
  })
  const unchanged = <T>(previous: readonly T[], next: readonly T[]) =>
    previous.length === next.length && next.every((item, index) => item === previous[index])
  const oldGroups = new Map(current.workspace.mapGroups.map((group) => [group.id, group]))
  const groups = read.workspace.mapGroups.map((group) => {
    const old = oldGroups.get(group.id)
    return old && old.name === group.name ? old : group
  })
  const workspace = {
    maps: unchanged(current.workspace.maps, maps) ? current.workspace.maps : maps,
    mapGroups: unchanged(current.workspace.mapGroups, groups)
      ? current.workspace.mapGroups
      : groups,
    pinnedMapIds: same(current.workspace.pinnedMapIds, read.workspace.pinnedMapIds)
      ? current.workspace.pinnedMapIds
      : read.workspace.pinnedMapIds,
  }
  return {
    graph:
      graph.concepts === current.graph.concepts &&
      graph.relationTypes === current.graph.relationTypes &&
      graph.relations === current.graph.relations
        ? current.graph
        : graph,
    workspace,
    pluginStorage: pluginStorageFrom(read.pluginRecords, current.pluginStorage),
  }
}

function pluginStorageFrom(
  records: Read['pluginRecords'],
  current: readonly PluginStorageNamespace[],
): readonly PluginStorageNamespace[] {
  const grouped = new Map<string, { pluginId: string; local: boolean; records: PluginRecord[] }>()
  for (const { pluginId, local, key, scope, value } of records) {
    const id = JSON.stringify([pluginId, local])
    const namespace = grouped.get(id) ?? { pluginId, local, records: [] }
    namespace.records.push({ key, ...(scope && { scope }), value } as PluginRecord)
    grouped.set(id, namespace)
  }
  const namespaces: PluginStorageNamespace[] = []
  let changed = false
  for (const old of current) {
    const id = JSON.stringify([old.pluginId, old.local])
    const projected = grouped.get(id)
    grouped.delete(id)
    const kept = keepOrder(
      old.records,
      projected?.records ?? [],
      (record) => pluginKey(old, record),
      same,
    )
    if (kept === old.records) namespaces.push(old)
    else {
      changed = true
      namespaces.push({ ...old, revision: old.revision + 1, records: kept })
    }
  }
  for (const { pluginId, local, records } of grouped.values()) {
    changed = true
    namespaces.push({ pluginId, local, revision: 1, records })
  }
  return changed ? namespaces : current
}
