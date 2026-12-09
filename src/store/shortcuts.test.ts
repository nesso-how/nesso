import assert from 'node:assert/strict'
import test from 'node:test'
import { createNessoStore } from './create.ts'
import { preferencesSchema } from './settings.ts'

test('shortcut preferences set, reset and reject invalid combinations', () => {
  const { store } = createNessoStore(null)
  store.applyOperations([{ kind: 'preferences.shortcut', action: 'search', value: 'Alt+K' }])
  const changed = store.getState()
  assert.deepEqual(changed.preferences.shortcuts, { search: 'Alt+K' })
  assert.equal(changed.history.canUndo, false)
  assert.throws(() =>
    store.applyOperations([
      { kind: 'preferences.shortcut', action: 'redo', value: 'Meta+Shift+Z' },
    ]),
  )
  assert.equal(store.getState(), changed)
  store.applyOperations([{ kind: 'preferences.shortcut', action: 'search', value: null }])
  assert.deepEqual(store.getState().preferences.shortcuts, {})
})

test('saved shortcut preferences accept only known actions and canonical combinations', () => {
  const parse = (shortcuts: unknown) =>
    preferencesSchema.shape.shortcuts.safeParse(shortcuts).success
  assert.equal(parse({ undo: 'Alt+U', canvasTabs: 'Control+1' }), true)
  assert.equal(parse({ canvasTabs: 'Control+2' }), false)
  assert.equal(parse({ copy: 'Control+C' }), false)
})
