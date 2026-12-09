import assert from 'node:assert/strict'
import test from 'node:test'
import { createNessoStore } from '../store/create.ts'
import { connectTheme, syncAppearance } from './index.ts'
import themeFixture from '../../packages/plugin/test/theme.json' with { type: 'json' }

const createSystem = () => {
  const listeners = new Set<() => void>()
  const system = {
    matches: false,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    change: (matches: boolean) => {
      system.matches = matches
      for (const listener of listeners) listener()
    },
  }
  return system as typeof system & MediaQueryList
}

test('the host applies only registered themes, tracks changes, and disconnects cleanly', () => {
  for (const registered of [false, true]) {
    const host = createNessoStore(null)
    const theme = themeFixture
    if (registered) host.registerTheme(theme)
    const applied: string[] = []
    const disconnect = connectTheme(host, createSystem(), (definition) =>
      applied.push(definition.id),
    )
    assert.deepEqual(applied, registered ? ['light'] : [])
    if (!registered) host.registerTheme(theme)
    assert.deepEqual(applied, ['light'])
    host.registerTheme({ ...themeFixture, id: 'alternative' })
    host.store.setActiveTheme('light')
    host.store.setConceptLabel(host.store.getState().graph.concepts[0].id, 'Renamed')
    assert.equal(applied.length, 1)
    host.store.setActiveTheme('alternative')
    assert.deepEqual(applied, ['light', 'alternative'])
    host.replacePluginDefinitions([
      {
        ...themeFixture,
        id: 'alternative',
        metrics: { ...themeFixture.metrics, 'radius-control': 8 },
      },
      themeFixture,
    ])
    assert.deepEqual(applied, ['light', 'alternative', 'alternative'])
    assert.equal(host.getTheme('alternative')!.metrics['radius-control'], 8)
    disconnect()
    host.store.setActiveTheme('light')
    assert.equal(applied.length, 3)
  }
})

test('the host resolves the color scheme from the appearance preference or the system', () => {
  const host = createNessoStore(null)
  host.registerTheme(themeFixture)
  const system = createSystem()
  const applied: string[] = []
  const disconnect = connectTheme(host, system, (_definition, scheme) => applied.push(scheme))
  const synced: string[] = []
  const stopSync = syncAppearance(host, (appearance) => synced.push(appearance))
  const setAppearance = (value: 'system' | 'light' | 'dark') =>
    host.store.applyOperations([{ kind: 'preferences.appearance', value }])
  system.change(true)
  setAppearance('light')
  system.change(false)
  system.change(true)
  setAppearance('dark')
  setAppearance('system')
  host.store.setConceptLabel(host.store.getState().graph.concepts[0].id, 'Renamed')
  assert.deepEqual(applied, ['light', 'dark', 'light', 'dark'])
  assert.deepEqual(synced, ['system', 'light', 'dark', 'system'])
  disconnect()
  stopSync()
  system.change(false)
  setAppearance('dark')
  assert.equal(applied.length, 4)
  assert.equal(synced.length, 4)
})
