import assert from 'node:assert/strict'
import { once } from 'node:events'
import { ipcMain } from 'electron'
import reviewPackage from '../../plugins/review/package.json' with { type: 'json' }
import { rendererLog } from '../../shared/logs.ts'
import { connectFixtureStorage, waitFor, type CheckContext } from '../helpers.ts'

export async function verifyStartup({ window, url }: CheckContext) {
  let release = () => {}
  const hold = () =>
    new Promise((resolve) => {
      release = () =>
        resolve({ value: { safeMode: false, packages: [], incompatible: [], issues: [] } })
    })
  let listing = hold()
  ipcMain.handle('plugins:list', () => listing)
  connectFixtureStorage()
  window.setContentSize(1280, 800)
  const reload = async () => {
    const loaded = once(window.webContents, 'did-finish-load')
    window.webContents.reload()
    await loaded
  }
  const inspect = () =>
    window.webContents.executeJavaScript(`({
    splash: !!document.querySelector('.splash'),
    playing: !!document.querySelector('.splash.is-playing'),
    busy: document.querySelector('.splash')?.getAttribute('aria-busy'),
    intro: !!document.querySelector('.intro') && !document.querySelector('.intro').closest('[inert]'),
    warnings: [...document.querySelectorAll('[data-slot="toast"][data-tone="warning"]')]
      .map(toast => toast.textContent.trim()),
    tabs: [...document.querySelectorAll('#canvas [role="tab"]')]
      .filter(tab => tab.getClientRects().length && !tab.closest('[inert]'))
      .map(tab => tab.textContent.trim()),
    recovery: !!document.querySelector('.startup-recovery')
  })`) as Promise<{
      splash: boolean
      playing: boolean
      busy: string | null
      intro: boolean
      warnings: string[]
      tabs: string[]
      recovery: boolean
    }>

  await window.loadURL(url)
  await waitFor(inspect, (state) => state.busy === 'true')
  const branding = await window.webContents.executeJavaScript(`(async () => {
    const source = await (await fetch(new URL('logo.svg', document.baseURI))).text()
    const logo = new DOMParser().parseFromString(source, 'image/svg+xml')
    return {
      wordmark: document.querySelector('.splash-wordmark')?.getAttribute('d'),
      logoWordmark: logo.querySelector('#wordmark')?.getAttribute('d'),
      text: document.querySelectorAll('.splash-logo text').length + logo.querySelectorAll('text').length
    }
  })()`)
  assert.ok(branding.wordmark)
  assert.equal(branding.wordmark, branding.logoWordmark)
  assert.equal(branding.text, 0)
  await window.webContents.executeJavaScript(
    `document.querySelector('.splash').dispatchEvent(new KeyboardEvent('keydown', {key:'Escape',bubbles:true}))`,
  )
  await window.webContents.executeJavaScript('new Promise(resolve => setTimeout(resolve, 1100))')
  assert.equal((await inspect()).splash, true)
  assert.equal((await inspect()).intro, false)
  const recovered = await waitFor(inspect, (state) => state.intro)
  assert.equal(recovered.splash, false)
  assert.equal(recovered.warnings.length, 1)
  assert.equal(recovered.recovery, false)
  release()

  listing = hold()
  await reload()
  const refreshing = await waitFor(inspect, (state) => state.busy === 'true')
  assert.equal(refreshing.playing, false)
  release()
  const ready = await waitFor(inspect, (state) => state.intro)
  assert.equal(ready.splash, false)
  assert.equal(ready.warnings.length, 0)

  listing = Promise.resolve({
    value: { safeMode: false, packages: [], incompatible: [], issues: [] },
  })
  const failures: unknown[] = []
  ipcMain.on('logs:error', (_event, input: unknown) => {
    const log = rendererLog.parse(input)
    if (log.event === 'plugin-failed') failures.push(log.details)
  })
  window.webContents.session.webRequest.onBeforeRequest((request, callback) =>
    callback({ cancel: request.url.endsWith('/preinstalled/review/index.js') }),
  )
  await reload()
  const degraded = await waitFor(inspect, (state) => state.intro || state.recovery)
  assert.equal(degraded.recovery, false)
  assert.equal(degraded.warnings.length, 0)
  assert.deepEqual(failures, [])

  await window.webContents.executeJavaScript(`document.querySelector('.intro-skip').click()`)
  const reviewName = Object.values(reviewPackage.nesso.panels[0].label)
  const degradedWorkspace = await waitFor(inspect, ({ tabs }) =>
    tabs.some((label) => reviewName.some((name) => label.startsWith(name))),
  )
  const reviewTab = degradedWorkspace.tabs.find((label) =>
    reviewName.some((name) => label.startsWith(name)),
  )!
  await window.webContents.executeJavaScript(
    `[...document.querySelectorAll('#canvas [role="tab"]')].find(tab => tab.textContent.trim() === ${JSON.stringify(reviewTab)}).click()`,
  )
  await waitFor(
    () =>
      window.webContents.executeJavaScript(
        `!!document.querySelector('[data-plugin-panel] [role="alert"]')`,
      ) as Promise<boolean>,
    Boolean,
  )
  assert.deepEqual(
    failures.map((failure) => (failure as { plugin: string }).plugin),
    [reviewPackage.name],
  )

  window.webContents.session.webRequest.onBeforeRequest(null)
  await reload()
  const restored = await waitFor(inspect, (state) => state.intro || state.tabs.length > 0)
  if (restored.intro)
    await window.webContents.executeJavaScript(`document.querySelector('.intro-skip').click()`)
  const restoredWorkspace = await waitFor(inspect, ({ tabs }) =>
    tabs.some((label) => reviewName.some((name) => label.startsWith(name))),
  )
  assert.equal(restoredWorkspace.warnings.length, 0)
}
