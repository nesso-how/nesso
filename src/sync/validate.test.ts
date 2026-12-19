import assert from 'node:assert/strict'
import test from 'node:test'
import { MergeEngine, type Change } from '@nesso-how/sync'
import { maxConceptLabelLength } from '../store/settings.ts'
import { validRemoteOperation } from './validate.ts'

const operation = (change: Change) => new MergeEngine('sync', 'device').write([change], 1)

test('remote operations must respect store limits', () => {
  const concept = { kind: 'concept', id: 'urn:a' } as const
  assert.ok(
    validRemoteOperation(operation({ action: 'patch', target: concept, fields: { label: 'A' } })),
  )
  assert.ok(
    !validRemoteOperation(
      operation({
        action: 'patch',
        target: concept,
        fields: { label: 'a'.repeat(maxConceptLabelLength + 1) },
      }),
    ),
  )
  const plugin = { kind: 'plugin', pluginId: 'example.plugin', local: false, key: 'key' } as const
  assert.ok(
    validRemoteOperation(
      operation({ action: 'patch', target: plugin, fields: { value: { data: { ok: true } } } }),
    ),
  )
  assert.ok(
    !validRemoteOperation(
      operation({
        action: 'patch',
        target: { ...plugin, pluginId: 'Not An Id' },
        fields: { value: null },
      }),
    ),
  )
})
