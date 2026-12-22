import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canvasTabKeys,
  eventShortcut,
  isActionShortcut,
  isShortcut,
  matchesShortcut,
  type KeyInput,
} from './shortcuts.ts'

const press = (key: string, code = '', modifiers: Partial<KeyInput> = {}): KeyInput => ({
  key,
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...modifiers,
})

test('key presses become canonical combinations on any layout', () => {
  assert.equal(eventShortcut(press('z', 'KeyZ', { metaKey: true, shiftKey: true })), 'Shift+Meta+Z')
  assert.equal(eventShortcut(press('Ω', 'KeyZ', { altKey: true, ctrlKey: true })), 'Control+Alt+Z')
  const altGraph = {
    altKey: true,
    ctrlKey: true,
    getModifierState: (key: string) => key === 'AltGraph',
  }
  assert.equal(eventShortcut(press('@', 'KeyQ', altGraph)), undefined)
  assert.equal(
    eventShortcut(press('@', 'KeyQ', { getModifierState: altGraph.getModifierState })),
    undefined,
  )
  assert.equal(eventShortcut(press('я', 'KeyZ', { ctrlKey: true })), 'Control+Z')
  assert.equal(
    eventShortcut(press('!', 'Digit1', { metaKey: true, shiftKey: true })),
    'Shift+Meta+1',
  )
  assert.equal(eventShortcut(press('?', 'Slash', { shiftKey: true })), '?')
  assert.equal(eventShortcut(press('?', 'KeyM', { shiftKey: true })), '?')
  assert.equal(
    eventShortcut(press('+', 'Equal', { ctrlKey: true, shiftKey: true })),
    'Control+Plus',
  )
  assert.equal(eventShortcut(press(' ', 'Space')), 'Space')
  assert.equal(eventShortcut(press('ArrowUp', 'ArrowUp', { altKey: true })), 'Alt+ArrowUp')
  assert.equal(eventShortcut(press('Shift', 'ShiftLeft', { shiftKey: true })), undefined)
  assert.equal(eventShortcut(press('é', 'Quote')), undefined)
})

test('stored combinations must be canonical', () => {
  for (const value of ['Shift+Meta+Z', 'Control+Plus', '?', 'F12', 'Escape', 'Alt+ArrowLeft'])
    assert.equal(isShortcut(value), true, value)
  for (const value of [
    'Meta+Shift+Z',
    'Shift+?',
    'Control+z',
    'Control+',
    'Control',
    'Hyper+A',
    '',
  ])
    assert.equal(isShortcut(value), false, value)
})

test('a custom combination replaces every default of its action', () => {
  const undo = press('z', 'KeyZ', { metaKey: true })
  const controlUndo = press('z', 'KeyZ', { ctrlKey: true })
  for (const mac of [true, false]) {
    assert.equal(matchesShortcut(undo, undefined, 'undo', mac), true)
    assert.equal(matchesShortcut(controlUndo, undefined, 'undo', mac), true)
  }
  assert.equal(matchesShortcut(undo, { undo: 'Alt+U' }, 'undo', true), false)
  assert.equal(
    matchesShortcut(press('u', 'KeyU', { altKey: true }), { undo: 'Alt+U' }, 'undo'),
    true,
  )
})

test('canvas tabs share the modifiers of the first tab', () => {
  assert.equal(canvasTabKeys(undefined, true)[8], 'Meta+9')
  assert.deepEqual(canvasTabKeys({ canvasTabs: 'Control+Alt+1' }).slice(0, 2), [
    'Control+Alt+1',
    'Control+Alt+2',
  ])
  assert.equal(isActionShortcut('canvasTabs', 'Alt+1'), true)
  for (const value of ['Alt+2', '1', 'Alt+K'])
    assert.equal(isActionShortcut('canvasTabs', value), false, value)
  assert.equal(isActionShortcut('undo', 'Alt+2'), true)
})
