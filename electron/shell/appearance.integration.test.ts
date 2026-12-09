import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import type { IpcMain, NativeTheme } from 'electron'
import { connectAppearance } from './appearance.ts'

const fixture = (context: TestContext) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'nesso-appearance-'))
  context.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = path.join(directory, 'appearance.json')
  const open = (dev = false, trusted = true) => {
    const ipc = new EventEmitter()
    const theme = { themeSource: 'system' } as NativeTheme
    connectAppearance(ipc as unknown as IpcMain, () => trusted, theme, directory, dev)
    return { theme, set: (value: unknown) => ipc.emit('appearance:set', {}, value) }
  }
  return { file, open }
}

test('the native appearance follows the renderer and is restored before the next window', (context) => {
  const { open } = fixture(context)
  let app = open()
  assert.equal(app.theme.themeSource, 'system')
  for (const value of ['dark', 'light', 'system'] as const) {
    app.set(value)
    assert.equal(app.theme.themeSource, value)
    app = open()
    assert.equal(app.theme.themeSource, value)
  }
  app.set('invalid')
  assert.equal(app.theme.themeSource, 'system')
  open(false, false).set('dark')
  assert.equal(open().theme.themeSource, 'system')
  assert.equal(open(true).theme.themeSource, 'light')
})

test('unknown-version appearance records are never overwritten', (context) => {
  const { file, open } = fixture(context)
  context.mock.method(console, 'error', () => {})
  const value = JSON.stringify({ version: 2, appearance: 'dark' })
  writeFileSync(file, value)
  const app = open()
  assert.equal(app.theme.themeSource, 'system')
  app.set('dark')
  assert.equal(app.theme.themeSource, 'dark')
  assert.equal(readFileSync(file, 'utf8'), value)
})
