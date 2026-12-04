import assert from 'node:assert/strict'
import test from 'node:test'
import { editorConflict, shortcutConflict, shortcutGroups } from './shortcuts.ts'

test('shortcut conflicts depend on where both shortcuts work', () => {
  const groups = [
    ...shortcutGroups((key) => key, true),
    {
      id: 'concept-map',
      title: 'Map',
      rows: [
        { action: 'mapBold', label: 'Bold', keys: ['Meta+B'] },
        { action: 'mapFitView', label: 'Fit view', keys: ['F'] },
      ],
    },
  ] as const
  const conflict = (group: string, action: Parameters<typeof shortcutConflict>[3], key: string) =>
    shortcutConflict(groups, { search: 'Alt+S', mapFitView: 'Alt+F' }, group, action, key)?.action
  assert.equal(conflict('notes', 'notesBold', 'Alt+S'), 'search')
  assert.equal(conflict('concept-map', 'mapBold', 'Alt+F'), 'mapFitView')
  assert.equal(conflict('selection', 'selectAll', 'Alt+F'), 'mapFitView')
  assert.equal(conflict('notes', 'notesBold', 'Alt+F'), undefined)
  assert.equal(conflict('concept-map', 'mapFitView', 'Alt+F'), undefined)
  assert.equal(conflict('general', 'search', 'F'), undefined)
  assert.equal(conflict('general', 'search', 'Control+Shift+Y'), 'redo')
  assert.equal(conflict('general', 'search', 'Control+Z'), 'undo')
  assert.equal(conflict('general', 'search', 'Meta+Z'), 'undo')
})

test('notes editor commands are taken outside the map', () => {
  const rows = shortcutGroups((key) => key, true).flatMap(({ rows }) => rows)
  const search = rows.find(({ action }) => action === 'search')!
  const addConcept = rows.find(({ action }) => action === 'addConcept')!
  assert.equal(editorConflict('general', search, 'Shift+Meta+K', true), true)
  assert.equal(editorConflict('general', search, 'Control+Shift+K', false), true)
  assert.equal(editorConflict('concept-map', search, 'Shift+Meta+K', true), false)
  assert.equal(editorConflict('general', search, 'Control+Alt+K', true), false)
  assert.equal(editorConflict('shortcutsEditing', addConcept, 'Meta+Enter', true), false)
  assert.equal(editorConflict('general', search, 'Control+K', true), true)
})
