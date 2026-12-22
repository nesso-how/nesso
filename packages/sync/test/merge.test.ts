import assert from 'node:assert/strict'
import test from 'node:test'
import { graphSchema } from '@nesso-how/schema'
import {
  MergeEngine,
  orderBetween,
  SyncError,
  type Change,
  type Json,
  type Operation,
  type Target,
} from '../src/index.ts'

const concept = { kind: 'concept', id: 'urn:concept:a' } as const
const other = { kind: 'concept', id: 'urn:concept:b' } as const
const type = { kind: 'type', id: 'urn:type:t' } as const
const map = { kind: 'map', id: 'urn:map:m' } as const
const group = { kind: 'group', id: 'urn:group:g' } as const
const relation = {
  kind: 'relation',
  source: concept.id,
  predicate: type.id,
  target: other.id,
} as const
const member = { kind: 'member', mapId: map.id, id: concept.id } as const
const plugin = { kind: 'plugin', pluginId: 'demo', local: false, key: 'values' } as const

const create = (target: Target, fields: Record<string, Json>): Change => ({
  action: 'create',
  target,
  fields,
})
const patch = (target: Target, fields: Record<string, Json>): Change => ({
  action: 'patch',
  target,
  fields,
})
const notes = (text: string | null): Change => patch(concept, { notes: text })
const store = (target: Target, data: Json): Change => patch(target, { value: { data } })
const remove = (target: Target): Change => ({ action: 'delete', target })
const replica = (device: string) => new MergeEngine('test', device)
const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value))
const accepts = (engine: MergeEngine, ...ops: Operation[]) => {
  for (const op of ops) assert.equal(engine.receive(wire(op)), 'applied')
}
const legacyNote = (engine: MergeEngine, text: string, ms: number) => {
  const operation = {
    syncId: engine.syncId,
    ...engine.nextDot,
    payload: {
      version: 1,
      clock: { ms, counter: 0 },
      seen: engine.coverage,
      changes: [notes(text)],
    },
  } satisfies Operation
  accepts(engine, operation)
  return operation
}
const texts = (engine: MergeEngine) =>
  engine
    .read()
    .conflicts.map(({ text }) => text)
    .sort()
const seed = (...changes: Change[]) => {
  const a = replica('a')
  const b = replica('b')
  accepts(b, a.write(changes, 100))
  return { a, b }
}

test('operations merge independently per field, including HLC ties and a slow clock', () => {
  const { a, b } = seed(create(concept, { label: 'start' }))
  const label = a.write([patch(concept, { label: 'A' })], 200)
  const note = b.write([notes('B')], 200)
  accepts(a, note)
  accepts(b, label)
  assert.deepEqual(a.read().graph.concepts, [{ id: concept.id, label: 'A', notes: 'B' }])
  assert.deepEqual(b.read(), a.read())

  const first = a.write([patch(concept, { label: 'tied A' })], 10)
  const second = b.write([patch(concept, { label: 'tied B' })], 10)
  assert.deepEqual(first.payload.clock, { ms: 200, counter: 1 })
  assert.deepEqual(second.payload.clock, first.payload.clock)
  accepts(a, second)
  accepts(b, first)
  assert.equal(a.read().graph.concepts[0].label, 'tied B')
  const after = a.write([patch(concept, { label: 'A after seeing B' })], 0)
  assert.deepEqual(after.payload.clock, { ms: 200, counter: 2 })
  accepts(b, after)
  assert.equal(b.read().graph.concepts[0].label, 'A after seeing B')
  assert.deepEqual(b.field(concept, 'notes'), {
    value: 'B',
    stamp: { ...note.payload.clock, device: 'b' },
  })
  assert.deepEqual(b.field(concept, 'label')?.stamp, { ...after.payload.clock, device: 'a' })
})

test('replay waits for the full causal prefix; a snapshot can fill a gap without moving a transport cursor', () => {
  const { a, b } = seed(create(concept, { label: 'start' }))
  const one = a.write([notes('first')], 101)
  accepts(b, one)
  const after = b.write([notes(null)], 98)
  const c = replica('c')
  assert.equal(c.receive(one), 'blocked')
  assert.equal(c.receive(after), 'blocked')
  assert.deepEqual(c.coverage, {})
  const snapshot = a.snapshot(50)
  c.loadSnapshot(wire(snapshot))
  assert.deepEqual(c.coverage, { a: 2 })
  assert.equal(c.receive(one), 'duplicate')
  accepts(c, after)
  c.loadSnapshot(wire(snapshot))
  assert.equal(c.receive(after), 'duplicate')
  assert.deepEqual(c.read().graph.concepts, [{ id: concept.id, label: 'start' }])
  assert.deepEqual(texts(c), [])
})

test('a concurrent deletion defeats an edit and erases orphaned relations, layouts and scoped values', () => {
  const { a, b } = seed(
    create(concept, { label: 'A' }),
    create(other, { label: 'B' }),
    create(type, { label: 'link' }),
    create(map, { name: 'Map', order: '8' }),
  )
  const scoped = { ...plugin, scope: concept }
  const mapScoped = { ...plugin, scope: map }
  const gone = a.write([remove(concept), remove(map)], 110)
  const stale = b.write(
    [
      patch(concept, { label: 'cannot restore' }),
      create(relation, {}),
      create(member, { position: { x: 2, y: 3 } }),
      create({ kind: 'pin', mapId: map.id }, { order: '8' }),
      store(scoped, { private: true }),
      store(mapScoped, true),
    ],
    999,
  )
  const offline = b.snapshot(1)
  accepts(a, stale)
  accepts(b, gone)
  assert.deepEqual(a.read(), b.read())
  assert.deepEqual(
    a.read().graph.concepts.map(({ id }) => id),
    [other.id],
  )
  assert.equal(
    a.snapshot(1).payload.rows.some(({ target }) => target.kind === 'plugin'),
    false,
  )
  assert.deepEqual(a.deleted(concept), { a: 2 })
  assert.equal(a.field(concept, 'label'), undefined)

  const restore = a.write(
    [create(concept, { label: 'restored' }), create(map, { name: 'Restored', order: '8' })],
    1000,
  )
  const fresh = a.write([store(scoped, 'fresh')], 1001)
  accepts(b, restore, fresh)
  b.loadSnapshot(offline)
  assert.deepEqual(a.read(), b.read())
  assert.deepEqual(b.read().graph.relations, [])
  assert.deepEqual(b.read().workspace.maps[0].members, [])
  assert.deepEqual(b.read().workspace.pinnedMapIds, [])
  assert.deepEqual(
    b.read().pluginRecords.map(({ value }) => value),
    ['fresh'],
  )
})

test('restoring after only one of two concurrent deletions cannot resurrect the entity', () => {
  const { a, b } = seed(create(concept, { label: 'A' }))
  a.write([remove(concept)], 110)
  const restore = a.write([create(concept, { label: 'restored' })], 120)
  const gone = b.write([remove(concept)], 105)
  a.loadSnapshot(b.snapshot(1))
  b.loadSnapshot(a.snapshot(1))
  assert.equal(b.receive(restore), 'duplicate')
  assert.deepEqual(a.deleted(concept), { a: 2, b: 1 })
  assert.deepEqual(a.read().graph.concepts, [])
  assert.deepEqual(b.read(), a.read())
  assert.equal(a.receive(gone), 'duplicate')
})

test('concurrent relation creation folds to one edge and fractional keys order maps and groups', () => {
  const { a, b } = seed(
    create(concept, { label: 'A' }),
    create(other, { label: 'B' }),
    create(type, { label: 'link' }),
  )
  const left = orderBetween(null, null, a.nextDot)
  const right = orderBetween(null, null, b.nextDot)
  const laterGroup = { kind: 'group', id: 'urn:group:other' } as const
  const laterMap = { kind: 'map', id: 'urn:map:other' } as const
  const one = a.write(
    [
      create(relation, {}),
      create(group, { name: 'First', order: left }),
      create(map, { name: 'First', order: left, groupId: group.id }),
    ],
    110,
  )
  const two = b.write(
    [
      create(relation, {}),
      create(laterGroup, { name: 'Third', order: right }),
      create(laterMap, { name: 'Third', order: right }),
    ],
    110,
  )
  accepts(a, two)
  accepts(b, one)
  const middle = orderBetween(left, right, b.nextDot)
  accepts(
    a,
    b.write(
      [
        create({ ...map, id: 'in-between' }, { name: 'Second', order: middle }),
        create({ ...group, id: 'in-between' }, { name: 'Second', order: middle }),
      ],
      115,
    ),
  )
  assert.deepEqual(a.read(), b.read())
  assert.equal(graphSchema.parse(a.read().graph).relations.length, 1)
  assert.deepEqual(
    a.read().workspace.maps.map(({ name }) => name),
    ['First', 'Second', 'Third'],
  )
  assert.deepEqual(
    a.read().workspace.mapGroups.map(({ name }) => name),
    ['First', 'Second', 'Third'],
  )
})

test('fractional positions are dense even for adjacent prefixes and stay short when appending', () => {
  const dot = { device: 'a', sequence: 1 }
  const middle = orderBetween('8af', '8b', dot)
  assert.ok('8af' < middle && middle < '8b')
  let previous: string | null = null
  for (let slot = 0; slot < 100; slot++) {
    const key = orderBetween(previous, null, dot, slot)
    assert.ok(previous === null || previous < key)
    assert.ok(key.length < 70)
    previous = key
  }
})

test('layouts merge member styles independently and keep bends only for live map edges', () => {
  const end = { ...member, id: other.id }
  const { a, b } = seed(
    create(concept, { label: 'A' }),
    create(other, { label: 'B' }),
    create(type, { label: 'link' }),
    create(relation, {}),
    create(map, { name: 'Map', order: '8' }),
    create(member, { position: { x: 0, y: 0 }, color: '#ff00ff' }),
    create(end, { position: { x: 10, y: 10 } }),
  )
  const bend = { ...relation, kind: 'bend', mapId: map.id } as const
  const move = a.write(
    [patch(member, { position: { x: 4, y: 5 } }), create(bend, { bend: 10 })],
    110,
  )
  const style = b.write([patch(member, { color: null, bold: true })], 115)
  accepts(a, style)
  accepts(b, move)
  assert.deepEqual(b.read(), a.read())
  const [layout] = b.read().workspace.maps
  assert.deepEqual(layout.members[0], { id: concept.id, position: { x: 4, y: 5 }, bold: true })
  assert.deepEqual(layout.relationBends, [
    { source: concept.id, predicate: type.id, target: other.id, bend: 10 },
  ])
  accepts(a, b.write([remove(end)], 120))
  assert.equal(a.read().workspace.maps[0].relationBends, undefined)
  assert.equal(a.read().graph.relations.length, 1)
})

test('plugin records merge per key without interpreting JSON, and a later write can recreate a key', () => {
  const { a, b } = seed(store(plugin, { left: 1, right: 1 }))
  const second = { ...plugin, key: 'other' }
  const local = { ...plugin, local: true }
  const one = a.write([store(plugin, { left: 2 }), store(second, null), store(local, true)], 110)
  const two = b.write([store(plugin, { right: 2 })], 120)
  accepts(a, two)
  accepts(b, one)
  assert.deepEqual(
    a.read().pluginRecords.map(({ value }) => value),
    [null, { right: 2 }, true],
  )
  const deleted = a.write([patch(plugin, { value: null })], 110)
  const obsolete = b.snapshot(1)
  accepts(b, deleted)
  b.loadSnapshot(obsolete)
  assert.deepEqual(b.read(), a.read())
  assert.equal(a.read().pluginRecords.length, 2)
  const opaque = JSON.parse('{"__proto__":{"nested":1},"constructor":false}') as Json
  accepts(a, b.write([store(plugin, opaque)], 110))
  const fresh = replica('c')
  fresh.loadSnapshot(wire(b.snapshot(2)))
  assert.deepEqual(fresh.read(), a.read())
  assert.deepEqual(
    fresh.read().pluginRecords.find(({ key, local }) => key === 'values' && !local)?.value,
    opaque,
  )
})

test('only the latest offline draft survives, regardless of arrival order', () => {
  const { a, b } = seed(create(concept, { label: 'A', notes: 'base' }))
  const one = a.write([notes('draft 1')], 110)
  const two = a.write([notes('draft 2')], 120)
  const winner = b.write([notes('B')], 130)
  const left = a.snapshot(1)
  accepts(a, winner)
  assert.deepEqual(texts(a), ['draft 2'])
  accepts(b, one)
  assert.deepEqual(texts(b), ['draft 1'])
  const right = b.snapshot(1)
  accepts(b, two)
  assert.deepEqual(a.snapshot(2).payload, b.snapshot(2).payload)
  for (const snapshots of [
    [left, right],
    [right, left],
  ]) {
    const c = replica('c')
    for (const snapshot of snapshots) c.loadSnapshot(wire(snapshot))
    assert.deepEqual(c.snapshot(2).payload, a.snapshot(2).payload)
    assert.equal(c.read().graph.concepts[0].notes, 'B')
  }
})

test('a final draft preserves the earlier copy only if its writer saw the competing winner', () => {
  for (const [sawWinner, expected] of [
    [false, ['B']],
    [true, ['draft 1']],
  ] as const) {
    const { a, b } = seed(create(concept, { label: 'A', notes: 'base' }))
    const one = a.write([notes('draft 1')], 110)
    const winner = b.write([notes('B')], 120)
    if (sawWinner) accepts(a, winner)
    const final = a.write([notes('final')], 130)
    if (!sawWinner) accepts(a, winner)
    accepts(b, one, final)
    assert.equal(b.read().graph.concepts[0].notes, 'final')
    assert.deepEqual(texts(b), expected)
    assert.deepEqual(a.read(), b.read())
  }
})

test("editing another device's draft does not discard its copy", () => {
  const { a, b } = seed(create(concept, { label: 'A', notes: 'base' }))
  const c = replica('c')
  c.loadSnapshot(wire(a.snapshot(1)))
  const draft = b.write([notes('B')], 110)
  c.write([notes('C')], 130)
  accepts(a, draft)
  const revised = a.write([notes('A over B')], 120)
  accepts(c, draft, revised)
  assert.equal(c.read().graph.concepts[0].notes, 'C')
  assert.deepEqual(texts(c), ['A over B', 'B'])
})

test('a new draft supersedes pending legacy drafts and merges with an explicit discard', () => {
  const { a, b } = seed(create(concept, { label: 'A' }))
  const first = legacyNote(a, 'draft 1', 110)
  const second = legacyNote(a, 'draft 2', 120)
  const winner = b.write([notes('B')], 140)
  accepts(b, first, second)
  assert.deepEqual(texts(b), ['draft 1', 'draft 2'])
  const next = a.write(
    [
      notes('draft 3'),
      {
        action: 'discard-copy',
        target: concept,
        versions: [{ device: first.device, sequence: first.sequence }],
      },
    ],
    130,
  )
  accepts(b, next)
  accepts(a, winner)
  assert.deepEqual(texts(b), ['draft 3'])
  assert.deepEqual(a.read(), b.read())
})

test('a note restored after a deletion outranks a concurrent edit whatever the clocks', () => {
  for (const [time, restored] of [
    [115, { notes: 'base' }],
    [200, { notes: 'base' }],
    [200, {}],
  ] as const) {
    const { a, b } = seed(create(concept, { label: 'A', notes: 'base' }))
    const gone = a.write([remove(concept)], 110)
    const restore = a.write([create(concept, { label: 'A', ...restored })], 120)
    const edit = b.write([notes('B edit')], time)
    const c = replica('c')
    c.loadSnapshot(wire(a.snapshot(1)))
    accepts(a, edit)
    accepts(b, gone, restore)
    accepts(c, edit)
    for (const engine of [a, b, c]) {
      assert.equal(engine.read().graph.concepts[0].notes, 'notes' in restored ? 'base' : undefined)
      assert.deepEqual(texts(engine), ['B edit'])
    }
    const later = a.write([notes('later')], 300)
    accepts(b, later)
    accepts(c, later)
    assert.deepEqual(texts(a), ['B edit'])
    assert.deepEqual(b.read(), a.read())
    assert.deepEqual(c.read(), a.read())
  }
})

test('a later restore without notes empties the note and keeps the concurrent restore as a copy', () => {
  const { a, b } = seed(create(concept, { label: 'A', notes: 'base' }))
  const gone = a.write([remove(concept)], 110)
  accepts(b, gone)
  const restoreA = a.write([create(concept, { label: 'A', notes: 'A' })], 120)
  const restoreB = b.write([create(concept, { label: 'A' })], 130)
  accepts(a, restoreB)
  accepts(b, restoreA)
  for (const engine of [a, b]) {
    assert.equal(engine.read().graph.concepts[0].notes, undefined)
    assert.deepEqual(texts(engine), ['A'])
  }
  assert.deepEqual(b.read(), a.read())
})

test('drafts that each saw a different deletion fall back to clocks', () => {
  const { a, b } = seed(create(concept, { label: 'A', notes: 'base' }))
  const restore = (engine: MergeEngine, text: string, time: number) => [
    engine.write([remove(concept)], time),
    engine.write([create(concept, { label: 'A', notes: 'base' })], time + 1),
    engine.write([notes(text)], time + 2),
  ]
  const fromA = restore(a, 'A draft', 110)
  const fromB = restore(b, 'B draft', 120)
  accepts(a, ...fromB)
  accepts(b, ...fromA)
  accepts(b, a.write([create(concept, { label: 'A', notes: 'final' })], 200))
  for (const engine of [a, b]) {
    assert.equal(engine.read().graph.concepts[0].notes, 'final')
    assert.deepEqual(texts(engine), ['A draft'])
  }
  assert.deepEqual(b.read(), a.read())
})

test('compaction keeps a deletion that a pending concurrent edit has not seen', () => {
  const { a, b } = seed(create(concept, { label: 'A', notes: 'base' }))
  const gone = a.write([remove(concept)], 110)
  const checkpointA = a.write([], 111)
  const edit = b.write([notes('B edit')], 200)
  accepts(b, gone, checkpointA)
  const checkpointB = b.write([], 201)
  b.compactNotes(['a', 'b'], [checkpointA, checkpointB])
  assert.deepEqual(b.snapshot(3).payload.noteDeletions, [
    { target: concept, dot: { device: 'a', sequence: 2 } },
  ])
  const c = replica('c')
  c.loadSnapshot(wire(b.snapshot(3)))
  const restore = a.write([create(concept, { label: 'A', notes: 'base' })], 120)
  accepts(b, restore)
  accepts(c, restore)
  accepts(a, edit, checkpointB)
  for (const engine of [a, b, c]) {
    assert.equal(engine.read().graph.concepts[0].notes, 'base')
    assert.deepEqual(texts(engine), ['B edit'])
  }
  const settled = b.write([], 131)
  accepts(a, settled)
  a.compactNotes(['a', 'b'], [a.write([], 130), settled])
  assert.deepEqual(a.snapshot(5).payload.noteDeletions, [])
})

test('a stale snapshot cannot reopen comparisons that a compacted snapshot settled', () => {
  const { a, b } = seed(create(concept, { label: 'A', notes: 'base' }))
  const edit = b.write([notes('B edit')], 200)
  const stale = b.snapshot(1)
  const gone = a.write([remove(concept)], 110)
  a.write([create(concept, { label: 'A', notes: 'base' })], 120)
  accepts(b, gone)
  const checkpointB = b.write([], 201)
  accepts(a, edit, checkpointB)
  a.compactNotes(['a', 'b'], [a.write([], 130), checkpointB])
  const compacted = a.snapshot(2)
  assert.deepEqual(compacted.payload.noteDeletions, [])
  const later = a.write([notes('later')], 300)
  for (const snapshots of [
    [stale, compacted],
    [compacted, stale],
  ]) {
    const reader = replica('c')
    for (const snapshot of snapshots) reader.loadSnapshot(wire(snapshot))
    accepts(reader, later)
    assert.deepEqual(texts(reader), ['B edit'])
    assert.deepEqual(reader.read(), a.read())
  }
})

test('compaction waits for covered checkpoints and preserves discarded copies across snapshot joins', () => {
  const { a, b } = seed(create(concept, { label: 'A' }))
  const edit = a.write([notes('to discard')], 110)
  const keep = legacyNote(a, 'keep across compaction', 111)
  const one = b.write([notes('winner')], 120)
  accepts(a, one)
  const stale = a.snapshot(1)
  const versions = a.read().conflicts.find(({ text }) => text === 'to discard')!.versions
  const discard = a.write([{ action: 'discard-copy', target: concept, versions }], 121)
  const checkpointA = a.write([], 122)
  accepts(b, edit, keep, discard, checkpointA)
  const checkpointB = b.write([], 123)
  assert.throws(() => a.compactNotes(['a', 'b'], [checkpointA]), /Missing a checkpoint/)
  assert.throws(() => a.compactNotes(['a', 'b'], [checkpointA, checkpointB]), /covered/)
  accepts(a, checkpointB)
  a.compactNotes(['a', 'b'], [checkpointA, checkpointB])
  const compacted = a.snapshot(2)
  assert.deepEqual(compacted.payload.noteEdits, [])
  assert.deepEqual(
    compacted.payload.copies.map(({ text }) => text),
    ['keep across compaction'],
  )
  assert.deepEqual(
    compacted.payload.discardedCopies.map(({ dot }) => dot.sequence),
    [1, edit.sequence],
  )
  assert.doesNotMatch(JSON.stringify(compacted), /to discard/)
  for (const snapshots of [
    [compacted, stale],
    [stale, compacted],
  ]) {
    const reader = replica('c')
    for (const snapshot of snapshots) reader.loadSnapshot(wire(snapshot))
    assert.deepEqual(texts(reader), ['keep across compaction'])
    assert.equal(reader.receive(edit), 'duplicate')
    assert.equal(reader.read().graph.concepts[0].notes, 'winner')
    assert.deepEqual(reader.snapshot(3).payload, compacted.payload)
  }
})

test('discarding every known version leaves a later independent version eligible as a new copy', () => {
  const { a, b } = seed(create(concept, { label: 'A' }))
  const c = replica('c')
  const d = replica('d')
  c.loadSnapshot(a.snapshot(1))
  d.loadSnapshot(a.snapshot(1))
  const first = a.write([notes('duplicate')], 110)
  const second = c.write([notes('duplicate')], 111)
  const winner = b.write([notes('winner')], 130)
  const offline = d.write([notes('duplicate')], 112)
  accepts(a, second, winner)
  assert.deepEqual(texts(a), ['duplicate'])
  const [{ versions }] = a.read().conflicts
  assert.equal(versions.length, 2)
  const discard = a.write([{ action: 'discard-copy', target: concept, versions }], 132)
  accepts(b, first, second, offline, discard)
  accepts(a, offline)
  assert.deepEqual(a.read(), b.read())
  assert.deepEqual(a.read().conflicts[0].versions, [{ device: 'd', sequence: 1 }])
})

test('unknown payload versions and malformed input do not publish partial changes', () => {
  const engine = replica('b')
  const a = replica('a')
  const operation = a.write([create(concept, { label: 'A' })], 100)
  const snapshot = a.snapshot(1)
  const isError = (code: SyncError['code']) => (error: unknown) =>
    error instanceof SyncError && error.code === code
  assert.throws(
    () => engine.receive({ ...operation, payload: { version: 2 } }),
    isError('unsupported-version'),
  )
  assert.throws(
    () => engine.loadSnapshot({ ...snapshot, payload: { version: 2 } }),
    isError('unsupported-version'),
  )
  assert.throws(
    () => engine.loadSnapshot({ ...snapshot, syncId: 'different' }),
    isError('wrong-sync'),
  )
  assert.throws(
    () => engine.loadSnapshot({ ...snapshot, payload: { ...snapshot.payload, coverage: {} } }),
    isError('invalid'),
  )
  const deletion = { target: concept, dot: { device: 'a', sequence: 2 } }
  assert.throws(
    () =>
      engine.loadSnapshot({
        ...snapshot,
        payload: { ...snapshot.payload, noteDeletions: [deletion] },
      }),
    isError('invalid'),
  )
  a.write([remove(concept)], 110)
  a.write([create(concept, { label: 'A' })], 120)
  const restored = a.snapshot(3)
  assert.deepEqual(restored.payload.noteDeletions, [deletion])
  assert.throws(
    () => engine.loadSnapshot({ ...restored, payload: { ...restored.payload, noteDeletions: [] } }),
    isError('invalid'),
  )
  assert.throws(
    () =>
      engine.write([create(concept, { label: 'A' }), patch(type, { notes: 'not supported' })], 100),
    isError('invalid'),
  )
  assert.deepEqual(engine.coverage, {})
  assert.deepEqual(engine.read().graph.concepts, [])
})
