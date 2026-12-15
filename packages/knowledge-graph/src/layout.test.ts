import assert from 'node:assert/strict'
import test from 'node:test'
import type { Position } from '@nesso-how/schema'
import { remember, scene, settle, simulation, type KnowledgeGraphLayout } from './layout.ts'

const empty = (): KnowledgeGraphLayout => ({ positions: new Map(), alpha: 0 })
const map = (...ids: string[]) => ({ members: ids.map((id) => ({ id })) })
const distance = (a: Position, b: Position) => Math.hypot(a.x - b.x, a.y - b.y)
const midpoint = (a: Position, b: Position) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

const graph = {
  concepts: ['a', 'b', 'c', 'd'].map((id) => ({ id: `urn:${id}`, label: id })),
  relations: [
    { source: 'urn:a', predicate: 'urn:p', target: 'urn:b' },
    { source: 'urn:b', predicate: 'urn:p', target: 'urn:c' },
    { source: 'urn:c', predicate: 'urn:p', target: 'urn:c' },
  ],
}

test('settle reuses the session cache until map membership changes', () => {
  const grouped = { ...graph, maps: [map('urn:a', 'urn:d'), map('urn:a', 'urn:c')] }
  const first = empty()
  const second = empty()
  const { lines } = settle(grouped, first)
  settle(grouped, second)
  assert.equal(lines.length, 2)
  assert.deepEqual(second, first)
  const cached = structuredClone(first)
  settle({ ...graph, maps: [map('urn:c', 'urn:a'), map('urn:d', 'urn:a')] }, first)
  assert.deepEqual(first, cached)
  settle(graph, first)
  assert.notDeepEqual(first.positions, cached.positions)
})

test('overlapping maps pull their members together around one shared node', () => {
  const ids = ['a', 'b', 'bridge', 'c', 'd', 'unmapped']
  const linked = {
    concepts: ids.map((id) => ({ id, label: id })),
    relations: [
      ['a', 'c'],
      ['a', 'bridge'],
      ['bridge', 'c'],
      ['d', 'unmapped'],
    ].map(([source, target]) => ({ source, target, predicate: 'p' })),
  }
  const before = empty()
  const after = empty()
  settle(linked, before)
  const { bubbles, lines } = settle(
    { ...linked, maps: [map('a', 'b', 'bridge'), map('bridge', 'c', 'd')] },
    after,
  )

  assert.deepEqual(
    bubbles.map(({ id }) => id),
    ids,
  )
  assert.equal(lines.length, linked.relations.length)
  const [a, b, bridge, c, d] = ids.map((id) => after.positions.get(id)!)
  assert.ok(distance(a, b) < distance(before.positions.get('a')!, before.positions.get('b')!))
  assert.ok(distance(c, d) < distance(before.positions.get('c')!, before.positions.get('d')!))
  const left = midpoint(a, b)
  const right = midpoint(c, d)
  assert.ok(distance(bridge, left) < distance(left, right))
  assert.ok(distance(bridge, right) < distance(left, right))
})

test('new concepts start beside a placed neighbor and heat grows with their share', () => {
  const layout = empty()
  settle(graph, layout)
  const grown = scene(
    {
      concepts: [...graph.concepts, { id: 'urn:e', label: 'e' }],
      relations: [...graph.relations, { source: 'urn:e', predicate: 'urn:p', target: 'urn:d' }],
    },
    layout.positions,
  )
  const [d, e] = ['urn:d', 'urn:e'].map((id) => grown.bubbles.find((bubble) => bubble.id === id)!)
  assert.ok(Math.hypot(e.x! - d.x!, e.y! - d.y!) < 96)
  assert.equal(grown.heat, 0.3)
  assert.equal(scene(graph, new Map()).heat, 1)
})

test('new concepts without placed neighbors start together outside the layout', () => {
  const layout = empty()
  const { bubbles } = settle(graph, layout)
  const center = {
    x: bubbles.reduce((sum, { x }) => sum + x!, 0) / bubbles.length,
    y: bubbles.reduce((sum, { y }) => sum + y!, 0) / bubbles.length,
  }
  const reach = Math.max(...bubbles.map(({ x, y }) => Math.hypot(x! - center.x, y! - center.y)))
  const grown = scene(
    {
      concepts: [
        ...graph.concepts,
        ...['e', 'fresh'].map((id) => ({ id: `urn:${id}`, label: id })),
      ],
      relations: [...graph.relations, { source: 'urn:e', predicate: 'urn:p', target: 'urn:fresh' }],
    },
    layout.positions,
  )
  const [e, f] = ['urn:e', 'urn:fresh'].map((id) =>
    grown.bubbles.find((bubble) => bubble.id === id)!,
  )
  for (const { x, y } of [e, f]) assert.ok(Math.hypot(x! - center.x, y! - center.y) > reach)
  assert.ok(Math.hypot(e.x! - f.x!, e.y! - f.y!) < 96)
})

test('settle resumes an interrupted layout until it cools', () => {
  const layout = empty()
  const current = scene(graph, layout.positions)
  const forces = simulation(current).alpha(current.heat).tick(10)
  remember(current, layout, forces.alpha())
  const interrupted = structuredClone(layout)
  settle(graph, layout)
  assert.ok(layout.alpha < forces.alphaMin())
  assert.notDeepEqual(layout.positions, interrupted.positions)
})
