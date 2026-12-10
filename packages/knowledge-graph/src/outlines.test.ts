import assert from 'node:assert/strict'
import test from 'node:test'
import { constellationScene } from './constellations.ts'
import type { KnowledgeGraphLayout } from './layout.ts'

test('group maps preserve independent copies of shared concepts', () => {
  const graph = {
    concepts: ['shared', 'a', 'b'].map((id) => ({ id, label: id })),
    relations: [{ source: 'shared', predicate: 'r', target: 'b' }],
  }
  const member = (id: string, x: number, y: number) => ({ id, position: { x, y } })
  const maps = [
    { id: 'left', name: 'left', members: [member('shared', -20, 12), member('a', 60, 37)] },
    { id: 'right', name: 'right', members: [member('shared', 75, 44), member('b', 10, -15)] },
  ]
  const layout: KnowledgeGraphLayout = { positions: new Map(), alpha: 0 }
  const initial = constellationScene(graph, layout, maps)
  const [left, right] = initial.groups.map((g) => g.members)
  assert.equal(initial.bubbles.length, 4)
  assert.notEqual(left[0], right[0])
  assert.equal(left[0].id, right[0].id)
  assert.deepEqual([left[1].x! - left[0].x!, left[1].y! - left[0].y!], [80, 25])
  assert.deepEqual([right[1].x! - right[0].x!, right[1].y! - right[0].y!], [-65, -59])
  assert.equal(initial.lines[0].source, right[0])
})
