import assert from 'node:assert/strict'
import test from 'node:test'
import { hasAiEffects } from './effects.ts'
import type { AiEffects } from './results.ts'

const counts = { added: 0, updated: 0, removed: 0 }
const empty: AiEffects = {
  concepts: counts,
  relations: counts,
  relationTypes: counts,
  maps: counts,
  mapGroups: counts,
  memberships: 0,
}

test('effect detection includes each group and membership-only changes', () => {
  assert.equal(hasAiEffects(empty), false)
  for (const group of ['concepts', 'relations', 'relationTypes', 'maps', 'mapGroups'] as const) {
    for (const change of ['added', 'updated', 'removed'] as const) {
      assert.equal(hasAiEffects({ ...empty, [group]: { ...counts, [change]: 1 } }), true)
    }
  }
  assert.equal(hasAiEffects({ ...empty, memberships: 1 }), true)
})
