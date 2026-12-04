import assert from 'node:assert/strict'
import test from 'node:test'
import { markdownEditorShortcuts } from '../src/shortcut.ts'

test('editor shortcuts follow the platform and leave out commands with their own setting', () => {
  const mac = markdownEditorShortcuts(true)
  const other = markdownEditorShortcuts(false)
  for (const shortcut of ['Shift+Meta+K', 'Alt+ArrowUp', 'Meta+|', 'Control+K'])
    assert.ok(mac.includes(shortcut), shortcut)
  for (const shortcut of ['Control+Shift+K', 'Control+|', 'Control+Shift+Home'])
    assert.ok(other.includes(shortcut), shortcut)
  for (const shortcut of ['Meta+Z', 'Shift+Meta+Z', 'Meta+A'])
    assert.ok(!mac.includes(shortcut), shortcut)
  for (const shortcut of ['Control+Z', 'Control+Y', 'Control+A', 'Control+K'])
    assert.ok(!other.includes(shortcut), shortcut)
})
