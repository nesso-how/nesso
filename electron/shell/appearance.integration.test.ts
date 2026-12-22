import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import type { IpcMain } from 'electron'
import { connectAppearance } from './appearance.ts'

const fixture = (context: TestContext) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nesso-appearance-'))
  context.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = path.join(directory, 'appearance.json')
  const open = (systemDark = false, trusted = true) => {
    const ipc = new EventEmitter()
    const theme = { shouldUseDarkColors: systemDark }
    const dark = connectAppearance(ipc as unknown as IpcMain, () => trusted, theme, directory)
    return { dark, set: (value: unknown) => ipc.emit('appearance:set', {}, value) }
  }
  return { file, open }
}

test('the window background follows the appearance saved by the renderer', (context) => {
  const { open } = fixture(context)
  let app = open()
  assert.equal(app.dark(), false)
  for (const [value, dark] of [
    ['dark', true],
    ['light', false],
  ] as const) {
    app.set(value)
    assert.equal(app.dark(), dark)
    app = open(!dark)
    assert.equal(app.dark(), dark)
  }
  app.set('system')
  assert.equal(open(true).dark(), true)
  app.set('invalid')
  open(false, false).set('dark')
  assert.equal(open().dark(), false)
})

test('unknown-version appearance records are never overwritten', (context) => {
  const { file, open } = fixture(context)
  context.mock.method(console, 'error', () => {})
  const value = JSON.stringify({ version: 2, appearance: 'dark' })
  writeFileSync(file, value)
  const app = open()
  assert.equal(app.dark(), false)
  app.set('dark')
  assert.equal(app.dark(), true)
  assert.equal(readFileSync(file, 'utf8'), value)
})
