import assert from 'node:assert/strict'
import { chooseTab, waitFor, type CheckContext } from '../helpers.ts'

export async function verifyWebNavigation({ window, url }: CheckContext) {
  const { webContents } = window
  const evaluate = <T>(script: string) => webContents.executeJavaScript(script) as Promise<T>
  const ready = (script: string) => waitFor(() => evaluate<boolean>(script), Boolean)
  const at = (path: string, view: string) =>
    ready(`location.pathname + location.search === ${JSON.stringify(path)} && (${view})`)
  const load = async (path: string, view: string) => {
    await window.loadURL(new URL(path, url).href)
    await at(path, `!document.querySelector('.splash') && (${view})`)
  }
  const click = (selector: string) =>
    evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const button = (selector: string, name: string) =>
    evaluate(
      `[...document.querySelectorAll(${JSON.stringify(selector)})].find(button => button.textContent.trim() === ${JSON.stringify(name)}).click()`,
    )
  const map = `!!document.querySelector('#canvas .react-flow')`
  const graph = `!!document.querySelector('#canvas [role="application"][aria-label="Graph"]')`
  const panel = `document.querySelector('[data-plugin-panel]')?.getAttribute('aria-busy') === 'false'`
  const settings = `!!document.querySelector('.settings-popup')`
  const heading = (name: string) =>
    `document.querySelector('.settings-content h2:not([hidden] *)')?.textContent === ${JSON.stringify(name)}`
  const plugins = '/settings/plugins'
  const detail = `${plugins}/@nesso-how/review`
  const review = '/maps/coffee?panel=review'
  const graphLink = 'button[aria-label^="Graph "]'
  const graphReview = '/graph?panel=review'
  const graphWithPanel = `${panel} && document.querySelector('${graphLink}')?.getAttribute('aria-current') === 'page'`
  const back = () => evaluate('history.back()')
  const forward = () => evaluate('history.forward()')
  const reload = () =>
    Promise.all([
      new Promise<void>((resolve) => webContents.once('did-finish-load', () => resolve())),
      webContents.reload(),
    ])

  await load('/graph', graph)
  await click('[data-map-row="coffee"] button')
  await at('/maps/coffee', map)
  await chooseTab(evaluate, 'Review')
  await at(review, panel)
  await click(graphLink)
  await at(graphReview, graphWithPanel)
  await back()
  await at(review, panel)
  await back()
  await at('/maps/coffee', `!document.querySelector('[data-plugin-panel]')`)
  await forward()
  await at(review, panel)
  await forward()
  await at(graphReview, graphWithPanel)
  await reload()
  await at(graphReview, graphWithPanel)
  await back()
  await at(review, panel)

  await click('[data-settings-trigger]')
  await at('/settings/general', heading('General'))
  await button('.settings-nav', 'Plugins')
  await at(plugins, heading('Plugins'))
  await evaluate(
    `[...document.querySelectorAll('.plugin-row button')].find(button => button.textContent.startsWith('Review')).click()`,
  )
  await at(detail, heading('Review'))
  await back()
  await at(plugins, heading('Plugins'))
  await forward()
  await at(detail, heading('Review'))
  await reload()
  await at(detail, heading('Review'))
  await evaluate(
    `document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`,
  )
  await at(review, `${panel} && !(${settings})`)

  await click('[data-settings-trigger]')
  await at('/settings/general', settings)
  await button('.settings-nav', 'About')
  await at('/settings/about', `!!document.querySelector('.about-discover')`)
  await click('.about-discover')
  await at(review, `!!document.querySelector('.intro-skip') && !(${settings})`)
  await click('.intro-skip')
  await at(
    '/maps/coffee',
    `!document.querySelector('.intro, [data-plugin-panel]') && !!document.activeElement?.closest('#canvas .graph-surface')`,
  )
  // Command invocation mounts its runner synchronously, before it can request a file picker.
  assert.equal(
    await evaluate(`(() => {
      history.pushState(null, '', '/maps/coffee?panel=import')
      dispatchEvent(new PopStateEvent('popstate'))
      return !!document.querySelector('iframe[hidden][title="@nesso-how/import"]')
    })()`),
    false,
    'a panel URL must not start the Import command runner',
  )
  await at('/maps/coffee?panel=import', `${map} && !document.querySelector('[data-plugin-panel]')`)

  webContents.debugger.attach('1.3')
  await webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true })
  await load('/settings', `${heading('General')} && matchMedia('(pointer: coarse)').matches`)
  await button('.settings-nav', 'About')
  await at('/settings/about', settings)
  await click('.settings-popup button[aria-label="Close"]')
  await at(
    '/maps/coffee',
    `document.querySelector('.compact-map-bar h1')?.textContent === 'Coffee'`,
  )
  await load(review, `${panel} && !document.querySelector('.explore')`)
  await load(detail, heading('Review'))
  await button('.settings-content button', 'Disable')
  await ready(`!!document.querySelector('.nesso-popup:not(.settings-popup)')`)
  await button('.nesso-popup:not(.settings-popup) button', 'Disable')
  await ready(`new Promise((resolve, reject) => {
    const opened = indexedDB.open('nesso', 1)
    opened.onerror = () => reject(opened.error)
    opened.onsuccess = () => {
      const db = opened.result
      const read = db.transaction('records').objectStore('records').get('preferences')
      db.close()
      read.onerror = () => reject(read.error)
      read.onsuccess = () => resolve(
        read.result?.preferences.disabledBundledExtensions?.includes('@nesso-how/review') ?? false
      )
    }
  })`)
  await load(review, `${map} && !document.querySelector('[data-plugin-panel]')`)

  await load(
    `${plugins}/@example/missing`,
    `document.querySelector('.plugin-settings [role="status"]')?.textContent.includes('isn’t installed')`,
  )
  await button('.plugin-settings button', 'Back to plugins')
  await at(plugins, heading('Plugins'))
  await load(
    '/maps/absent',
    `document.querySelector('[role="dialog"]')?.textContent.includes('Map unavailable')`,
  )
  await button('[role="dialog"] button', 'Open graph')
  await at(
    '/graph',
    `document.querySelector('.compact-map-bar h1')?.textContent === 'Graph' && !document.querySelector('[role="dialog"]')`,
  )
  await back()
  await at(plugins, heading('Plugins'))
}
