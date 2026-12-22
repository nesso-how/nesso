import assert from 'node:assert/strict'
import { Menu } from 'electron'
import { createTrustedRequest } from '../../electron/ipc.ts'
import { connectMenu } from '../../electron/shell/menu.ts'
import { listPlugins, openFixtureWorkspace, waitFor, type CheckContext } from '../helpers.ts'

export async function verifyShortcuts({ window, url }: CheckContext) {
  connectMenu(createTrustedRequest(url), false)
  listPlugins()
  window.setContentSize(1100, 800)
  const { evaluate, saved } = await openFixtureWorkspace({ window, url })
  const ready = (script: string) => waitFor(() => evaluate<boolean>(script), Boolean)
  const settings = `document.querySelector('.settings-popup')`
  const button = (label: string, scope = 'document') =>
    `[...${scope}.querySelectorAll('button')].find(button => button.textContent.trim() === ${JSON.stringify(label)})`
  const recorder = (label: string) =>
    `[...document.querySelectorAll('dt')].find(term => term.textContent === ${JSON.stringify(label)})?.nextElementSibling.querySelector('[data-shortcut-recorder]')`
  type Modifier = 'alt' | 'control' | 'meta'
  const mac = process.platform === 'darwin'
  const [command, alias]: Modifier[] = mac ? ['meta', 'control'] : ['control', 'meta']
  const [commandZ, aliasZ] = mac ? ['Meta+Z', 'Control+Z'] : ['Control+Z', 'Meta+Z']
  const press = (keyCode: string, modifiers: Modifier[] = []) => {
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  }
  const shortcuts = () =>
    (saved.get('preferences') as { preferences: { shortcuts?: Record<string, string> } })
      .preferences.shortcuts ?? {}
  const record = async (label: string, keyCode: string, modifiers: Modifier[]) => {
    await evaluate(`${recorder(label)}.focus(); ${recorder(label)}.click()`)
    await ready(`${recorder(label)}.getAttribute('aria-pressed') === 'true'`)
    press(keyCode, modifiers)
  }

  await evaluate(`document.querySelector('[data-settings-trigger]').click()`)
  await ready(`!!${settings}`)
  await evaluate(`${button('Shortcuts', settings)}.click()`)
  await ready(`!!(${recorder('Search')})`)

  const stored = (action: string, expected: string | undefined) =>
    waitFor(
      async () => shortcuts()[action],
      (value) => value === expected,
    )
  const alert = (message: string) =>
    ready(`${settings}.querySelector('[role="alert"]')?.textContent === ${JSON.stringify(message)}`)
  const rejected = async (keyCode: string, modifiers: Modifier[], message: string) => {
    await record('Undo', keyCode, modifiers)
    await alert(message)
    press('Escape')
    await ready(`${recorder('Undo')}.getAttribute('aria-pressed') === 'false'`)
    assert.equal(shortcuts().undo, undefined)
  }
  const reset = (label: string) =>
    evaluate(`${settings}.querySelector('[aria-label="Reset ${label}"]').click()`)

  await record('Search', 'K', ['control', 'alt'])
  await stored('search', 'Control+Alt+K')
  await ready(`${recorder('Search')}.getAttribute('aria-pressed') === 'false'`)
  await rejected('K', ['control', 'alt'], 'Already assigned to Search.')
  await rejected('Up', ['alt'], 'Already used by the notes editor.')

  await record('Undo', 'U', ['control', 'alt'])
  await stored('undo', 'Control+Alt+U')
  await waitFor(
    async () => Menu.getApplicationMenu()?.getMenuItemById('undo')?.accelerator,
    (accelerator) => accelerator === 'Control+Alt+U',
  )

  const tabs = 'Switch to a canvas tab'
  await record(tabs, 'K', ['control', 'alt'])
  await alert('Press only modifier keys, then release them.')
  press('Escape')
  await record(tabs, 'Control', ['control'])
  window.webContents.sendInputEvent({
    type: 'keyDown',
    keyCode: 'Alt',
    modifiers: ['control', 'alt'],
  })
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Alt', modifiers: ['control'] })
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Control', modifiers: [] })
  await stored('canvasTabs', 'Control+Alt+1')

  await evaluate(`${settings}.querySelector('[aria-label="Close"]').click()`)
  await ready(`!${settings}`)
  await evaluate(`document.querySelector('#canvas .react-flow').focus()`)
  press('K', ['control', 'alt'])
  await ready(`!!document.querySelector('[role="dialog"] [role="combobox"]')`)
  press('Escape')
  await ready(`!document.querySelector('[role="dialog"]')`)
  await evaluate(`document.querySelector('[data-settings-trigger]').click()`)
  await ready(`!!${settings}`)
  await evaluate(`${button('Shortcuts', settings)}.click()`)

  await record('Search', 'Z', [alias])
  await stored('search', aliasZ)
  await reset('Undo')
  await alert('Already assigned to Search.')
  assert.equal(shortcuts().undo, 'Control+Alt+U')
  await record('Undo', 'Z', [command])
  await stored('undo', commandZ)
  await reset('Search')
  await stored('search', undefined)
  await ready(`document.activeElement === ${recorder('Search')}`)

  await evaluate(`${button('Restore all defaults', settings)}.click()`)
  await waitFor(
    async () => Object.keys(shortcuts()).length,
    (count) => count === 0,
  )
  await ready(`${button('Restore all defaults', settings)}.disabled`)
}
