import { app, type BrowserWindow } from 'electron'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { scenarios } from './scenarios.ts'
import { openAppWindow, registerAppScheme, type Platform } from './shell.ts'

const [scenario, name, profile] = process.argv.slice(2) as [string, Platform, string]
assert.ok(Object.hasOwn(scenarios, scenario) && scenarios[scenario].platforms.includes(name))
assert.ok(profile)
const { blank, load } = scenarios[scenario]
app.setPath('userData', profile)
app.on('window-all-closed', () => {})
registerAppScheme()

let stage = 'initialization'
let active: BrowserWindow | undefined
const failure = (extension: string) => path.join(profile, `failure.${extension}`)
const capture = async () => {
  if (!active || active.isDestroyed()) return
  const { webContents } = active
  const saved = Promise.all([
    webContents.capturePage().then((image) => writeFile(failure('png'), image.toPNG())),
    webContents
      .executeJavaScript('document.documentElement.outerHTML')
      .then((html: string) => writeFile(failure('html'), html)),
  ]).catch((error: unknown) => console.error(`${scenario}/${name}: capture failed`, error))
  await Promise.race([saved, new Promise((resolve) => setTimeout(resolve, 5_000))])
}
const deadline = setTimeout(async () => {
  console.error(`${scenario}/${name}: timed out during ${stage}`)
  await capture()
  app.exit(1)
}, 60_000)

app
  .whenReady()
  .then(async () => {
    const { window, url, attempted, close } = await openAppWindow(name, profile, blank)
    window.webContents.on('console-message', (event) => {
      if (
        event.level === 'error' &&
        !/Content Security Policy|sandboxed|violates|Refused to connect/.test(event.message)
      )
        console.error(event.message.slice(0, 2048))
    })
    active = window
    try {
      stage = scenario
      await (
        await load()
      )({ window, url, name, attempted })
    } catch (error) {
      await capture()
      throw error
    } finally {
      close()
      clearTimeout(deadline)
    }
    console.log(`${scenario}/${name}: passed`)
    app.exit(0)
  })
  .catch((error: unknown) => {
    console.error(`${scenario}/${name}: failed during ${stage}`, error)
    app.exit(1)
  })
