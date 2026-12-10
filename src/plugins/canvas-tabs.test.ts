import assert from 'node:assert/strict'
import test from 'node:test'
import { canvasTabs, visibleTabs } from './canvas-tabs.ts'
import type { PluginEntry } from './registry.ts'

const plugin = (
  id: string,
  contributions: readonly { id: string; panel?: true }[],
  state: Pick<PluginEntry, 'disabled' | 'error'> = {},
): PluginEntry => ({
  id,
  version: '1.0.0',
  kind: 'extension',
  i18n: {
    metadata: {
      name: { en: id },
      description: { en: id },
      documentation: { en: id },
    },
  },
  ...state,
  contribution: {
    commands: contributions
      .filter(({ panel }) => !panel)
      .map(({ id }) => ({ id, label: { en: id } })),
    panels: contributions.filter(({ panel }) => panel).map(({ id }) => ({ id, label: { en: id } })),
  },
})

test('canvas tabs list panels in stored order, skip unavailable plugins and append unseen tabs', () => {
  const order = ['notes:notes', 'quiz:quiz', 'review:review']
  const plugins = [
    plugin('io', [{ id: 'export' }]),
    plugin('review', [{ id: 'review', panel: true }]),
    plugin('map', [{ id: 'map', panel: true }]),
    plugin('notes', [{ id: 'notes', panel: true }]),
    plugin('quiz', [{ id: 'quiz', panel: true }], { disabled: true }),
    plugin('broken', [{ id: 'broken', panel: true }], { error: 'Unavailable' }),
  ]
  const keys = (entries: readonly PluginEntry[]) => canvasTabs(entries, order).map(({ key }) => key)
  assert.deepEqual(keys(plugins), ['notes:notes', 'review:review', 'map:map'])
  plugins[4] = plugin('quiz', [{ id: 'quiz', panel: true }])
  assert.deepEqual(keys(plugins), ['notes:notes', 'quiz:quiz', 'review:review', 'map:map'])
  assert.deepEqual(
    canvasTabs(plugins).map(({ id }) => id),
    ['review', 'map', 'notes', 'quiz'],
  )
})

test('tab overflow hides trailing tabs and keeps the active tab in the last visible slot', () => {
  const tabs = ['a', 'b', 'c', 'd', 'e']
  const layout = { available: 300, gap: 4, fixed: 70, more: 30, tabs: [50, 50, 50, 50, 50] }
  assert.deepEqual(visibleTabs(tabs, -1, null), tabs)
  assert.deepEqual(visibleTabs(tabs, -1, { ...layout, tabs: [50] }), tabs)
  assert.deepEqual(visibleTabs(tabs, 2, { ...layout, available: 340 }), tabs)
  assert.deepEqual(visibleTabs(tabs, -1, layout), ['a', 'b', 'c'])
  assert.deepEqual(visibleTabs(tabs, 1, layout), ['a', 'b', 'c'])
  assert.deepEqual(visibleTabs(tabs, 4, layout), ['a', 'b', 'e'])
  assert.deepEqual(visibleTabs(tabs, 4, { ...layout, tabs: [50, 50, 50, 50, 120] }), ['a', 'e'])
  assert.deepEqual(visibleTabs(tabs, 3, { ...layout, available: 100 }), ['d'])
})
